package hostd

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Pi takes the skills, prompts and extensions of the folder it works in, but
// not of those above it. A conversation opened here has them too: they are
// given to Pi by its arguments. Of two with one name the nearer folder's
// counts, and a folder that isn't trusted gives nothing.

var inheritFile = struct {
	sync.Mutex
	path func() string
}{path: func() string { return filepath.Join(Home(), "folder-inherit.json") }}

// ownOnly are the folders that take nothing from above, and let nothing
// through from there.
func ownOnly() map[string]bool {
	var kept map[string]bool
	b, _ := os.ReadFile(inheritFile.path())
	_ = json.Unmarshal(b, &kept)
	if kept == nil {
		kept = map[string]bool{}
	}
	return kept
}

func setOwnOnly(cwd string, own bool) error {
	inheritFile.Lock()
	defer inheritFile.Unlock()
	kept := ownOnly()
	if own {
		kept[folderID(cwd)] = true
	} else {
		delete(kept, folderID(cwd))
	}
	return replaceFile(inheritFile.path(), rawJSON(kept), 0o600)
}

func folderID(path string) string {
	path = filepath.Clean(path)
	if runtime.GOOS == "windows" {
		path = strings.ToLower(path)
	}
	return path
}

// foldersAbove are those over cwd that have things for Pi, the nearest
// first: up to the home folder, which has the user's own.
func foldersAbove(cwd string) protocol.Inherited {
	r := protocol.Inherited{Sources: []protocol.InheritSource{}}
	own := ownOnly()
	if r.Own = own[folderID(cwd)]; r.Own {
		return r
	}
	home := filepath.Clean(userHome())
	inHome := within(cwd, home)
	for dir := filepath.Dir(filepath.Clean(cwd)); ; dir = filepath.Dir(dir) {
		if inHome && !within(dir, home) || samePath(dir, home) {
			break
		}
		if st, err := os.Stat(filepath.Join(dir, ".pi")); err == nil && st.IsDir() && !samePath(filepath.Join(dir, ".pi"), agentDir()) {
			s := protocol.InheritSource{Dir: dir, Names: []string{}}
			if t, err := projectTrust(dir); err == nil {
				if t, ok := t.(protocol.ProjectTrust); ok {
					s.Trusted = t.Effective == "trusted"
				}
			}
			r.Sources = append(r.Sources, s)
		}
		if own[folderID(dir)] || filepath.Dir(dir) == dir {
			break
		}
	}
	return r
}

// inherited asks the installed Pi what those folders have, and how to give
// it to the Pi that starts in cwd.
func inherited(cwd string) (protocol.Inherited, error) {
	r := foldersAbove(cwd)
	var dirs []string
	for _, s := range r.Sources {
		if s.Trusted {
			dirs = append(dirs, s.Dir)
		}
	}
	if len(dirs) == 0 {
		return r, nil
	}
	answer, err := askHelper("above", cwd, string(rawJSON(dirs)))
	if err != nil {
		return r, err
	}
	var found struct {
		Args  []string            `json:"args"`
		Names map[string][]string `json:"names"`
	}
	if err := json.Unmarshal(answer, &found); err != nil {
		return r, err
	}
	r.Args = found.Args
	for i, s := range r.Sources {
		if names := found.Names[s.Dir]; names != nil {
			r.Sources[i].Names = names
		}
	}
	return r, nil
}
