package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Single skills and prompts out of public repositories on GitHub. All is
// read at one commit, so what the user looked at is what is installed.

// GithubRepo is a repository; Ref is what the user asked for, SHA the commit
// it was.
type GithubRepo struct {
	Owner string `json:"owner"`
	Repo  string `json:"repo"`
	Ref   string `json:"ref,omitempty"`
	SHA   string `json:"sha"`
}

type GithubFile struct {
	Name string `json:"name"` // from the skill's folder on; "." for a prompt
	SHA  string `json:"sha"`
	Size int64  `json:"size"`
	Runs bool   `json:"runs,omitempty"`
}

type GithubItem struct {
	Kind  string       `json:"kind"` // skills or prompts
	Name  string       `json:"name"`
	Path  string       `json:"path"` // "." is the whole repository
	Files []GithubFile `json:"files"`
}

type GithubCatalog struct {
	GithubRepo
	Items     []GithubItem `json:"items"`
	Truncated bool         `json:"truncated,omitempty"`
}

// GithubInstall puts an item at Root, over what is there only with Replace.
type GithubInstall struct {
	Repo    GithubRepo `json:"repo"`
	Item    GithubItem `json:"item"`
	Root    string     `json:"root"`
	Replace bool       `json:"replace,omitempty"`
}

// Imported is an item that was installed, kept in imports.json.
type Imported struct {
	Host  string     `json:"host"`
	Root  string     `json:"root"`
	Kind  string     `json:"kind"`
	Path  string     `json:"path"`
	Repo  GithubRepo `json:"repo"`
	Mark  string     `json:"mark"`  // as it was put there, see protocol.Bundle
	Files string     `json:"files"` // what it was on GitHub, as sumOf says
	At    int64      `json:"at"`

	Missing bool `json:"missing,omitempty"` // these two are found when asked
	Edited  bool `json:"edited,omitempty"`
}

const (
	importFiles = 500 // as many, and as much, as a daemon reads again
	importBytes = 5 << 20
)

var (
	githubAPI = "https://api.github.com" // changed in tests
	githubRaw = "https://raw.githubusercontent.com"

	repoURL  = regexp.MustCompile(`^(?:https?://)?github\.com/([^/]+)/([^/#?]+)(?:/tree/([^#?]+))?`)
	repoPart = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)
	refName  = regexp.MustCompile(`^[A-Za-z0-9_./-]+$`)
	fullSHA  = regexp.MustCompile(`^[0-9a-f]{40}$`)
	prompt   = regexp.MustCompile(`(?i)(^|/)prompts/[^/]+\.md$`)
)

// parseRepo reads owner/repo, owner/repo@branch, or the address of a page.
func parseRepo(text string) (GithubRepo, error) {
	text = strings.TrimSuffix(strings.TrimSpace(text), "/")
	var r GithubRepo
	if m := repoURL.FindStringSubmatch(text); m != nil {
		r = GithubRepo{Owner: m[1], Repo: strings.TrimSuffix(m[2], ".git"), Ref: m[3]}
	} else {
		name, ref, _ := strings.Cut(text, "@")
		owner, repo, _ := strings.Cut(name, "/")
		r = GithubRepo{Owner: owner, Repo: strings.TrimSuffix(repo, ".git"), Ref: ref}
	}
	return r, r.check()
}

func (r GithubRepo) check() error {
	for _, part := range []string{r.Owner, r.Repo} {
		if !repoPart.MatchString(part) || part == "." || part == ".." {
			return errors.New("GitHub 저장소를 owner/repo 꼴로 적으세요")
		}
	}
	if r.Ref != "" && !refName.MatchString(r.Ref) {
		return errors.New("브랜치나 태그 이름이 올바르지 않습니다")
	}
	return nil
}

// GithubBrowse finds the skills and the prompts in a repository.
func (a *App) GithubBrowse(text string) (GithubCatalog, error) {
	r, err := parseRepo(text)
	if err != nil {
		return GithubCatalog{}, err
	}
	return browse(r)
}

func browse(r GithubRepo) (GithubCatalog, error) {
	c := GithubCatalog{GithubRepo: r, Items: []GithubItem{}}
	base := githubAPI + "/repos/" + r.Owner + "/" + r.Repo
	ref := r.Ref
	if ref == "" {
		ref = "HEAD"
	}
	var commit struct {
		SHA string `json:"sha"`
	}
	if err := github(base+"/commits/"+url.PathEscape(ref), &commit); err != nil {
		return c, err
	}
	c.SHA = commit.SHA
	var tree struct {
		Tree      []treeEntry `json:"tree"`
		Truncated bool        `json:"truncated"`
	}
	if err := github(base+"/git/trees/"+url.PathEscape(c.SHA)+"?recursive=1", &tree); err != nil {
		return c, err
	}
	c.Items, c.Truncated = itemsIn(tree.Tree, r.Repo), tree.Truncated
	return c, nil
}

