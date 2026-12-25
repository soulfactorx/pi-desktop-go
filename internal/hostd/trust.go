package hostd

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Whether Pi may load what a project brings (its .pi folder: extensions are
// programs). Pi asks this in the terminal, but can't in RPC mode, so the app
// asks before it opens the folder. The rules and the file are Pi's own
// (security.md, trust-manager.ts): a decision made here counts there too.

// gated are the things in .pi that need the project to be trusted.
var gated = []string{"settings.json", "mcp.json", "extensions", "skills", "prompts", "themes", "SYSTEM.md", "APPEND_SYSTEM.md"}

func projectTrust(cwd string) (any, error) {
	if cwd == "" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "cwd가 필요합니다")
	}
	t := protocol.ProjectTrust{Cwd: cwd, Required: needsTrust(cwd), Default: "ask"}
	var settings struct {
		Default string `json:"defaultProjectTrust"`
	}
	_ = json.Unmarshal(readSettings(), &settings)
	if settings.Default == "always" || settings.Default == "never" {
		t.Default = settings.Default
	}
	saved, err := readTrust()
	if err != nil {
		return nil, err
	}
	for dir := realPath(cwd); ; dir = filepath.Dir(dir) { // the nearest folder's counts
		for key, v := range saved {
			if v != nil && samePath(key, dir) {
				t.Saved = v
			}
		}
		if t.Saved != nil || filepath.Dir(dir) == dir {
			break
		}
	}
	yes := t.Default == "always"
	if t.Saved != nil {
		yes = *t.Saved
	}
	switch {
	case !t.Required || yes:
		t.Effective = "trusted"
	case t.Saved == nil && t.Default == "ask":
		t.Effective = "ask"
	default:
		t.Effective = "untrusted"
	}
	return t, nil
}

// needsTrust tells whether the folder has something to be trusted with:
// gated things in its .pi, or .agents/skills in it or a folder above. The
// user's own ~/.agents/skills is no project's.
func needsTrust(cwd string) bool {
	dir := realPath(cwd)
	for _, name := range gated {
		if _, err := os.Stat(filepath.Join(dir, ".pi", name)); err == nil {
			return true
		}
	}
	own := filepath.Join(realPath(userHome()), ".agents", "skills")
	for {
		skills := filepath.Join(dir, ".agents", "skills")
		if _, err := os.Stat(skills); err == nil && !samePath(skills, own) {
			return true
		}
		if filepath.Dir(dir) == dir {
			return false
		}
		dir = filepath.Dir(dir)
	}
}

// setProjectTrust saves a decision; nil takes it back.
func setProjectTrust(cwd string, decision *bool) (any, error) {
	if cwd == "" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "cwd가 필요합니다")
	}
	unlock, err := lockFile(trustPath())
	if err != nil {
		return nil, err
	}
	defer unlock()
	saved, err := readTrust()
	if err != nil {
		return nil, err
	}
	dir := realPath(cwd)
	for key := range saved {
		if samePath(key, dir) {
			delete(saved, key)
		}
	}
	if decision != nil {
		saved[dir] = decision
	}
	b, err := protocol.Encode(saved)
	if err != nil {
		return nil, err
	}
	var pretty strings.Builder
	enc := json.NewEncoder(&pretty)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(json.RawMessage(b)); err != nil {
		return nil, err
	}
	if err := os.WriteFile(trustPath(), []byte(pretty.String()), 0o644); err != nil {
		return nil, err
	}
	return projectTrust(cwd)
}

func trustPath() string { return filepath.Join(agentDir(), "trust.json") }

func readTrust() (map[string]*bool, error) {
	saved := map[string]*bool{}
	b, err := os.ReadFile(trustPath())
	if errors.Is(err, os.ErrNotExist) {
		return saved, nil
	}
	if err == nil {
		err = json.Unmarshal([]byte(strings.TrimPrefix(string(b), "\uFEFF")), &saved)
	}
	if err != nil {
		return nil, fmt.Errorf("%s 파일을 읽지 못했습니다: %w", trustPath(), err)
	}
	if saved == nil {
		saved = map[string]*bool{}
	}
	return saved, nil
}

// lockFile takes the lock Pi takes for its files (proper-lockfile: a folder beside the
// file, which counts as left behind after ten seconds).
func lockFile(path string) (func(), error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	lock := path + ".lock"
	for range 50 {
		err := os.Mkdir(lock, 0o755)
		if err == nil {
			return func() { _ = os.Remove(lock) }, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		if st, err := os.Stat(lock); err == nil && time.Since(st.ModTime()) > 10*time.Second {
			_ = os.Remove(lock)
		}
		time.Sleep(20 * time.Millisecond)
	}
	return nil, errors.New("다른 Pi가 이 파일을 쓰고 있습니다. 잠시 뒤 다시 해 보세요")
}

func realPath(path string) string {
	if abs, err := filepath.Abs(path); err == nil {
		path = abs
	}
	if real, err := filepath.EvalSymlinks(path); err == nil {
		return real
	}
	return path
}

func samePath(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	return a == b || runtime.GOOS == "windows" && strings.EqualFold(a, b)
}
