package hostd

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

type command = map[string]json.RawMessage

func text(raw json.RawMessage) string {
	var s string
	_ = json.Unmarshal(raw, &s)
	return s
}

func rawJSON(v any) json.RawMessage {
	b, err := protocol.Encode(v)
	if err != nil {
		return json.RawMessage("null")
	}
	return b[:len(b)-1]
}

type response struct {
	Type    string          `json:"type"`
	ID      string          `json:"id"`
	Success bool            `json:"success"`
	Data    json.RawMessage `json:"data"`
	Error   json.RawMessage `json:"error"`
	raw     json.RawMessage
	// Where in the journal it came, see session.answered.
	seq  int64
	busy bool
}

func (r *response) problem() string {
	if s := text(r.Error); s != "" {
		return s
	}
	return string(r.Error)
}

type piExit struct {
	code   *int
	signal *string
	stderr string
}

const (
	stderrKeep  = 64 << 10
	stopGrace   = 5 * time.Second
	defaultWait = 60 * time.Second
)

var errPiGone = errors.New("Pi 프로세스가 실행 중이 아닙니다")

// piProcess is one `pi --mode rpc`. Answers to the commands sent here (their
// ids are d-1, d-2 …) go to who asked; every other line goes to onRecord as
// Pi wrote it, known or not.
type piProcess struct {
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	onRecord func(json.RawMessage)
	onAnswer func(*response) // in one order with onRecord
	done     chan struct{}   // closed when Pi ended and all it wrote was read
	exit     piExit          // set before done is closed

	mu      sync.Mutex
	unsent  [][]byte      // for stdin, written by feed: a Pi that doesn't read holds nobody up
	wake    chan struct{} // unsent or closing changed
	closing bool
	nextID  int
	pending map[string]chan *response
	stderr  []byte
}

func startPi(node string, args []string, cwd string, env []string, onRecord func(json.RawMessage), onAnswer func(*response)) (*piProcess, error) {
	cmd := exec.Command(node, args...)
	cmd.Dir, cmd.Env = cwd, env
	hideWindow(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	// Our own pipe, not StdoutPipe: Wait would close that one, and with it
	// lose what Pi wrote last.
	stdout, theirs, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer theirs.Close()
	cmd.Stdout = theirs
	p := &piProcess{cmd: cmd, stdin: stdin, onRecord: onRecord, onAnswer: onAnswer, done: make(chan struct{}), pending: map[string]chan *response{}, wake: make(chan struct{}, 1)}
	cmd.Stderr = (*stderrTail)(p)
	// A command Pi started may outlive it and hold these pipes: don't wait
	// for that one.
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		stdout.Close()
		return nil, fmt.Errorf("Pi를 실행하지 못했습니다: %w", err)
	}
	go p.feed()
	go p.read(stdout)
	return p, nil
}

type stderrTail piProcess

func (t *stderrTail) Write(b []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.stderr = append(t.stderr, b...)
	if n := len(t.stderr) - stderrKeep; n > 0 {
		t.stderr = append([]byte(nil), t.stderr[n:]...)
	}
	return len(b), nil
}

func (p *piProcess) errText() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return strings.ToValidUTF8(string(p.stderr), "")
}

func (p *piProcess) read(stdout *os.File) {
	read := make(chan struct{})
	go func() {
		defer close(read)
		r := bufio.NewReaderSize(stdout, 64<<10)
		for {
			line, err := protocol.ReadLine(r)
			if err != nil {
				return
			}
			p.take(line)
		}
	}()
	_ = p.cmd.Wait()
	// Read what is left, but don't wait for a child of Pi's that holds the
	// pipe open.
	select {
	case <-read:
	case <-time.After(2 * time.Second):
	}
	stdout.Close()
	<-read
	if st := p.cmd.ProcessState; st != nil {
		p.exit.code, p.exit.signal = exitOf(st)
	}
	p.exit.stderr = p.errText()
	p.mu.Lock()
	close(p.done)
	p.pending = nil
	p.mu.Unlock()
}

func (p *piProcess) take(line []byte) {
	if !json.Valid(line) {
		return // something else than Pi's own output
	}
	var r response
	if json.Unmarshal(line, &r) == nil && r.Type == "response" && strings.HasPrefix(r.ID, "d-") {
		p.mu.Lock()
		ch := p.pending[r.ID]
		delete(p.pending, r.ID)
		p.mu.Unlock()
		if ch != nil {
			r.raw = line
			if p.onAnswer != nil {
				p.onAnswer(&r)
			}
			ch <- &r
			return
		}
	}
	p.onRecord(line)
}

// ask writes a command now and returns how to wait for its answer. before,
// when set, is told the command's id just before it is written. wait 0 is
// without end.
func (p *piProcess) ask(cmd command, wait time.Duration, before func(id string)) (func() (*response, error), error) {
	ch := make(chan *response, 1)
	p.mu.Lock()
	if p.pending == nil {
		p.mu.Unlock()
		return nil, errPiGone
	}
	p.nextID++
	id := fmt.Sprintf("d-%d", p.nextID)
	p.pending[id] = ch
	p.mu.Unlock()
	if before != nil {
		before(id)
	}
	out := command{}
	for k, v := range cmd {
		out[k] = v
	}
	out["id"] = rawJSON(id)
	if err := p.write(out); err != nil {
		return nil, err
	}
	return func() (*response, error) {
		var late <-chan time.Time
		if wait > 0 {
			t := time.NewTimer(wait)
			defer t.Stop()
			late = t.C
		}
		select {
		case r := <-ch:
			return r, nil
		case <-p.done:
			select {
			case r := <-ch:
				return r, nil
			default:
				return nil, errors.New("Pi 프로세스가 종료되었습니다")
			}
		case <-late:
			p.mu.Lock()
			delete(p.pending, id)
			p.mu.Unlock()
			return nil, fmt.Errorf("Pi 응답 시간 초과: %s", text(cmd["type"]))
		}
	}, nil
}

func (p *piProcess) write(v any) error {
	b, err := protocol.Encode(v)
	if err != nil {
		return err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.pending == nil || p.closing {
		return errPiGone
	}
	p.unsent = append(p.unsent, b)
	p.poke()
	return nil
}

func (p *piProcess) poke() {
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

// feed writes to Pi's input, and closes it once stop was called.
func (p *piProcess) feed() {
	defer p.stdin.Close()
	for {
		p.mu.Lock()
		batch, closing := p.unsent, p.closing
		p.unsent = nil
		p.mu.Unlock()
		for _, b := range batch {
			if _, err := p.stdin.Write(b); err != nil {
				return // Pi has ended, or is about to
			}
		}
		if len(batch) > 0 {
			continue
		}
		if closing {
			return
		}
		select {
		case <-p.wake:
		case <-p.done:
			return
		}
	}
}

// stop asks Pi to end by closing its input, as its documentation says, and
// ends it when it doesn't in time.
func (p *piProcess) stop() {
	p.mu.Lock()
	p.closing = true
	p.poke()
	p.mu.Unlock()
	select {
	case <-p.done:
		return
	case <-time.After(stopGrace):
	}
	_ = p.cmd.Process.Kill()
	<-p.done
}
