package hosts

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// keep is how many events of a session are kept here. A reader further
// behind starts again from a snapshot.
const keep = 10_000

// Session is the app's copy of a session that somebody follows.
type Session struct {
	host *Host
	id   string

	mu      sync.Mutex
	changed chan struct{} // closed at each change, and made anew
	entries []protocol.Entry
	last    int64 // the last event's number, also when it is not kept
	state   State
	version int
	readers int
}

// State is what a page shows of a session beside its events.
type State struct {
	// Online: the daemon is connected and the events are coming.
	Online  bool                     `json:"online"`
	Problem string                   `json:"problem,omitempty"`
	Session *protocol.SessionSummary `json:"session,omitempty"`
	Writer  string                   `json:"writer"`
	// Gone: the daemon doesn't have the session (any more).
	Gone bool                 `json:"gone"`
	Exit *protocol.ExitNotice `json:"exit,omitempty"`
	// Dialogs are the questions of Pi's extensions that wait for an answer,
	// as Pi sent them.
	Dialogs []json.RawMessage `json:"dialogs"`
}

// Batch is what a follower gets: any of these.
type Batch struct {
	State    *State             `json:"state,omitempty"`
	Snapshot *protocol.Snapshot `json:"snapshot,omitempty"`
	Events   []protocol.Entry   `json:"events,omitempty"`
}

// pace is the time between two batches: a frame. A window takes one batch of
// 50 events much faster than 50 of one.
const pace = 16 * time.Millisecond

// Follow sends the session as it is and as it goes on, until ctx ends or
// send fails. after is the last event the follower has; 0 is none. Nothing
// is ever left out: who is too far behind gets a snapshot.
func (h *Host) Follow(ctx context.Context, id string, after int64, send func(Batch) error) error {
	s := h.follow(id)
	defer h.unfollow(s)
	// Failing to connect is told as a state, and tried again.
	go func() {
		if _, err := h.connect(ctx); err != nil {
			s.offline(err)
			go h.retry()
		}
	}()
	if after == 0 {
		after = -1 // from a snapshot
	}
	seen := -1
	for {
		s.mu.Lock()
		changed := s.changed
		var b Batch
		if s.version != seen {
			seen = s.version
			st := s.state
			st.Dialogs = slices.Clone(st.Dialogs)
			b.State = &st
		}
		live := s.state.Online && !s.state.Gone
		gap := after < 0 || after < s.last && (len(s.entries) == 0 || s.entries[0].Seq > after+1) || after > s.last && live
		if !gap && after < s.last {
			b.Events = slices.Clone(s.entries[after+1-s.entries[0].Seq:])
			after = s.last
		}
		s.mu.Unlock()

		if gap && live {
			var snap protocol.Snapshot
			err := h.Call(ctx, protocol.SessionSnapshot, protocol.SessionRef{SessionID: id}, &snap)
			switch {
			case ctx.Err() != nil:
				return ctx.Err()
			case err == nil:
				// A message so long that its beginning is no longer kept
				// goes on from what is; its end has all of it.
				b.Snapshot, after = &snap, max(snap.Seq, s.before())
			default:
				if from := s.before(); from >= 0 {
					after = from // Pi has ended: what it did last is still here
				} else {
					s.problem(err)
				}
			}
		}
		if b.State != nil || b.Snapshot != nil || len(b.Events) > 0 {
			if err := send(b); err != nil {
				return err
			}
		}
		if gap && after >= 0 {
			continue // the events after it may be here already
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-changed:
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(pace):
		}
	}
}

func (h *Host) follow(id string) *Session {
	h.mu.Lock()
	s := h.sessions[id]
	isNew := s == nil
	if isNew {
		s = &Session{host: h, id: id, changed: make(chan struct{}), state: State{Writer: protocol.WriterNone, Dialogs: []json.RawMessage{}}}
		h.sessions[id] = s
	}
	s.readers++
	peer := h.peer
	h.mu.Unlock()
	if isNew && peer != nil {
		s.attach(peer)
	}
	return s
}

// unfollow drops the copy when nobody reads it: attaching again is cheap.
func (h *Host) unfollow(s *Session) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if s.readers--; s.readers > 0 {
		return
	}
	delete(h.sessions, s.id)
	if h.peer != nil {
		peer := h.peer
		go func() {
			_ = peer.Call(context.Background(), protocol.SessionDetach, protocol.SessionRef{SessionID: s.id}, nil)
		}()
	}
}

