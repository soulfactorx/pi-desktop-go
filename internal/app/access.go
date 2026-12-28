package app

import "errors"

// Access is how browsers on other devices reach this app.
type Access struct {
	On bool `json:"on"`
	// Problem is why it isn't open although it is on.
	Problem string `json:"problem,omitempty"`
	// Addresses are what to open on another device.
	Addresses []string `json:"addresses"`
	// Fingerprint is the certificate's, to compare with what a browser shows.
	Fingerprint string `json:"fingerprint,omitempty"`
	// Password and Viewer tell whether there is a password, and one that
	// only lets look.
	Password bool `json:"password"`
	Viewer   bool `json:"viewer"`
}

// Door opens the app to other devices (internal/webserver).
type Door interface {
	Access() Access
	SetAccess(on bool) error
	// NewPassword makes a password up in the place of the one before, and
	// signs out who came in with that.
	NewPassword(viewer bool) (string, error)
	RemoveViewer() error
}

// Starter starts the app by itself when the user signs in (desktop.Autostart).
type Starter interface {
	Supported() bool
	On() (bool, error)
	Set(on bool) error
	Note() string
}

// AutoStart is whether the app does.
type AutoStart struct {
	Supported bool   `json:"supported"`
	On        bool   `json:"on"`
	Note      string `json:"note,omitempty"`
}

// SetStarter lets pages turn s on and off.
func SetStarter(a *App, s Starter) { a.starter = s }

func (a *App) AutoStart() (AutoStart, error) {
	if a.starter == nil || !a.starter.Supported() {
		return AutoStart{}, nil
	}
	on, err := a.starter.On()
	return AutoStart{Supported: true, On: on, Note: a.starter.Note()}, err
}

func (a *App) SetAutoStart(on bool) error {
	if a.starter == nil {
		return errors.New("이 시스템에서는 할 수 없습니다")
	}
	return a.starter.Set(on)
}

// SetDoor lets pages open and close d.
func SetDoor(a *App, d Door) { a.door = d }

func (a *App) Access() (Access, error) {
	if a.door == nil {
		return Access{}, errNoDoor
	}
	return a.door.Access(), nil
}

func (a *App) SetAccess(on bool) error {
	if a.door == nil {
		return errNoDoor
	}
	err := a.door.SetAccess(on)
	what := "다른 기기에서 접속 끄기"
	if on {
		what = "다른 기기에서 접속 켜기"
	}
	note("local", what, "", err)
	return err
}

func (a *App) NewPassword(viewer bool) (string, error) {
	if a.door == nil {
		return "", errNoDoor
	}
	return a.door.NewPassword(viewer)
}

func (a *App) RemoveViewer() error {
	if a.door == nil {
		return errNoDoor
	}
	return a.door.RemoveViewer()
}

var errNoDoor = errors.New("이 앱은 다른 기기에 열 수 없습니다")
