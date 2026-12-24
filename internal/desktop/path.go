// Package desktop is what a program started from a window, not a terminal,
// has to see to by itself.
package desktop

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

const mark = "__PI_DESKTOP_PATH__"

// FixPath adds the folders a terminal's PATH has: an app opened from the Dock
// or a menu gets only the system's, and Pi, Node and what Pi runs are often
// in others. It asks the login shell, and adds the usual ones that exist.
func FixPath() {
	if runtime.GOOS == "windows" {
		return
	}
	path := filepath.SplitList(os.Getenv("PATH"))
	home, _ := os.UserHomeDir()
	more := append(filepath.SplitList(shellPath()), "/opt/homebrew/bin", "/usr/local/bin", filepath.Join(home, ".local", "bin"))
	for _, d := range more {
		if st, err := os.Stat(d); filepath.IsAbs(d) && !slices.Contains(path, d) && err == nil && st.IsDir() {
			path = append(path, d)
		}
	}
	_ = os.Setenv("PATH", strings.Join(path, string(os.PathListSeparator)))
}

// shellPath is the PATH the user's shell makes, or "" when it takes long.
// -i too: nvm and fnm are usually set up in .bashrc or .zshrc.
func shellPath() string {
	shell := os.Getenv("SHELL")
	if !filepath.IsAbs(shell) {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, shell, "-l", "-i", "-c", "printf '"+mark+"%s"+mark+"' \"$PATH\"")
	cmd.WaitDelay = 200 * time.Millisecond
	ownSession(cmd)
	out, _ := cmd.Output()
	parts := strings.Split(string(out), mark) // whatever the profile prints is around it
	if len(parts) < 3 {
		return ""
	}
	return parts[len(parts)-2]
}
