package hostd

import (
	"cmp"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	tendEvery = 20 * time.Second
	// How long the scheduler stays when nothing is planned any more: what it
	// began last may still be going on.
	schedulerStays = 30 * time.Minute
	// How long to wait after it did not start (no Pi, say).
	schedulerWaits = 5 * time.Minute
)

// scheduler keeps the one Pi that does the agent's work at set times, and
// answers other agents (agentkit/kit/extensions/schedule and peers). It is no
// conversation: the apps don't see it. While it runs the daemon goes on, so
// planned work is done with no app open.
type scheduler struct {
	wake chan struct{}

	mu     sync.Mutex
	pi     *session
	needed time.Time // the last time that it was
	failed time.Time
	known  map[string]string // each task's file: what it was like when read
	began  bool
	told   []protocol.AgentTask
}

func agentData() string { return filepath.Join(agentHome(), "data") }

func readJSON(path string, into any) bool {
	b, err := os.ReadFile(path)
	return err == nil && json.Unmarshal(b, into) == nil
}

// needsScheduler tells whether something is planned, or other agents may ask.
func needsScheduler() bool {
	var peers struct{ Enabled bool }
	if readJSON(filepath.Join(agentData(), "peers", "settings.json"), &peers) && peers.Enabled {
		return true
	}
	var planned struct {
		Schedules []struct {
			Enabled bool
			NextRun string
		}
	}
	readJSON(filepath.Join(agentData(), "schedules.json"), &planned)
	for _, s := range planned.Schedules {
		if s.Enabled && s.NextRun != "" {
			return true
		}
	}
	return false
}

// tend starts and stops the scheduler as it is needed, until done is closed.
func (d *daemon) tend(done <-chan struct{}) {
	every := tendEvery
	if ms, err := strconv.Atoi(os.Getenv("PI_DESKTOP_TEND_MS")); err == nil && ms > 0 {
		every = time.Duration(ms) * time.Millisecond
	}
	for {
		d.tendOnce(time.Now())
		d.mate.tend(time.Now())
		select {
		case <-done:
			return
		case <-d.scheduler.wake:
		case <-time.After(every):
		}
	}
}

func (d *daemon) tendOnce(now time.Time) {
	s := &d.scheduler
	s.readTasks()
	need := needsScheduler()
	s.mu.Lock()
	if need {
		s.needed = now
	}
	pi := s.pi
	start := need && pi == nil && now.Sub(s.failed) > schedulerWaits
	stop := pi != nil && now.Sub(s.needed) > schedulerStays
	s.mu.Unlock()
	switch {
	case start:
		if err := d.startScheduler(); err != nil {
			d.logf("예약 실행기를 띄우지 못했습니다: %v", err)
			s.mu.Lock()
			s.failed = now
			s.mu.Unlock()
		}
	case stop:
		pi.pi.stop()
	}
}

func (d *daemon) startScheduler() error {
	cwd := filepath.Join(agentHome(), "scheduler")
	if err := os.MkdirAll(cwd, 0o700); err != nil {
		return err
	}
	pi, err := locatePi("")
	if err != nil {
		return err
	}
	node, err := findNode(pi)
	if err != nil {
		return err
	}
	p, err := inSpace(protocol.OpenParams{Cwd: cwd, Space: agentSpace, Trust: "no", PiArgs: []string{"--no-session"},
		Env: map[string]string{"PI_DESKTOP_AGENT_SCHEDULER": "1"}})
	if err != nil {
		return err
	}
	s := newSession(p, nil)
	if err := s.start(p, pi, node); err != nil {
		return err
	}
	d.scheduler.mu.Lock()
	d.scheduler.pi = s
	d.scheduler.mu.Unlock()
	d.checkIdle()
	d.logf("예약 실행기 시작 %s", s.id)
	go func() {
		<-s.pi.done
		d.scheduler.mu.Lock()
		d.scheduler.pi = nil
		d.scheduler.mu.Unlock()
		d.logf("예약 실행기 종료 %s", s.id)
		d.checkIdle()
	}()
	return nil
}

func (s *scheduler) running() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pi != nil
}

func (s *scheduler) stop() {
	s.mu.Lock()
	pi := s.pi
	s.mu.Unlock()
	if pi != nil {
		pi.pi.stop()
	}
}

// look has tend look now instead of in a while.
func (s *scheduler) look() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// readTasks finds the work that ended, or asks to be allowed, since the
// daemon began. What a conversation gave away is told of there.
func (s *scheduler) readTasks() {
	dir := filepath.Join(agentData(), "tasks")
	files, _ := os.ReadDir(dir)
	s.mu.Lock()
	defer s.mu.Unlock()
	known := map[string]string{}
	for _, f := range files {
		info, err := f.Info()
		if err != nil || !strings.HasSuffix(f.Name(), ".json") {
			continue
		}
		mark := info.ModTime().String()
		known[f.Name()] = mark
		if !s.began || s.known[f.Name()] == mark {
			continue
		}
		var t struct{ ID, Title, Origin, Status string }
		if !readJSON(filepath.Join(dir, f.Name()), &t) {
			delete(known, f.Name()) // read it again next time
			continue
		}
		asks := t.Origin == "peer-in" && t.Status == "waiting"
		ended := t.Status == "done" || t.Status == "failed"
		if !asks && (!ended || t.Origin == "delegate") {
			continue
		}
		s.told = slices.DeleteFunc(s.told, func(o protocol.AgentTask) bool { return o.ID == t.ID })
		s.told = append(s.told, protocol.AgentTask{ID: t.ID, Title: cmp.Or(t.Title, "Agent"), Status: t.Status})
	}
	s.known, s.began = known, true
	s.told = s.told[max(0, len(s.told)-50):]
}

func (s *scheduler) tasks() []protocol.AgentTask {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]protocol.AgentTask{}, s.told...)
}
