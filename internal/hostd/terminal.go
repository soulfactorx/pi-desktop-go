package hostd

import (
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	pty "github.com/aymanbagabas/go-pty"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	terminalKeep = 512 << 10        // how much of what was printed can be shown again
	terminalRead = 64 << 10         // the most one read gives
	readWait     = 20 * time.Second // how long a read waits for something to come
)

// terminal is a shell, or Pi's own screen, in a pseudo-terminal. As with the
// sessions, it goes on while no page is there: each page reads what was
// printed from where it was.
type terminal struct {
	info protocol.Terminal
	pty  pty.Pty
	cmd  *pty.Cmd

	mu     sync.Mutex
	out    []byte
	start  int64         // where in all that was printed out begins
	more   chan struct{} // closed, and made anew, when out or the end comes
	ended  bool
	code   int
	closed sync.Once
}

func startTerminal(p protocol.TerminalOpen, ended func()) (*terminal, error) {
	p.Cwd = expandHome(p.Cwd)
	if st, err := os.Stat(p.Cwd); err != nil || !st.IsDir() {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "작업 폴더를 찾을 수 없습니다: %s", p.Cwd)
	}
	var name string
	var args, env []string
	var script string
	switch p.Kind {
	case "shell":
		name, args = shell()
		env = os.Environ()
	case "install": // of Pi, and of Node where that is missing
		_, err := findNode(nil)
		command := installCommand(err == nil)
		if len(p.Args) > 0 {
			if command, err = changePi(p.Args); err != nil {
				return nil, err
			}
		}
		name, args = shell()
		args = append(args, "-c", command)
		env = os.Environ()
	case "pi", "update", "package": // Pi's own screen, for what only it has; or Pi updating itself or its packages
		pi, err := locatePi("")
		if err != nil {
			return nil, err
		}
		node, err := findNode(pi)
		if err != nil {
			return nil, err
		}
		name, args = node.path, append(caArgs(node.version), pi.CliPath)
		switch {
		case p.Kind == "pi" && len(p.Args) > 0: // with a conversation of the app's to go on with
			if len(p.Args) != 1 || !filepath.IsAbs(p.Args[0]) || !isFile(p.Args[0]) {
				return nil, protocol.Errorf(protocol.CodeInvalidParams, "대화 파일을 찾을 수 없습니다")
			}
			args = append(args, "--session", p.Args[0])
		case p.Kind == "pi":
			args = append(args, "--no-session")
		case p.Kind == "update":
			args = append(args, "update", "--self")
		case len(p.Args) > 0 && slices.Contains([]string{"install", "remove", "update"}, p.Args[0]):
			args = append(args, p.Args...)
		default:
			return nil, protocol.Errorf(protocol.CodeInvalidParams, "모르는 명령입니다: %v", p.Args)
		}
		env = piEnv(pi, node, nil)
	case "script": // of the user's own, with Pi's SDK
		pi, err := locatePi("")
		if err != nil {
			return nil, err
		}
		node, err := findNode(pi)
		if err != nil {
			return nil, err
		}
		if script, err = writeScript(pi, p.Args); err != nil {
			return nil, err
		}
		name, args = node.path, append(caArgs(node.version), script)
		env = piEnv(pi, node, nil)
	default:
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "모르는 터미널입니다: %s", p.Kind)
	}
	t, err := pty.New()
	if err != nil {
		return nil, errors.New("터미널을 만들지 못했습니다: " + err.Error())
	}
	_ = t.Resize(size(p.Cols, 80), size(p.Rows, 24))
	cmd := t.Command(name, args...)
	cmd.Dir = p.Cwd
	cmd.Env = append(withLocale(env, runtime.GOOS), "TERM=xterm-256color", "COLORTERM=truecolor")
	if err := cmd.Start(); err != nil {
		t.Close()
		return nil, errors.New("터미널을 시작하지 못했습니다: " + err.Error())
	}
	v := &terminal{info: protocol.Terminal{ID: random(8), Cwd: p.Cwd, Kind: p.Kind, StartedAt: time.Now().UnixMilli()},
		pty: t, cmd: cmd, more: make(chan struct{})}
	go func() {
		v.read()
		if script != "" {
			_ = os.Remove(script)
		}
		ended()
	}()
	return v, nil
}

