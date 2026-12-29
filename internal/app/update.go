package app

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
	"github.com/soulfactorx/pi-desktop-go/internal/update"
)

// UpdateStatus is what a page needs to know of this program's releases.
type UpdateStatus struct {
	// Version runs now. A page that was loaded from another is out of date.
	Version string `json:"version"`
	// Ready is a newer one that was fetched and waits to be started.
	Ready string `json:"ready,omitempty"`
	// Fetching is a newer one that is being fetched.
	Fetching string `json:"fetching,omitempty"`
	// Newer is one for the user to fetch from Page.
	Newer string `json:"newer,omitempty"`
	Page  string `json:"page,omitempty"`
}

// SetUpdater lets pages see and start the updates of u.
func SetUpdater(a *App, u *update.Updater) { a.updater = u }

func (a *App) UpdateStatus() UpdateStatus {
	s := UpdateStatus{Version: update.Version}
	if a.updater != nil {
		s.Ready, s.Fetching, s.Newer, s.Page = a.updater.Ready(), a.updater.Fetching(), a.updater.Newer(), update.Releases()+"/latest"
	}
	return s
}

var errNoUpdates = errors.New("이 앱은 스스로 업데이트하지 않습니다")

// CheckUpdate looks for a newer version now, not at the next hour, and
// returns once it is fetched. That goes on when the page that asked is gone.
func (a *App) CheckUpdate() (UpdateStatus, error) {
	if a.updater == nil {
		return a.UpdateStatus(), errNoUpdates
	}
	if err := a.updater.Check(context.Background()); err != nil {
		return a.UpdateStatus(), fmt.Errorf("업데이트를 확인하지 못했습니다: %w", err)
	}
	return a.UpdateStatus(), nil
}

// ApplyUpdate starts the newer version in the place of this one. The page
// sees by the version when it is there.
func (a *App) ApplyUpdate() error {
	if a.updater == nil {
		return errNoUpdates
	}
	return a.updater.Apply()
}

// awayFor is how long nobody must have looked before the program updates by
// itself. Less, and it could happen while a phone shows its photos to choose
// from, and the page would load again without them.
const awayFor = 5 * time.Minute

// Unattended tells whether the program may be replaced unnoticed: nobody
// looks, and no run is about to end or to ask something.
func Unattended(a *App) bool {
	if time.Since(time.UnixMilli(a.seen.Load())) < awayFor {
		return false
	}
	for _, host := range append([]string{"local"}, a.others.connected()...) {
		list, err := ask[[]protocol.SessionSummary](a, host, protocol.SessionList, nil, quick)
		if err != nil || slices.ContainsFunc(list, func(s protocol.SessionSummary) bool { return s.Busy }) {
			return false
		}
	}
	return true
}