func (h *Host) followedSession(id string) *Session {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.sessions[id]
}

// attach asks for the events after the last one here.
func (s *Session) attach(peer *protocol.Peer) {
	s.mu.Lock()
	last := s.last
	s.mu.Unlock()
	answer := peer.Start(protocol.SessionAttach, protocol.AttachParams{SessionID: s.id, LastSeq: last})
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		var r protocol.AttachResult
		err := answer(ctx, &r)
		s.change(func() {
			var e *protocol.Error
			switch {
			case errors.As(err, &e) && e.Code == protocol.CodeSessionNotFound:
				s.state.Online, s.state.Gone, s.state.Problem = true, true, ""
				s.state.Dialogs = []json.RawMessage{}
			case err != nil:
				s.state.Online, s.state.Problem = false, err.Error()
			default:
				s.state.Online, s.state.Gone, s.state.Problem = true, false, ""
				s.state.Session, s.state.Writer = &r.Session, r.Writer
				s.state.Dialogs = slices.DeleteFunc(s.state.Dialogs, func(d json.RawMessage) bool { return !slices.Contains(r.PendingUI, idOf(d)) })
			}
		})
	}()
}

// change makes a change to the state and wakes the readers.
func (s *Session) change(f func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f()
	s.version++
	s.wake()
}

func (s *Session) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
}

func (s *Session) offline(err error) {
	s.change(func() { s.state.Online, s.state.Problem = false, err.Error() })
}

func (s *Session) problem(err error) {
	s.mu.Lock()
	same := s.state.Problem == err.Error()
	s.mu.Unlock()
	if !same {
		s.change(func() { s.state.Problem = err.Error() })
	}
}

// before is the number before the first event kept here, or -1.
func (s *Session) before() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.entries) == 0 {
		return -1
	}
	return s.entries[0].Seq - 1
}

func idOf(event json.RawMessage) string {
	var e struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(event, &e)
	return e.ID
}

func (h *Host) onEvent(raw json.RawMessage) {
	var n protocol.EventNotice
	if json.Unmarshal(raw, &n) != nil {
		return
	}
	s := h.followedSession(n.SessionID)
	if s == nil {
		return
	}
	var e struct {
		Type   string `json:"type"`
		Method string `json:"method"`
	}
	_ = json.Unmarshal(n.Event, &e)

	s.mu.Lock()
	defer s.mu.Unlock()
	if n.Seq <= s.last {
		return // sent again
	}
	if n.Seq != s.last+1 {
		s.entries = nil // what is kept has no holes
	}
	s.last = n.Seq
	s.entries = append(s.entries, n.Entry)
	if e.Type == protocol.ReplacedEvent {
		s.entries = nil // so that every follower asks for a snapshot
	}
	if len(s.entries) > keep+keep/4 {
		s.entries = slices.Clone(s.entries[len(s.entries)-keep:])
	}
	if e.Type == "extension_ui_request" && slices.Contains([]string{"select", "confirm", "input", "editor"}, e.Method) {
		s.state.Dialogs = append(s.state.Dialogs, n.Event)
		s.version++
	}
	s.wake()
}

func (h *Host) onResolved(raw json.RawMessage) {
	var n protocol.UIResolvedNotice
	_ = json.Unmarshal(raw, &n)
	if s := h.followedSession(n.SessionID); s != nil {
		s.change(func() {
			s.state.Dialogs = slices.DeleteFunc(slices.Clone(s.state.Dialogs), func(d json.RawMessage) bool { return idOf(d) == n.ID })
		})
	}
}

func (h *Host) onExit(raw json.RawMessage) {
	var n protocol.ExitNotice
	_ = json.Unmarshal(raw, &n)
	if s := h.followedSession(n.SessionID); s != nil {
		s.change(func() {
			s.state.Exit = &n
			if s.state.Session != nil {
				v := *s.state.Session
				v.State, v.Busy, v.ExitCode = "exited", false, n.ExitCode
				s.state.Session = &v
			}
		})
	}
}

func (h *Host) onWriter(raw json.RawMessage) {
	var n protocol.WriterNotice
	_ = json.Unmarshal(raw, &n)
	if s := h.followedSession(n.SessionID); s != nil {
		s.change(func() { s.state.Writer = n.Writer })
	}
}