// writeScript puts a script of the user's in a file, with Pi's SDK as pi.
func writeScript(pi *protocol.PiLocation, args []string) (string, error) {
	if len(args) != 1 || strings.TrimSpace(args[0]) == "" {
		return "", protocol.Errorf(protocol.CodeInvalidParams, "실행할 코드를 적으세요")
	}
	sdk := filepath.Join(pi.PackageDir, "dist", "bundle", "index.js")
	if !isFile(sdk) {
		sdk = filepath.Join(pi.PackageDir, "dist", "index.js")
	}
	path := filepath.ToSlash(sdk)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	at := url.URL{Scheme: "file", Path: path}
	dir := filepath.Join(runDir(), "scripts")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	// On one line, so that the lines an error names are the user's own.
	code := "const pi = await import(" + string(rawJSON(at.String())) + "); " + args[0] + "\n"
	file := filepath.Join(dir, random(8)+".mjs")
	return file, os.WriteFile(file, []byte(code), 0o600)
}

// withLocale names UTF-8 where no locale is set, as for an app started from
// macOS's Finder: a shell would take Hangul for keys pressed with Meta, and
// drop it when it is typed slowly.
func withLocale(env []string, goos string) []string {
	if goos == "windows" || slices.ContainsFunc(env, func(v string) bool {
		name, value, _ := strings.Cut(v, "=")
		return value != "" && (name == "LANG" || name == "LC_ALL" || name == "LC_CTYPE")
	}) {
		return env
	}
	if goos == "darwin" {
		return append(env, "LC_CTYPE=UTF-8") // as its own Terminal does
	}
	return append(env, "LC_CTYPE=C.UTF-8")
}

func size(n, other int) int {
	if n < 2 || n > 1000 {
		return other
	}
	return n
}

// shell is the user's own. A login shell on macOS, where programs started
// from the Finder have a bare environment.
func shell() (string, []string) {
	if runtime.GOOS == "windows" {
		for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
			if p := filepath.Join(dir, "pwsh.exe"); isFile(p) {
				return p, []string{"-NoLogo"}
			}
		}
		if p := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"); isFile(p) {
			return p, []string{"-NoLogo"}
		}
		return os.Getenv("ComSpec"), nil
	}
	var args []string
	if runtime.GOOS == "darwin" {
		args = []string{"-l"}
	}
	// In Termux there is no /bin; its PREFIX has one.
	for _, p := range []string{os.Getenv("SHELL"), os.Getenv("PREFIX") + "/bin/bash", "/bin/bash", "/bin/sh", os.Getenv("PREFIX") + "/bin/sh"} {
		if filepath.IsAbs(p) && isFile(p) {
			return p, args
		}
	}
	return "/bin/sh", args
}

func (t *terminal) read() {
	drained := make(chan struct{})
	go func() {
		defer close(drained)
		buf := make([]byte, 32<<10)
		for {
			n, err := t.pty.Read(buf)
			if n > 0 {
				t.mu.Lock()
				t.out = append(t.out, buf[:n]...)
				if over := len(t.out) - terminalKeep; over > 0 {
					t.out = append([]byte(nil), t.out[over:]...)
					t.start += int64(over)
				}
				t.tell()
				t.mu.Unlock()
			}
			if err != nil {
				return
			}
		}
	}()
	_ = t.cmd.Wait()
	// We hold the terminal's other end too, so no end of file comes: give
	// what was printed last a moment, then close.
	select {
	case <-drained:
	case <-time.After(200 * time.Millisecond):
	}
	t.hangUp()
	<-drained
	t.mu.Lock()
	defer t.mu.Unlock()
	t.ended = true
	if st := t.cmd.ProcessState; st != nil {
		t.code = st.ExitCode()
	}
	t.tell()
}

// tell is called with t.mu held.
func (t *terminal) tell() {
	close(t.more)
	t.more = make(chan struct{})
}

func (t *terminal) hangUp() { t.closed.Do(func() { t.pty.Close() }) }

