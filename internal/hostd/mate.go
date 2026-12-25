package hostd

import (
	"bufio"
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// mateHome is where Mate's duties, inbox, conversation and settings are kept.
func mateHome() string { return spaceHome("mate") }

//go:embed mate-run.mjs
var mateRun []byte

// mateStarts is how long Mate may take until it answers: a phone reads its
// program for the first time slowly.
const mateStarts = 90 * time.Second

// mate keeps the program that does Mate's duties (agentkit/runner). It runs
// while something may come up with no app open, and while its pages are used;
// the daemon goes on as long.
type mate struct {
	d     *daemon
	home  string
	stays time.Duration

	away   sync.Mutex // held while the runner may not start
	mu     sync.Mutex
	run    *mateRunner
	used   time.Time // when it was last asked for something, or needed
	failed time.Time
	told   []protocol.AgentTask
}

type mateRunner struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	ready chan struct{} // closed when it answers, or ended
	done  chan struct{}

	mu   sync.Mutex
	last int
	asks map[int]chan mateLine
	why  string // it ended
}

type mateLine struct {
	ID     int             `json:"id"`
	Answer json.RawMessage `json:"answer"`
	Failed string          `json:"failed"`
	Ready  bool            `json:"ready"`
	Note   *struct {
		ID    string `json:"id"`
		Title string `json:"title"`
		Text  string `json:"text"`
	} `json:"note"`
}

func telegramToken() string { return filepath.Join(Home(), "telegram.json") }

// needed tells whether Mate has something to wait for: a duty that is not
// only run by hand, what it watches, or the phone.
func (m *mate) needed() bool {
	if _, err := os.Stat(telegramToken()); err == nil {
		return true
	}
	var config struct {
		Observe struct {
			Enabled bool
			System  struct{ Health, Habits, Apps bool }
		}
	}
	readJSON(filepath.Join(m.home, "config.json"), &config)
	if o := config.Observe; o.Enabled || o.System.Health || o.System.Habits || o.System.Apps {
		return true
	}
	files, _ := filepath.Glob(filepath.Join(m.home, "duties", "*.json"))
	for _, f := range files {
		var duty struct {
			Enabled bool
			Trigger struct{ Kind string }
		}
		if readJSON(f, &duty) && duty.Enabled && duty.Trigger.Kind != "manual" {
			return true
		}
	}
	return false
}

// busy tells whether something runs that was not waited for.
func (m *mate) busy() bool {
	var state struct{ Running []struct{ RunID string } }
	var chat struct {
		Busy *struct{ Since float64 }
	}
	readJSON(filepath.Join(m.home, "state.json"), &state)
	readJSON(filepath.Join(m.home, "chat", "state.json"), &chat)
	return len(state.Running) > 0 || chat.Busy != nil
}

func (m *mate) tend(now time.Time) {
	needed := m.needed()
	m.mu.Lock()
	if needed {
		m.used = now
	}
	run := m.run
	start := needed && run == nil && now.Sub(m.failed) > schedulerWaits
	stop := run != nil && now.Sub(m.used) > m.stays
	m.mu.Unlock()
	switch {
	case start:
		if _, err := m.start(); err != nil {
			m.d.logf("Mate를 띄우지 못했습니다: %v", err)
		}
	case stop && !m.busy():
		run.stop()
	}
}

// start gives the runner, which it starts if there is none.
func (m *mate) start() (*mateRunner, error) {
	m.away.Lock()
	defer m.away.Unlock()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.run != nil {
		return m.run, nil
	}
	run, err := m.spawn()
	if err != nil {
		m.failed = time.Now()
		return nil, err
	}
	m.run = run
	go func() {
		<-run.done
		m.mu.Lock()
		if m.run == run {
			m.run = nil
		}
		if !run.answered() {
			m.failed = time.Now()
		}
		m.mu.Unlock()
		m.d.logf("Mate 종료: %s", run.why)
		m.d.checkIdle()
	}()
	m.d.logf("Mate 시작 pid=%d", run.cmd.Process.Pid)
	go m.d.checkIdle()
	return run, nil
}

