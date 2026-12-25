package app

import (
	"context"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Notice is something to call the user back for.
type Notice struct {
	Session string
	Title   string
	Text    string
}

const watchEvery = 2 * time.Second

// Watch tells when Pi is done or asks something, until ctx ends. What
// happens while looking says the user is there is not told of.
func Watch(ctx context.Context, a *App, looking func() bool, show func(Notice)) {
	var before map[string]protocol.SessionSummary
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(watchEvery):
		}
		list, err := ask[[]protocol.SessionSummary](a, "local", protocol.SessionList, nil, quick)
		if err != nil {
			continue // the daemon is away; it comes back with the same sessions
		}
		notices, now := compare(before, list)
		before = now
		if len(notices) > 0 && !looking() {
			for _, n := range notices {
				show(n)
			}
		}
	}
}

// compare finds what is worth telling between two looks at the sessions.
// The texts are the same in frontend/src/notify.ts.
func compare(before map[string]protocol.SessionSummary, list []protocol.SessionSummary) ([]Notice, map[string]protocol.SessionSummary) {
	var notices []Notice
	now := map[string]protocol.SessionSummary{}
	for _, s := range list {
		now[s.SessionID] = s
		was, known := before[s.SessionID]
		n := Notice{Session: s.SessionID, Title: s.Title}
		switch {
		case !known:
			continue
		case s.PendingUI > was.PendingUI:
			n.Text = "Pi가 답을 기다립니다"
		case was.State == "running" && s.State == "exited":
			n.Text = "Pi가 끝났습니다"
		case was.Busy && !s.Busy:
			n.Text = "작업을 마쳤습니다"
		default:
			continue
		}
		if n.Title == "" {
			n.Title = "Pi Desktop"
		}
		notices = append(notices, n)
	}
	return notices, now
}

// Looking tells whether a page in a browser shows itself now: hidden ones
// don't ask for the sessions (App.tsx).
func Looking(a *App) bool { return time.Since(time.UnixMilli(a.asked.Load())) < 3*watchEvery }

// SetNotifies says that this program shows the notices, so that pages don't.
func SetNotifies(a *App) { a.notifies.Store(true) }

// Notifies tells a page whether notices are shown without it.
func (a *App) Notifies() bool { return a.notifies.Load() }