type treeEntry struct {
	Path string `json:"path"`
	Mode string `json:"mode"`
	Type string `json:"type"`
	SHA  string `json:"sha"`
	Size int64  `json:"size"`
}

// itemsIn takes each folder with a SKILL.md for a skill, and each .md right
// in a prompts folder for a prompt. A file is of the nearest skill above it.
func itemsIn(tree []treeEntry, repo string) []GithubItem {
	skills := map[string]*GithubItem{}
	for _, e := range tree {
		if e.Type == "blob" && strings.EqualFold(path.Base(e.Path), "SKILL.md") {
			dir := path.Dir(e.Path)
			name := path.Base(dir)
			if dir == "." {
				name = strings.ToLower(repo)
			}
			skills[dir] = &GithubItem{Kind: "skills", Name: name, Path: dir}
		}
	}
	items := []GithubItem{}
	for _, e := range tree {
		if e.Type != "blob" || e.Mode == "120000" { // links lead out of the skill
			continue
		}
		f := GithubFile{SHA: e.SHA, Size: e.Size, Runs: e.Mode == "100755"}
		dir := path.Dir(e.Path)
		for skills[dir] == nil && dir != "." {
			dir = path.Dir(dir)
		}
		if s := skills[dir]; s != nil {
			f.Name = strings.TrimPrefix(e.Path, dir+"/")
			s.Files = append(s.Files, f)
		} else if prompt.MatchString(e.Path) {
			f.Name = "."
			base := path.Base(e.Path)
			items = append(items, GithubItem{Kind: "prompts", Name: base[:len(base)-len(".md")], Path: e.Path, Files: []GithubFile{f}})
		}
	}
	for _, s := range skills {
		items = append(items, *s)
	}
	slices.SortFunc(items, func(a, b GithubItem) int {
		if a.Kind != b.Kind {
			return -strings.Compare(a.Kind, b.Kind) // skills first
		}
		return strings.Compare(a.Name+"\x00"+a.Path, b.Name+"\x00"+b.Path)
	})
	return items
}

func github(address string, into any) error {
	r, err := outbound.Client(quick).Get(address)
	if err != nil {
		return errors.New("GitHub에 연결하지 못했습니다: " + err.Error())
	}
	defer r.Body.Close()
	switch {
	case r.StatusCode == http.StatusOK:
		return json.NewDecoder(http.MaxBytesReader(nil, r.Body, 50<<20)).Decode(into)
	case (r.StatusCode == http.StatusForbidden || r.StatusCode == http.StatusTooManyRequests) && r.Header.Get("X-RateLimit-Remaining") == "0":
		return errors.New("GitHub에 한 시간에 물을 수 있는 횟수(60번)를 넘었습니다. 잠시 뒤 다시 하세요")
	case r.StatusCode == http.StatusNotFound || r.StatusCode == http.StatusUnprocessableEntity:
		return errors.New("저장소나 브랜치를 찾지 못했습니다. 공개된 저장소만 읽을 수 있습니다")
	}
	return errors.New("GitHub이 답하지 못했습니다: " + r.Status)
}

// githubFile reads one file at the commit; this isn't counted by GitHub.
func githubFile(r GithubRepo, name string) ([]byte, error) {
	if err := r.check(); err != nil {
		return nil, err
	}
	if !fullSHA.MatchString(r.SHA) {
		return nil, errors.New("커밋이 올바르지 않습니다")
	}
	parts := strings.Split(name, "/")
	for i, p := range parts {
		if p == "" || p == "." || p == ".." {
			return nil, errors.New("올바르지 않은 파일 이름입니다: " + name)
		}
		parts[i] = url.PathEscape(p)
	}
	res, err := outbound.Client(quick).Get(githubRaw + "/" + r.Owner + "/" + r.Repo + "/" + r.SHA + "/" + strings.Join(parts, "/"))
	if err != nil {
		return nil, errors.New("GitHub에 연결하지 못했습니다: " + err.Error())
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("파일을 받지 못했습니다 (%s): %s", res.Status, name)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, importBytes+1))
	if err == nil && len(b) > importBytes {
		err = errors.New("파일이 너무 큽니다: " + name)
	}
	return b, err
}

// GithubText shows a file before anything is installed.
func (a *App) GithubText(r GithubRepo, name string) (string, error) {
	b, err := githubFile(r, name)
	return strings.ToValidUTF8(string(b), "\uFFFD"), err
}

