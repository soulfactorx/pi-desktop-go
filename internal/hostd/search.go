package hostd

import (
	"cmp"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	searchFiles = 50_000
	searchKeep  = 10 * time.Second // a list is used again while one types
	searchLimit = 50
)

// skipped are folders of made things, passed over where git can't tell.
var skipped = []string{".git", ".hg", ".svn", "node_modules", "dist", "build", "out", ".next", ".turbo", ".cache",
	".venv", "venv", "__pycache__", "target"}

type fileList struct {
	once  sync.Once
	at    time.Time
	paths []string // with "/", folders end with one
	cut   bool
}

// search finds files by a part of their path, for @ in the composer.
type search struct {
	mu    sync.Mutex
	lists map[string]*fileList
}

func (s *search) find(p protocol.SearchParams) (any, error) {
	if st, err := os.Stat(p.Cwd); err != nil || !st.IsDir() {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "작업 폴더를 찾을 수 없습니다: %s", p.Cwd)
	}
	s.mu.Lock()
	for cwd, l := range s.lists {
		if time.Since(l.at) > searchKeep {
			delete(s.lists, cwd)
		}
	}
	l := s.lists[p.Cwd]
	if l == nil {
		l = &fileList{at: time.Now()}
		if s.lists == nil {
			s.lists = map[string]*fileList{}
		}
		s.lists[p.Cwd] = l
	}
	s.mu.Unlock()
	l.once.Do(func() {
		files, ok := gitFiles(p.Cwd)
		if !ok {
			files = walkFiles(p.Cwd)
		}
		if l.cut = len(files) > searchFiles; l.cut {
			files = files[:searchFiles]
		}
		l.paths = withFolders(files)
	})
	if p.Limit <= 0 {
		p.Limit = searchLimit
	}
	return protocol.SearchResult{Files: rank(l.paths, p.Query, p.Limit), Truncated: l.cut}, nil
}

// gitFiles are a repository's files, without the ignored ones.
func gitFiles(cwd string) ([]string, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "ls-files", "--cached", "--others", "--exclude-standard", "-z")
	cmd.Dir = cwd
	cmd.WaitDelay = time.Second
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil, false
	}
	files := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	slices.Sort(files) // a file in conflict is there more than once
	files = slices.Compact(files)
	return slices.DeleteFunc(files, func(f string) bool { return f == "" }), true
}

// walkFiles goes the folders level by level, so that a list cut short has
// the near ones.
func walkFiles(cwd string) (files []string) {
	for queue := []string{""}; len(queue) > 0 && len(files) <= searchFiles; queue = queue[1:] {
		entries, _ := os.ReadDir(filepath.Join(cwd, filepath.FromSlash(queue[0])))
		for _, e := range entries {
			path := queue[0] + e.Name()
			switch {
			case e.IsDir() && !slices.Contains(skipped, e.Name()):
				queue = append(queue, path+"/")
			case e.Type().IsRegular():
				files = append(files, path)
			}
		}
	}
	return files
}

func withFolders(files []string) []string {
	seen := map[string]bool{}
	var all []string
	for _, f := range files {
		for i := range len(f) {
			if f[i] == '/' && !seen[f[:i+1]] {
				seen[f[:i+1]] = true
				all = append(all, f[:i+1])
			}
		}
	}
	return append(all, files...)
}

// rank puts first what has the query as its name, then names that begin
// with it, names with it inside, paths with it, and paths with its letters
// in order. Without a query the nearest come first.
func rank(paths []string, query string, limit int) []string {
	q := strings.ToLower(strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(query), `\`, "/"), "./"))
	type hit struct {
		path string
		tier int
	}
	var hits []hit
	for _, p := range paths {
		if q == "" {
			hits = append(hits, hit{p, strings.Count(strings.TrimSuffix(p, "/"), "/")})
			continue
		}
		lower := strings.ToLower(p)
		name := strings.TrimSuffix(lower, "/")
		name = name[strings.LastIndexByte(name, '/')+1:]
		switch {
		case name == q:
			hits = append(hits, hit{p, 0})
		case strings.HasPrefix(name, q):
			hits = append(hits, hit{p, 1})
		case strings.Contains(name, q):
			hits = append(hits, hit{p, 2})
		case strings.Contains(lower, q):
			hits = append(hits, hit{p, 3})
		case inOrder(q, lower):
			hits = append(hits, hit{p, 4})
		}
	}
	slices.SortFunc(hits, func(a, b hit) int {
		return cmp.Or(a.tier-b.tier, len(a.path)-len(b.path), strings.Compare(a.path, b.path))
	})
	found := []string{}
	for _, h := range hits[:min(len(hits), limit)] {
		found = append(found, h.path)
	}
	return found
}

func inOrder(letters, in string) bool {
	for _, c := range letters {
		i := strings.IndexRune(in, c)
		if i < 0 {
			return false
		}
		in = in[i+len(string(c)):]
	}
	return true
}
