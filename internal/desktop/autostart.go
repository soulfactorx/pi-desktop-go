package desktop

import (
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// Autostart starts a program when the user signs in, or, in Termux, when the
// phone was switched on. Nothing asks for an administrator.
type Autostart struct {
	Exe  string
	Args []string
	// Home is the user's folder.
	Home string
}

// Supported tells whether this system has such a way.
func (s Autostart) Supported() bool {
	return s.path(runtime.GOOS) != "" || runtime.GOOS == "windows"
}

// Note is what the user has to do besides.
func (s Autostart) Note() string {
	if runtime.GOOS == "android" {
		return "Termux:Boot 앱도 설치해 한 번 열어 두어야 합니다 (F-Droid나 GitHub)."
	}
	return ""
}

// path is the file that starts the program, where it is a file.
func (s Autostart) path(goos string) string {
	switch goos {
	case "linux":
		config := os.Getenv("XDG_CONFIG_HOME")
		if !filepath.IsAbs(config) {
			config = filepath.Join(s.Home, ".config")
		}
		return filepath.Join(config, "autostart", ID+".desktop")
	case "darwin":
		return filepath.Join(s.Home, "Library", "LaunchAgents", ID+".plist")
	case "android":
		return filepath.Join(s.Home, ".termux", "boot", "pi-desktop-server")
	}
	return ""
}

func (s Autostart) content(goos string) string {
	switch goos {
	case "linux":
		return "[Desktop Entry]\nType=Application\nName=Pi Desktop\nExec=" + quoteExec(s.Exe) + " " + strings.Join(s.Args, " ") +
			"\nIcon=" + ID + "\nX-GNOME-Autostart-Delay=5\nX-KDE-autostart-after=panel\n"
	case "darwin":
		var b strings.Builder
		for _, a := range append([]string{s.Exe}, s.Args...) {
			b.WriteString("<string>")
			_ = xml.EscapeText(&b, []byte(a))
			b.WriteString("</string>")
		}
		return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>` + ID + `</string>
<key>ProgramArguments</key><array>` + b.String() + `</array>
<key>RunAtLoad</key><true/>
</dict></plist>
`
	}
	return "#!/data/data/com.termux/files/usr/bin/sh\ntermux-wake-lock\nexec '" + strings.ReplaceAll(s.Exe, "'", `'\''`) + "' " + strings.Join(s.Args, " ") + "\n"
}

func (s Autostart) On() (bool, error) {
	if runtime.GOOS == "windows" {
		return registered()
	}
	_, err := os.Stat(s.path(runtime.GOOS))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}

func (s Autostart) Set(on bool) error {
	if !s.Supported() {
		return errors.New("이 시스템에서는 할 수 없습니다")
	}
	if runtime.GOOS == "windows" {
		return register(`"`+s.Exe+`" `+strings.Join(s.Args, " "), on)
	}
	path := s.path(runtime.GOOS)
	if !on {
		if err := os.Remove(path); !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(s.content(runtime.GOOS)), 0o755)
}