// readFrom gives what was printed after a place, and waits for a while when
// that is nothing yet.
func (t *terminal) readFrom(after int64) protocol.TerminalOutput {
	late := time.After(readWait)
	for {
		t.mu.Lock()
		at := min(max(after, t.start), t.start+int64(len(t.out)))
		data := t.out[at-t.start:]
		o := protocol.TerminalOutput{Data: slices.Clone(data[:min(len(data), terminalRead)]), Cut: at != after}
		o.Next = at + int64(len(o.Data))
		if o.Ended = t.ended && len(o.Data) == len(data); o.Ended {
			o.ExitCode = t.code
		}
		more := t.more
		t.mu.Unlock()
		if len(o.Data) > 0 || o.Ended || o.Cut {
			return o
		}
		select {
		case <-more:
		case <-late:
			return o
		}
	}
}

// stop hangs up, as closing a terminal's window does, and ends the shell if
// it doesn't mind that.
func (t *terminal) stop() {
	done := func() bool { t.mu.Lock(); defer t.mu.Unlock(); return t.ended }
	if done() {
		return
	}
	hangUp(t.cmd.Process)
	for range 20 {
		if done() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	_ = t.cmd.Process.Kill()
}

// terminals are the daemon's.
type terminals struct {
	mu    sync.Mutex
	list  []*terminal
	ended func() // told when one of them ends
}

func (ts *terminals) open(p protocol.TerminalOpen) (any, error) {
	t, err := startTerminal(p, ts.ended)
	if err != nil {
		return nil, err
	}
	ts.mu.Lock()
	ts.list = append(ts.list, t)
	ts.mu.Unlock()
	return t.info, nil
}

func (ts *terminals) get(id string) (*terminal, error) {
	ts.mu.Lock()
	defer ts.mu.Unlock()
	for _, t := range ts.list {
		if t.info.ID == id {
			return t, nil
		}
	}
	return nil, protocol.Errorf(protocol.CodeSessionNotFound, "터미널이 닫혔습니다")
}

func (ts *terminals) close(id string) {
	t, err := ts.get(id)
	if err != nil {
		return
	}
	ts.mu.Lock()
	ts.list = slices.DeleteFunc(ts.list, func(o *terminal) bool { return o == t })
	ts.mu.Unlock()
	t.stop()
}

func (ts *terminals) all() []protocol.Terminal {
	ts.mu.Lock()
	defer ts.mu.Unlock()
	list := []protocol.Terminal{}
	for _, t := range ts.list {
		t.mu.Lock()
		info := t.info
		info.Ended = t.ended
		t.mu.Unlock()
		list = append(list, info)
	}
	return list
}

// count is how many still run.
func (ts *terminals) count() (n int) {
	for _, t := range ts.all() {
		if !t.Ended {
			n++
		}
	}
	return n
}

func (ts *terminals) stop() {
	ts.mu.Lock()
	list := slices.Clone(ts.list)
	ts.mu.Unlock()
	var wg sync.WaitGroup
	for _, t := range list {
		wg.Go(t.stop)
	}
	wg.Wait()
}

func (ts *terminals) handle(h func(string, protocol.Handler)) {
	h(protocol.TerminalOpenMethod, params(func(p protocol.TerminalOpen) (any, error) {
		return protocol.Later(func() (any, error) { return ts.open(p) }), nil
	}))
	h(protocol.TerminalList, params(func(struct{}) (any, error) { return ts.all(), nil }))
	h(protocol.TerminalReadMethod, params(func(p protocol.TerminalRead) (any, error) {
		t, err := ts.get(p.ID)
		if err != nil {
			return nil, err
		}
		return protocol.Later(func() (any, error) { return t.readFrom(p.After), nil }), nil
	}))
	h(protocol.TerminalWriteMethod, params(func(p protocol.TerminalWrite) (any, error) {
		t, err := ts.get(p.ID)
		if err != nil {
			return nil, err
		}
		return protocol.Later(func() (any, error) {
			_, err := t.pty.Write([]byte(strings.ToValidUTF8(p.Data, "")))
			return nil, err
		}), nil
	}))
	h(protocol.TerminalResizeMethod, params(func(p protocol.TerminalResize) (any, error) {
		t, err := ts.get(p.ID)
		if err != nil {
			return nil, err
		}
		return nil, t.pty.Resize(size(p.Cols, 80), size(p.Rows, 24))
	}))
	h(protocol.TerminalClose, params(func(p protocol.TerminalRead) (any, error) {
		return protocol.Later(func() (any, error) { ts.close(p.ID); return nil, nil }), nil
	}))
}