// GithubImport installs an item on a machine.
func (a *App) GithubImport(host string, p GithubInstall) (Imported, error) {
	made := Imported{Host: host, Root: p.Root, Kind: p.Item.Kind, Path: p.Item.Path, Repo: p.Repo, Files: sumOf(p.Item.Files), At: time.Now().UnixMilli()}
	size := int64(0)
	for _, f := range p.Item.Files {
		size += f.Size
	}
	if len(p.Item.Files) == 0 || len(p.Item.Files) > importFiles || size > importBytes {
		return made, fmt.Errorf("파일 %d개, %dMB까지만 가져올 수 있습니다", importFiles, importBytes>>20)
	}
	now, err := a.ReadBundle(host, protocol.BundleRead{Root: p.Root, Brief: true})
	if err != nil {
		return made, err
	}
	if now.Exists && !p.Replace {
		return made, errors.New("같은 이름이 이미 있습니다. 다른 이름으로 가져오세요")
	}
	files := make([]protocol.BundleFile, len(p.Item.Files))
	failed := make([]error, len(files))
	var wg sync.WaitGroup
	some := make(chan struct{}, 8)
	for i, f := range p.Item.Files {
		wg.Go(func() {
			some <- struct{}{}
			defer func() { <-some }()
			from := path.Join(p.Item.Path, f.Name) // of a prompt "." is itself
			b, err := githubFile(p.Repo, from)
			files[i], failed[i] = protocol.BundleFile{Name: f.Name, Data: b, Runs: f.Runs}, err
		})
	}
	wg.Wait()
	if err := errors.Join(failed...); err != nil {
		return made, err
	}
	if err := a.WriteBundle(host, protocol.Bundle{Root: p.Root, Exists: now.Exists, Mark: now.Mark, Files: files}); err != nil {
		return made, err
	}
	if now, err = a.ReadBundle(host, protocol.BundleRead{Root: p.Root, Brief: true}); err != nil {
		return made, err
	}
	made.Mark = now.Mark
	return made, changeImports(func(list []Imported) []Imported {
		return append(slices.DeleteFunc(list, made.same), made)
	})
}

// sumOf is alike for what is alike on GitHub.
func sumOf(files []GithubFile) string {
	var names []string
	for _, f := range files {
		names = append(names, f.Name+"\x00"+f.SHA)
	}
	slices.Sort(names)
	sum := sha256.Sum256([]byte(strings.Join(names, "\n")))
	return hex.EncodeToString(sum[:8])
}

func (i Imported) same(o Imported) bool { return i.Host == o.Host && i.Root == o.Root }

var importsFile sync.Mutex

func importsPath() string { return filepath.Join(hostd.Home(), "imports.json") }

func readImports() ([]Imported, error) {
	list := []Imported{}
	b, err := os.ReadFile(importsPath())
	if errors.Is(err, os.ErrNotExist) {
		return list, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &list)
	}
	return list, err
}

func changeImports(change func([]Imported) []Imported) error {
	importsFile.Lock()
	defer importsFile.Unlock()
	list, err := readImports()
	if err != nil {
		return err
	}
	b, err := json.MarshalIndent(change(list), "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(hostd.Home(), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(importsPath()+".new", b, 0o600); err != nil {
		return err
	}
	return os.Rename(importsPath()+".new", importsPath())
}

// Imports lists what was installed from GitHub on a machine.
func (a *App) Imports(host string) ([]Imported, error) {
	all, err := readImports()
	if err != nil {
		return nil, err
	}
	list := slices.DeleteFunc(all, func(i Imported) bool { return i.Host != host })
	for n, i := range list {
		now, err := a.ReadBundle(host, protocol.BundleRead{Root: i.Root, Brief: true})
		if err != nil {
			return nil, err
		}
		list[n].Missing, list[n].Edited = !now.Exists, now.Exists && now.Mark != i.Mark
	}
	return list, nil
}

// GithubNewer gives the item as it is on GitHub now, or nil when it is the
// same as what was installed.
func (a *App) GithubNewer(i Imported) (*GithubInstall, error) {
	if err := i.Repo.check(); err != nil {
		return nil, err
	}
	c, err := browse(i.Repo)
	if err != nil {
		return nil, err
	}
	at := slices.IndexFunc(c.Items, func(o GithubItem) bool { return o.Kind == i.Kind && o.Path == i.Path })
	if at < 0 {
		return nil, errors.New("저장소에서 없어졌습니다")
	}
	if sumOf(c.Items[at].Files) == i.Files {
		return nil, nil
	}
	return &GithubInstall{Repo: c.GithubRepo, Item: c.Items[at], Root: i.Root, Replace: true}, nil
}

// RemoveImport moves an installed one to the trash folder, and forgets it.
func (a *App) RemoveImport(host, root string) error {
	now, err := a.ReadBundle(host, protocol.BundleRead{Root: root, Brief: true})
	if err != nil {
		return err
	}
	if now.Exists {
		if err := a.RemoveResource(host, root); err != nil {
			return err
		}
	}
	return changeImports(func(list []Imported) []Imported {
		return slices.DeleteFunc(list, Imported{Host: host, Root: root}.same)
	})
}
