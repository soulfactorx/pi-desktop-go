// Package hosts is the app's side of the daemons: one connection to each
// host, made again when it breaks, and a copy of each followed session's
// events for the windows and browsers to read at their own pace.
package hosts

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Host is one machine Pi runs on.
type Host struct {
	// connector makes the command whose standard input and output lead to
	// the daemon, and tells the build the daemon should be ("" is any).
	// afresh: the last one led nowhere.
	connector func(afresh bool) (*exec.Cmd, string, error)
	far       bool // over a line that can be down, see failed

	connecting sync.Mutex // held while a connection is made

	mu       sync.Mutex
	peer     *protocol.Peer
	info     protocol.HostInfo
	outdated bool // the daemon is another build than ours, kept for its work
	sessions map[string]*Session
	retrying bool
	closed   bool

	failures int
	problem  error     // of the last try
	notUntil time.Time // when to try again
}

// New makes a host; it is connected to when it is first asked something.
func New(connector func(afresh bool) (*exec.Cmd, string, error)) *Host {
	return &Host{connector: connector, sessions: map[string]*Session{}}
}

// NewFar makes a host on another machine.
func NewFar(connector func(afresh bool) (*exec.Cmd, string, error)) *Host {
	h := New(connector)
	h.far = true
	return h
}

// helloWait covers a daemon that has to be started, and a slow disk.
const helloWait = 20 * time.Second

// connect gives the connection there is, or a new one.
func (h *Host) connect(ctx context.Context) (*protocol.Peer, error) {
	h.connecting.Lock()
	defer h.connecting.Unlock()
	h.mu.Lock()
	peer, closed, problem := h.peer, h.closed, h.problem
	early := time.Now().Before(h.notUntil)
	h.mu.Unlock()
	if closed {
		return nil, errors.New("연결을 닫았습니다")
	}
	if peer != nil {
		return peer, nil
	}
	if early {
		return nil, problem
	}
	// Who asks may give up before a slow line has carried the program over:
	// it is of use to the next one.
	ctx = context.WithoutCancel(ctx)
	peer, info, want, err := h.dial(ctx)
	h.tried(err)
	if err != nil {
		return nil, err
	}
	// An older daemon gives way to the new one, but not while it holds
	// conversations: those would end with it.
	if want != "" && info.AgentBuild != want {
		var st protocol.DaemonStatus
		if err := peer.Call(ctx, protocol.DaemonStatusMethod, nil, &st); err == nil && !anyRunning(st.Sessions) && st.Terminals == 0 && st.Clients <= 1 {
			shutdown(ctx, peer)
			if peer, info, _, err = h.dial(ctx); err != nil {
				return nil, err
			}
		}
	}

	h.mu.Lock()
	h.peer, h.info, h.outdated = peer, info, want != "" && info.AgentBuild != want
	sessions := h.followed()
	h.mu.Unlock()
	for _, s := range sessions {
		s.attach(peer)
	}
	go func() {
		<-peer.Done()
		h.mu.Lock()
		if h.peer == peer { // not when Restart has a new one
			h.peer = nil
		}
		sessions := h.followed()
		h.mu.Unlock()
		for _, s := range sessions {
			s.offline(errors.New("호스트와 연결이 끊겨 다시 잇는 중입니다"))
		}
		h.retry()
	}()
	return peer, nil
}

// tried notes how a try went. Pages ask all the time: a machine that is off
// is not to be called each time, but told of by the last answer.
func (h *Host) tried(err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.problem, h.notUntil = err, time.Time{}
	if err == nil {
		h.failures = 0
		return
	}
	h.failures++
	if h.far {
		h.notUntil = time.Now().Add(min(2*time.Second<<min(h.failures-1, 5), time.Minute))
	}
}

// Hurry has the next question try at once.
func (h *Host) Hurry() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.notUntil = time.Time{}
}

// Connected tells whether there is a connection now.
func (h *Host) Connected() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.peer != nil
}

func shutdown(ctx context.Context, peer *protocol.Peer) {
	_ = peer.Call(ctx, protocol.DaemonShutdown, nil, nil)
	select {
	case <-peer.Done():
	case <-time.After(10 * time.Second):
	}
	peer.Close()
}

