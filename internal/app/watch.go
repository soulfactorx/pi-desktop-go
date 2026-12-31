package app

import (
	"context"
	"errors"
	"log"
	"maps"
	"slices"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
	"github.com/soulfactorx/pi-desktop-go/internal/push"
)

// Notice is something to call the user back for.
type Notice struct {
	Title   string
	Text    string
	Host    string
	Session string
	Task    string // where there is no session: which of the tasks
	Space   string // as a session's
}

const watchEvery = 2 * time.Second

// Watch tells when Pi is done or asks something, here or on another machine
// that is connected, until ctx ends. What happens while looking says the
// user is there is not told of. The rest is kept for the pages, too, until it
// is looked into (Unseen).
func Watch(ctx context.Context, a *App, looking func() bool, show func(Notice)) {
	before := map[string]map[string]protocol.SessionSummary{}
	tasks := map[string][]protocol.AgentTask{}
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(watchEvery):
		}
		list := append([]string{"local"}, a.others.connected()...)
		for host, was := range before {
			// Where something was going on, the end of it is waited for:
			// asking connects again.
			if !slices.Contains(list, host) && slices.ContainsFunc(slices.Collect(maps.Values(was)), func(s protocol.SessionSummary) bool { return s.Busy }) {
				list = append(list, host)
			}
		}
		for _, host := range list {
			if _, err := a.host(host); err != nil {
				delete(before, host) // the user removed it
				continue
			}
			list, err := ask[[]protocol.SessionSummary](a, host, protocol.SessionList, nil, quick)
			if err != nil {
				continue // the daemon is away; it comes back with the same sessions
			}
			notices, now := compare(before[host], list)
			before[host] = now
			// A daemon from before the agent knows of no tasks.
			if done, err := ask[[]protocol.AgentTask](a, host, protocol.AgentTasksMethod, nil, quick); err == nil {
				notices = append(notices, newTasks(tasks[host], done)...)
				tasks[host] = done
			}
			if len(notices) > 0 && !looking() {
				for _, n := range notices {
					n.Host = host
					if a.NoticesOn() {
						if err := addUnseen(n, time.Now()); err != nil {
							log.Print("unseen: ", err)
						}
					}
					show(n)
				}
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
		n := Notice{Session: s.SessionID, Title: s.Title, Space: s.Space}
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

// newTasks finds the agent's tasks to tell of. before is nil at the first look.
func newTasks(before, list []protocol.AgentTask) []Notice {
	var notices []Notice
	for _, t := range list {
		if before == nil || slices.Contains(before, t) {
			continue
		}
		text := map[string]string{"done": "예약한 일을 마쳤습니다", "failed": "예약한 일을 하지 못했습니다", "waiting": "다른 에이전트가 맡긴 일입니다. 승인을 기다립니다"}[t.Status]
		if t.Text != "" {
			text = t.Text
		}
		space := "agent"
		if t.Status == "mate" { // internal/hostd/mate.go
			space = "mate"
		}
		notices = append(notices, Notice{Title: t.Title, Text: text, Task: t.ID, Space: space})
	}
	return notices
}

// Looking tells whether a page in a browser shows itself now: hidden ones
// don't ask for the sessions (App.tsx).
func Looking(a *App) bool { return time.Since(time.UnixMilli(a.asked.Load())) < 3*watchEvery }

// SetNotifies says that this program shows the notices, with show, so that
// no browser has to.
func SetNotifies(a *App, show func(Notice) error) { a.show.Store(&show) }

// Notifies tells a page whether notices are shown without it.
func (a *App) Notifies() bool { return a.show.Load() != nil }

// Push sends the notices to the browsers that asked for them, until ctx ends.
func Push(ctx context.Context, a *App) {
	Watch(ctx, a, func() bool { return Looking(a) }, func(n Notice) {
		go func() {
			if _, err := a.push.Send(ctx, message(n)); err != nil {
				log.Print("push: ", err)
			}
		}()
	})
}

func message(n Notice) push.Message {
	return push.Message{Title: n.Title, Text: n.Text, Host: n.Host, Session: n.Session}
}

// Hidden is told by a page that is no longer seen: from now on, not only in
// a while, notices are wanted.
func (a *App) Hidden() { a.asked.Store(0) }

// PushKey is the key a browser subscribes to notices with.
func (a *App) PushKey() (string, error) { return a.push.Key() }

// PushSubscribe has the notices sent to a browser.
func (a *App) PushSubscribe(s push.Subscription) error { return a.push.Subscribe(s) }

// TestNotice shows a notice the way the others come.
func (a *App) TestNotice() error {
	n := Notice{Title: "Pi Desktop", Text: "알림이 잘 옵니다"}
	if show := a.show.Load(); show != nil {
		return (*show)(n)
	}
	ctx, cancel := context.WithTimeout(context.Background(), quick)
	defer cancel()
	sent, err := a.push.Send(ctx, message(n))
	if sent > 0 {
		return nil
	}
	if err == nil {
		err = errors.New("알림을 받기로 한 브라우저가 없습니다")
	}
	return err
}
