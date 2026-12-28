package hostd

import (
	"context"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	gitWait      = 10 * time.Second
	changesShown = 300
	diffShown    = 400_000
)

func git(cwd string, args ...string) (string, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), gitWait)
	defer cancel()
	// Without the lock: another git may be at work. And without the program a
	// repository may name to watch its files.
	cmd := exec.CommandContext(ctx, "git", append([]string{"--no-optional-locks", "-c", "core.quotepath=false", "-c", "core.fsmonitor=false"}, args...)...)
	cmd.Dir = cwd
	hideWindow(cmd)
	b, err := cmd.Output()
	return strings.TrimRight(string(b), "\r\n"), err == nil
}

var account = regexp.MustCompile(`(?i)^([a-z][a-z0-9+.-]*://)[^@/]+@`)

// gitAbout tells of the repository a folder is in; it only reads. Nil:
// there is none, or no git.
func gitAbout(cwd string) *protocol.GitInfo {
	root, ok := git(cwd, "rev-parse", "--show-toplevel")
	if !ok || root == "" {
		return nil
	}
	info := &protocol.GitInfo{Root: filepath.FromSlash(root), Changes: []protocol.GitChange{}}
	var wg sync.WaitGroup
	one := func(into *string, args ...string) {
		wg.Go(func() { *into, _ = git(cwd, args...) })
	}
	var counts, status string
	one(&info.Branch, "symbolic-ref", "--quiet", "--short", "HEAD")
	one(&info.Head, "rev-parse", "--short", "HEAD")
	one(&info.Subject, "log", "-1", "--format=%s")
	one(&info.Remote, "remote", "get-url", "origin")
	one(&counts, "rev-list", "--left-right", "--count", "HEAD...@{upstream}")
	one(&status, "status", "--porcelain=v1", "-z")
	wg.Wait()
	info.Remote = account.ReplaceAllString(info.Remote, "$1")
	if f := strings.Fields(counts); len(f) == 2 {
		info.Ahead, _ = strconv.Atoi(f[0])
		info.Behind, _ = strconv.Atoi(f[1])
	}
	info.Changes, info.Changed = gitChanges(status)
	return info
}

// gitChanges reads `status --porcelain=v1 -z`: two letters, a space and a
// path; after a renamed one comes what it was called.
func gitChanges(status string) (list []protocol.GitChange, count int) {
	list = []protocol.GitChange{}
	parts := strings.Split(status, "\x00")
	for i := 0; i < len(parts); i++ {
		if len(parts[i]) < 4 {
			continue
		}
		c := protocol.GitChange{State: parts[i][:2], Path: parts[i][3:]}
		if strings.ContainsAny(c.State, "RC") {
			i++
		}
		if count++; count <= changesShown {
			list = append(list, c)
		}
	}
	return list, count
}

// gitDiff shows how a changed file differs from the last commit.
func gitDiff(cwd, path string) (any, error) {
	root, ok := git(cwd, "rev-parse", "--show-toplevel")
	if !ok {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "git 저장소가 아닙니다")
	}
	diff, _ := git(root, "diff", "--no-ext-diff", "--no-textconv", "HEAD", "--", ":(literal)"+path)
	if diff == "" { // a new file, or no commit yet
		diff, _ = git(root, "diff", "--no-ext-diff", "--no-textconv", "--cached", "--", ":(literal)"+path)
	}
	if diff == "" {
		text, err := readText(filepath.Join(root, filepath.FromSlash(path)))
		if err != nil {
			return nil, err
		}
		diff = "+" + strings.ReplaceAll(text.Text, "\n", "\n+")
	}
	if len(diff) > diffShown {
		diff = strings.ToValidUTF8(diff[:diffShown], "") + "\n…"
	}
	return diff, nil
}
