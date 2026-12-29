package app

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
)

// noticesFile says whether the user turned off the notices that this machine
// itself shows. Those of a browser are turned off there (frontend/src/notify.ts).
type noticesFile struct {
	Off bool `json:"off"`
}

func noticesPath() string { return filepath.Join(hostd.Home(), "notices.json") }

// NoticesOn tells whether this machine shows its notices: yes, until the user
// says otherwise. It is read each time, because the window and the web server
// can run side by side.
func (a *App) NoticesOn() bool {
	var f noticesFile
	b, err := os.ReadFile(noticesPath())
	return err != nil || json.Unmarshal(b, &f) != nil || !f.Off
}

// SetNoticesOn turns them on and off.
func (a *App) SetNoticesOn(on bool) error {
	b, err := json.Marshal(noticesFile{Off: !on})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(hostd.Home(), 0o700); err != nil {
		return err
	}
	return os.WriteFile(noticesPath(), b, 0o600)
}
