package hostd

import (
	"bufio"
	"bytes"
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

//go:embed pi-helper.mjs
var helper []byte

// helperCommand runs pi-helper.mjs, which loads the installed Pi: what it
// says is always what this very Pi does.
func helperCommand(ctx context.Context, args ...string) (*exec.Cmd, error) {
	return withPi(ctx, "pi-helper.mjs", helper, func(pi *protocol.PiLocation) ([]string, error) {
		return append([]string{pi.PackageDir}, args...), nil
	})
}

// withPi runs a program of ours with Pi's Node and what Pi is run with.
func withPi(ctx context.Context, name string, program []byte, args func(*protocol.PiLocation) ([]string, error)) (*exec.Cmd, error) {
	pi, err := locatePi("")
	if err != nil {
		return nil, err
	}
	node, err := findNode(pi)
	if err != nil {
		return nil, err
	}
	file, err := ownFile(name, program)
	if err != nil {
		return nil, err
	}
	more, err := args(pi)
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, node.path, append(append(caArgs(node.version), file), more...)...)
	cmd.Env, cmd.Dir = piEnv(pi, node, nil), userHome()
	hideWindow(cmd)
	cmd.WaitDelay = time.Second
	return cmd, nil
}

var writingFile sync.Mutex

// ownFile writes a file of ours that Node reads, unless it is there already.
func ownFile(name string, content []byte) (string, error) {
	writingFile.Lock()
	defer writingFile.Unlock()
	file := filepath.Join(Home(), name)
	if b, err := os.ReadFile(file); err == nil && bytes.Equal(b, content) {
		return file, nil
	}
	if err := os.MkdirAll(Home(), 0o700); err != nil {
		return "", err
	}
	return file, os.WriteFile(file, content, 0o600)
}

// helperLine is one of those the helper writes; ask and tell are for the page.
type helperLine struct {
	Answer json.RawMessage `json:"answer"`
	Failed string          `json:"failed"`
	Done   bool            `json:"done"`
}

// askHelper runs the helper for one answer.
func askHelper(args ...string) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	cmd, err := helperCommand(ctx, args...)
	if err != nil {
		return nil, err
	}
	return answerOf(cmd)
}

// answerOf runs a program to its end and gives what it answered.
func answerOf(cmd *exec.Cmd) (json.RawMessage, error) {
	var wrong bytes.Buffer
	cmd.Stderr = &wrong
	b, err := cmd.Output()
	answer := json.RawMessage("null")
	for line := range bytes.Lines(b) {
		var l helperLine
		if json.Unmarshal(line, &l) != nil {
			continue
		}
		if l.Failed != "" {
			return nil, errors.New(l.Failed)
		}
		if l.Answer != nil {
			answer = l.Answer
		}
		if l.Done {
			return answer, nil
		}
	}
	return nil, helperProblem(err, wrong.String())
}

func helperProblem(err error, wrong string) error {
	if lines := strings.Split(strings.TrimSpace(wrong), "\n"); lines[0] != "" {
		return errors.New("Pi를 불러오지 못했습니다: " + lines[max(0, len(lines)-1)])
	}
	if err == nil {
		err = errors.New("답 없이 끝났습니다")
	}
	return errors.New("Pi를 불러오지 못했습니다: " + err.Error())
}

// unwatched is how long a sign-in goes on with no page that asks how it is.
const unwatched = 2 * time.Minute

// login is a sign-in going on. The page reads what it says as it reads a
// terminal, from where it was.
type login struct {
	id     string
	stdin  io.WriteCloser
	cancel context.CancelFunc
	left   *time.Timer

	mu    sync.Mutex
	said  []json.RawMessage
	ended bool
	more  chan struct{}
}