func (m *mate) spawn() (*mateRunner, error) {
	kit, err := agentKit()
	if err != nil {
		return nil, err
	}
	cmd, err := withPi(context.Background(), "mate-run.mjs", mateRun, func(pi *protocol.PiLocation) ([]string, error) {
		return []string{pi.PackageDir, kit, m.home, pi.CliPath, telegramToken()}, nil
	})
	if err != nil {
		return nil, err
	}
	cmd.Env = append(cmd.Env, "MATE_HOME="+m.home, "PI_DESKTOP_AGENT_HOME="+agentHome())
	r := &mateRunner{cmd: cmd, ready: make(chan struct{}), done: make(chan struct{}), asks: map[int]chan mateLine{}}
	if r.stdin, err = cmd.StdinPipe(); err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	wrong := &tail{}
	cmd.Stderr = wrong
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	go func() {
		why := m.read(r, stdout)
		err := cmd.Wait()
		if why == "" && err != nil {
			why = cmp.Or(wrong.last(), err.Error())
		}
		r.end(why)
	}()
	return r, nil
}

// read takes the runner's lines until it ends, and gives why it could not start.
func (m *mate) read(r *mateRunner, from io.Reader) (why string) {
	lines := bufio.NewReader(from)
	for {
		b, err := lines.ReadBytes('\n')
		if err != nil {
			return why
		}
		var l mateLine
		if json.Unmarshal(b, &l) != nil {
			continue
		}
		switch {
		case l.Ready:
			close(r.ready)
		case l.Note != nil:
			m.mu.Lock()
			m.told = append(m.told, protocol.AgentTask{ID: l.Note.ID, Title: l.Note.Title, Status: "mate", Text: cmp.Or(l.Note.Text, "Mate")})
			m.told = m.told[max(0, len(m.told)-50):]
			m.mu.Unlock()
		case l.ID == 0:
			why = l.Failed
		default:
			r.mu.Lock()
			answer := r.asks[l.ID]
			delete(r.asks, l.ID)
			r.mu.Unlock()
			if answer != nil {
				answer <- l
			}
		}
	}
}

func (r *mateRunner) answered() bool {
	select {
	case <-r.ready:
		return true
	default:
		return false
	}
}

func (r *mateRunner) end(why string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.why = cmp.Or(why, "끝났습니다")
	for _, answer := range r.asks {
		answer <- mateLine{Failed: "Mate가 멈췄습니다: " + r.why}
	}
	r.asks = nil
	close(r.done)
}

// stop closes its stdin, which ends it and the Pis it runs.
func (r *mateRunner) stop() {
	_ = r.stdin.Close()
	select {
	case <-r.done:
	case <-time.After(stopGrace):
		_ = r.cmd.Process.Kill()
		<-r.done
	}
}

func (r *mateRunner) call(p protocol.AgentCall) (any, error) {
	select {
	case <-r.ready:
	case <-r.done:
		return nil, errors.New("Mate를 띄우지 못했습니다: " + r.why)
	case <-time.After(mateStarts):
		return nil, errors.New("Mate가 아직 준비되지 않았습니다. 잠시 뒤 다시 해 보세요")
	}
	answer := make(chan mateLine, 1)
	r.mu.Lock()
	if r.asks == nil {
		r.mu.Unlock()
		return nil, errors.New("Mate가 멈췄습니다: " + r.why)
	}
	r.last++
	args := p.Args
	if len(args) == 0 {
		args = json.RawMessage("[]")
	}
	b, err := json.Marshal(map[string]any{"id": r.last, "name": p.Name, "args": args})
	if err == nil {
		r.asks[r.last] = answer
		_, err = r.stdin.Write(append(b, '\n'))
	}
	r.mu.Unlock()
	if err != nil {
		return nil, err
	}
	l := <-answer
	if l.Failed != "" {
		return nil, errors.New(l.Failed)
	}
	return l.Answer, nil
}

// call has the runner do one of the functions that Mate's pages use.
func (m *mate) call(p protocol.AgentCall) (any, error) {
	run, err := m.start()
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	m.used = time.Now()
	m.mu.Unlock()
	return run.call(p)
}

func (m *mate) running() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.run != nil
}

func (m *mate) stop() {
	m.mu.Lock()
	run := m.run
	m.mu.Unlock()
	if run == nil {
		return
	}
	run.stop()
	m.mu.Lock()
	if m.run == run {
		m.run = nil
	}
	m.mu.Unlock()
}

func (m *mate) notes() []protocol.AgentTask {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]protocol.AgentTask{}, m.told...)
}

// tail keeps the end of what a program says on stderr.
type tail struct {
	mu sync.Mutex
	b  []byte
}

func (t *tail) Write(b []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, b...)
	t.b = t.b[max(0, len(t.b)-4096):]
	return len(b), nil
}

func (t *tail) last() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	lines := strings.Split(strings.TrimSpace(string(t.b)), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}
