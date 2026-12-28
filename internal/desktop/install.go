package desktop

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// ID is the app's name for the system. On Wayland a window has the icon of
// the menu entry that is called so.
const ID = "io.github.soulfactorx.pi-desktop-go"

// Install puts this program among the user's own on Linux, with an entry and
// an icon in the menu, and returns where it is. home is the user's folder,
// data where the menu's things are, usually ~/.local/share.
func Install(exe, home, data string, icon []byte) (string, error) {
	to := filepath.Join(home, ".local", "bin", "pi-desktop")
	if exe != to {
		if err := copyProgram(exe, to); err != nil {
			return "", err
		}
	}
	entry := "[Desktop Entry]\nType=Application\nName=Pi Desktop\nComment=Pi 코딩 에이전트의 창\n" +
		"Exec=" + quoteExec(to) + "\nIcon=" + ID + "\nCategories=Development;\nStartupWMClass=" + ID + "\n"
	for path, b := range map[string][]byte{
		filepath.Join(data, "applications", ID+".desktop"):                     []byte(entry),
		filepath.Join(data, "icons", "hicolor", "scalable", "apps", ID+".svg"): icon,
	} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return "", err
		}
		if err := os.WriteFile(path, b, 0o644); err != nil {
			return "", err
		}
	}
	return to, nil
}

// quoteExec writes a path for an entry's Exec: in quotes these have a
// meaning; % has one everywhere.
func quoteExec(path string) string {
	return `"` + strings.NewReplacer(`\`, `\\\\`, `"`, `\\"`, "`", "\\\\`", "$", `\\$`, "%", "%%").Replace(path) + `"`
}

// copyProgram replaces the file: one that runs can't be written to.
func copyProgram(from, to string) error {
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.CreateTemp(filepath.Dir(to), ".pi-desktop-")
	if err != nil {
		return err
	}
	defer os.Remove(out.Name())
	_, err = io.Copy(out, in)
	if err = errors.Join(err, out.Chmod(0o755), out.Close()); err != nil {
		return err
	}
	return os.Rename(out.Name(), to)
}