func startLogin(provider, kind string) (*login, error) {
	if kind != "oauth" && kind != "api_key" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "모르는 로그인 방법입니다: %s", kind)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cmd, err := helperCommand(ctx, "login", provider, kind)
	if err != nil {
		cancel()
		return nil, err
	}
	var wrong bytes.Buffer
	cmd.Stderr = &wrong
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}
	l := &login{id: random(8), stdin: stdin, cancel: cancel, more: make(chan struct{})}
	l.left = time.AfterFunc(unwatched, l.stop)
	go func() {
		over := false
		r := bufio.NewReader(stdout)
		for {
			line, err := r.ReadBytes('\n')
			var h helperLine
			if json.Unmarshal(line, &h) == nil {
				over = over || h.Done || h.Failed != ""
				l.say(line, false)
			}
			if err != nil {
				break
			}
		}
		err := cmd.Wait()
		var last json.RawMessage
		if !over {
			last = rawJSON(map[string]string{"failed": helperProblem(err, wrong.String()).Error()})
		}
		l.say(last, true)
		l.left.Stop()
		cancel()
	}()
	return l, nil
}

func (l *login) say(line json.RawMessage, end bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if line != nil {
		l.said = append(l.said, bytes.TrimSpace(line))
	}
	l.ended = l.ended || end
	close(l.more)
	l.more = make(chan struct{})
}

func (l *login) readFrom(after int) protocol.LoginOutput {
	l.left.Reset(unwatched)
	late := time.After(readWait)
	for {
		l.mu.Lock()
		at := min(max(after, 0), len(l.said))
		o := protocol.LoginOutput{Said: append([]json.RawMessage{}, l.said[at:]...), Next: len(l.said), Ended: l.ended}
		more := l.more
		l.mu.Unlock()
		if len(o.Said) > 0 || o.Ended {
			return o
		}
		select {
		case <-more:
		case <-late:
			return o
		}
	}
}

// stop asks the helper to give up, and ends it if it doesn't.
func (l *login) stop() {
	_ = l.stdin.Close()
	time.AfterFunc(3*time.Second, l.cancel)
}

// logins holds the one sign-in there can be: they listen on fixed ports for
// the browser to come back.
type logins struct {
	mu  sync.Mutex
	now *login
}

func (ls *logins) start(p protocol.LoginStart) (any, error) {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	if ls.now != nil {
		ls.now.stop()
		ls.now.finished()
	}
	l, err := startLogin(p.Provider, p.Type)
	if err != nil {
		return nil, err
	}
	ls.now = l
	return protocol.LoginRef{ID: l.id}, nil
}

// finished waits until the helper is gone, and its port with it.
func (l *login) finished() {
	for {
		l.mu.Lock()
		ended, more := l.ended, l.more
		l.mu.Unlock()
		if ended {
			return
		}
		<-more
	}
}

func (ls *logins) get(id string) (*login, error) {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	if ls.now == nil || ls.now.id != id {
		return nil, errors.New("이 로그인은 끝났습니다. 다시 시작하세요")
	}
	return ls.now, nil
}

func (ls *logins) stop() {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	if ls.now != nil {
		ls.now.cancel()
	}
}

func (ls *logins) handle(h func(string, protocol.Handler)) {
	h(protocol.AuthProviders, func(json.RawMessage) (any, error) {
		return protocol.Later(func() (any, error) { return askHelper("providers") }), nil
	})
	h(protocol.AuthLogout, params(func(p protocol.LoginStart) (any, error) {
		return protocol.Later(func() (any, error) { return askHelper("logout", p.Provider) }), nil
	}))
	h(protocol.LoginStartMethod, params(func(p protocol.LoginStart) (any, error) {
		return protocol.Later(func() (any, error) { return ls.start(p) }), nil
	}))
	h(protocol.LoginReadMethod, params(func(p protocol.LoginRead) (any, error) {
		l, err := ls.get(p.ID)
		if err != nil {
			return nil, err
		}
		return protocol.Later(func() (any, error) { return l.readFrom(p.After), nil }), nil
	}))
	h(protocol.LoginAnswerMethod, params(func(p protocol.LoginAnswer) (any, error) {
		l, err := ls.get(p.ID)
		if err != nil {
			return nil, err
		}
		_, err = l.stdin.Write(append(rawJSON(map[string]any{"id": p.Question, "value": p.Value}), '\n'))
		return nil, err
	}))
	h(protocol.LoginCancelMethod, params(func(p protocol.LoginRef) (any, error) {
		if l, err := ls.get(p.ID); err == nil {
			l.stop()
		}
		return nil, nil
	}))
}