// Outdated tells whether the daemon is of another version than the app.
func (h *Host) Outdated(ctx context.Context) (bool, error) {
	if _, err := h.connect(ctx); err != nil {
		return false, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.outdated, nil
}

// Restart ends the daemon, and with it what it runs, and starts a new one.
func (h *Host) Restart(ctx context.Context) error {
	peer, err := h.connect(ctx)
	if err != nil {
		return err
	}
	shutdown(ctx, peer)
	h.mu.Lock()
	if h.peer == peer {
		h.peer = nil
	}
	h.mu.Unlock()
	_, err = h.connect(ctx)
	return err
}

func anyRunning(list []protocol.SessionSummary) bool {
	for _, s := range list {
		if s.State == "running" {
			return true
		}
	}
	return false
}

// retry connects again for as long as somebody follows a session here.
func (h *Host) retry() {
	h.mu.Lock()
	if h.retrying {
		h.mu.Unlock()
		return
	}
	h.retrying = true
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		h.retrying = false
		h.mu.Unlock()
	}()
	for wait := 200 * time.Millisecond; ; wait = min(wait*2, 10*time.Second) {
		time.Sleep(wait)
		h.mu.Lock()
		sessions, stop := h.followed(), h.closed || h.peer != nil
		h.mu.Unlock()
		if stop || len(sessions) == 0 {
			return
		}
		_, err := h.connect(context.Background())
		if err == nil {
			return
		}
		for _, s := range sessions {
			s.offline(err)
		}
	}
}

// followed is called with h.mu held.
func (h *Host) followed() (list []*Session) {
	for _, s := range h.sessions {
		list = append(list, s)
	}
	return list
}

type pipes struct {
	io.ReadCloser
	io.WriteCloser
	cmd *exec.Cmd
}

func (p pipes) Close() error {
	err := p.WriteCloser.Close()
	_ = p.cmd.Process.Kill()
	return err
}

func (h *Host) dial(ctx context.Context) (*protocol.Peer, protocol.HostInfo, string, error) {
	var info protocol.HostInfo
	h.mu.Lock()
	afresh := h.failures > 0
	h.mu.Unlock()
	cmd, want, err := h.connector(afresh)
	if err != nil {
		return nil, info, "", err
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, info, "", err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, info, "", err
	}
	var said bytes.Buffer // read only after Wait
	cmd.Stderr = &said
	hideWindow(cmd)
	if err := cmd.Start(); err != nil {
		return nil, info, "", fmt.Errorf("데몬 연결기를 실행하지 못했습니다: %w", err)
	}
	peer := protocol.NewPeer(pipes{out, in, cmd})
	peer.On(protocol.SessionEvent, h.onEvent)
	peer.On(protocol.SessionExit, h.onExit)
	peer.On(protocol.SessionUIResolved, h.onResolved)
	peer.On(protocol.SessionWriterChanged, h.onWriter)
	ended := make(chan struct{})
	go func() {
		peer.Run()
		_ = cmd.Wait()
		close(ended)
	}()
	ctx, cancel := context.WithTimeout(ctx, helloWait)
	defer cancel()
	if err := peer.Call(ctx, protocol.HostInfoMethod, nil, &info); err != nil {
		peer.Close()
		<-ended
		if s := strings.TrimSpace(said.String()); s != "" {
			err = errors.New(s)
		}
		return nil, info, "", fmt.Errorf("호스트에 연결하지 못했습니다: %w", err)
	}
	return peer, info, want, nil
}

// Info is the connected host's.
func (h *Host) Info(ctx context.Context) (protocol.HostInfo, error) {
	if _, err := h.connect(ctx); err != nil {
		return protocol.HostInfo{}, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.info, nil
}

// Call asks the daemon something.
func (h *Host) Call(ctx context.Context, method string, params, into any) error {
	peer, err := h.connect(ctx)
	if err != nil {
		return err
	}
	return peer.Call(ctx, method, params, into)
}

// Close ends the connection. The daemon and its sessions stay.
func (h *Host) Close() {
	h.mu.Lock()
	h.closed = true
	peer := h.peer
	h.mu.Unlock()
	if peer != nil {
		peer.Close()
	}
}
