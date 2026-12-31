package hostd

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Version of the daemon.
const Version = "0.1.0"

// idleShutdown is how long the daemon stays with no app connected and no Pi
// running.
const idleShutdown = 30 * time.Minute

var errRunning = errors.New("데몬이 이미 실행 중입니다")

type client struct {
	peer *protocol.Peer
}

type daemon struct {
	token   string
	build   string
	started time.Time
	idle    time.Duration
	log     *os.File
	stop    chan string // why
	stopped sync.Once

	history   history
	search    search
	terminals terminals
	logins    logins
	latest    latest
	scheduler scheduler
	watches   watches
	mate      mate

	// Locked before a session's own lock, never after it.
	mu       sync.Mutex
	clients  map[*client]bool
	sessions map[string]*session
	order    []string // session ids, oldest first
	timer    *time.Timer
}

// RunDaemon serves until told to stop, or until it was idle for long. That
// another daemon already serves this home is no error.
func RunDaemon() error {
	if err := os.MkdirAll(runDir(), 0o700); err != nil {
		return err
	}
	l, err := listen()
	if errors.Is(err, errRunning) {
		return nil
	}
	if err != nil {
		return err
	}
	defer l.Close()
	d := &daemon{token: random(32), build: Build(), started: time.Now(), idle: idleShutdown, stop: make(chan string, 1),
		clients: map[*client]bool{}, sessions: map[string]*session{}}
	d.scheduler.wake = make(chan struct{}, 1)
	d.mate.d, d.mate.home, d.mate.stays = d, mateHome(), schedulerStays
	d.terminals.ended = d.checkIdle
	if ms, err := strconv.Atoi(os.Getenv("PI_DESKTOP_IDLE_SHUTDOWN_MS")); err == nil && ms > 0 {
		d.idle = time.Duration(ms) * time.Millisecond
	}
	// Whoever connects before the token is there waits for it (readAuth's
	// caller reads it only after our greeting, sent below).
	if err := writeToken(d.token); err != nil {
		return err
	}
	logPath := filepath.Join(runDir(), "agentd.log")
	flags := os.O_CREATE | os.O_WRONLY | os.O_APPEND
	if st, err := os.Stat(logPath); err == nil && st.Size() > 1<<20 {
		flags |= os.O_TRUNC
	}
	if d.log, err = os.OpenFile(logPath, flags, 0o600); err != nil {
		return err
	}
	defer d.log.Close()
	d.logf("데몬 시작 pid=%d build=%s", os.Getpid(), d.build)
	d.checkIdle()
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				d.quit("소켓이 닫혔습니다: " + err.Error())
				return
			}
			go d.serve(c)
		}
	}()

	done, tended := make(chan struct{}), make(chan struct{})
	go func() {
		d.tend(done)
		close(tended)
	}()

	why := <-d.stop
	close(done)
	<-tended
	d.logf("데몬 종료: %s", why)
	l.Close()
	d.mu.Lock()
	var sessions []*session
	for _, s := range d.sessions {
		sessions = append(sessions, s)
	}
	var clients []*client
	for c := range d.clients {
		clients = append(clients, c)
	}
	d.mu.Unlock()
	var wg sync.WaitGroup
	wg.Go(d.terminals.stop)
	wg.Go(d.logins.stop)
	wg.Go(d.scheduler.stop)
	wg.Go(d.mate.stop)
	for _, s := range sessions {
		wg.Go(s.pi.stop)
	}
	wg.Wait()
	for _, c := range clients {
		wg.Go(func() { c.peer.CloseAfter(time.Second) })
	}
	wg.Wait()
	return nil
}

// Build is the first 12 digits of the running file's SHA-256.
func Build() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	f, err := os.Open(exe)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))[:12]
}

func (d *daemon) quit(why string) { d.stopped.Do(func() { d.stop <- why }) }

func (d *daemon) logf(format string, args ...any) {
	fmt.Fprintf(d.log, "%s %s\n", time.Now().Format("2006-01-02 15:04:05.000"), fmt.Sprintf(format, args...))
}

// logTail is the end of the log, in whole lines, for a report of a problem.
func logTail() (string, error) {
	b, err := os.ReadFile(filepath.Join(runDir(), "agentd.log"))
	if from := len(b) - 6<<10; from > 0 {
		_, b, _ = bytes.Cut(b[from:], []byte("\n"))
	}
	return string(b), err
}

func (d *daemon) serve(conn net.Conn) {
	if err := serverHandshake(conn, d.token); err != nil {
		d.logf("연결 거절: %v", err)
		conn.Close()
		return
	}
	c := &client{peer: protocol.NewPeer(conn)}
	d.handle(c)
	d.mu.Lock()
	d.clients[c] = true
	d.mu.Unlock()
	d.checkIdle()

	c.peer.Run()

	d.mu.Lock()
	delete(d.clients, c)
	for _, s := range d.sessions {
		s.leave(c)
	}
	d.mu.Unlock()
	d.checkIdle()
}

// checkIdle starts or stops the clock for ending by itself.
func (d *daemon) checkIdle() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.timer != nil {
		d.timer.Stop()
		d.timer = nil
	}
	if d.isIdle() {
		d.timer = time.AfterFunc(d.idle, func() {
			d.mu.Lock()
			idle := d.isIdle()
			d.mu.Unlock()
			if idle {
				d.quit("유휴 시간 초과")
			}
		})
	}
}

func (d *daemon) isIdle() bool {
	if len(d.clients) > 0 || d.terminals.count() > 0 || d.scheduler.running() || d.mate.running() {
		return false
	}
	for _, s := range d.sessions {
		if s.summary().State == "running" {
			return false
		}
	}
	return true
}

// params reads a request's params into T.
func params[T any](f func(T) (any, error)) protocol.Handler {
	return func(raw json.RawMessage) (any, error) {
		var p T
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, protocol.Errorf(protocol.CodeInvalidParams, "잘못된 요청입니다: %v", err)
			}
		}
		return f(p)
	}
}

func (d *daemon) handle(c *client) {
	h := c.peer.Handle
	h(protocol.HostInfoMethod, func(json.RawMessage) (any, error) {
		return protocol.HostInfo{ProtocolVersion: protocol.Version, AgentVersion: Version, AgentBuild: d.build,
			Platform: platform(), Arch: arch(), PID: os.Getpid(), HomeDir: userHome()}, nil
	})
	h(protocol.HostLog, func(json.RawMessage) (any, error) { return logTail() })
	h(protocol.PiLocateMethod, params(func(p struct {
		PiCliPath string `json:"piCliPath"`
	}) (any, error) {
		return protocol.Later(func() (any, error) { return located(p.PiCliPath) }), nil
	}))
	h(protocol.PiStatusMethod, func(json.RawMessage) (any, error) {
		return protocol.Later(func() (any, error) { return piStatus(), nil }), nil
	})
	h(protocol.AgentCallMethod, params(func(p protocol.AgentCall) (any, error) {
		return protocol.Later(func() (any, error) {
			answer, err := callAgent(p)
			d.scheduler.look() // it may be about what is planned
			return answer, err
		}), nil
	}))
	h(protocol.AgentImportMethod, params(func(p protocol.AgentImport) (any, error) {
		return protocol.Later(func() (any, error) { return importAgent(p.Look) }), nil
	}))
	h(protocol.MateImportMethod, params(func(p protocol.AgentImport) (any, error) {
		return protocol.Later(func() (any, error) { return d.mate.copyOld(p.Look) }), nil
	}))
	h(protocol.MovePlanMethod, params(func(p protocol.MovePack) (any, error) {
		return protocol.Later(func() (any, error) { return runMove("plan", map[string]any{"path": p.Path}) }), nil
	}))
	h(protocol.MovePackMethod, params(func(p protocol.MovePack) (any, error) {
		return protocol.Later(func() (any, error) { return movePack(p) }), nil
	}))
	h(protocol.MoveBeginMethod, func(json.RawMessage) (any, error) { return newMove() })
	h(protocol.MoveReadMethod, params(moveRead))
	h(protocol.MoveWriteMethod, params(moveWrite))
	h(protocol.MoveDropMethod, params(func(p protocol.MovePiece) (any, error) {
		file, err := moveFile(p.ID)
		if err == nil {
			_ = os.Remove(file)
		}
		return nil, err
	}))
	h(protocol.MoveLookMethod, params(func(p protocol.MoveUnpack) (any, error) {
		return protocol.Later(func() (any, error) { return moveLook(p) }), nil
	}))
	h(protocol.MoveUnpackMethod, params(func(p protocol.MoveUnpack) (any, error) {
		return protocol.Later(func() (any, error) { return moveUnpack(p) }), nil
	}))
	h(protocol.AgentTasksMethod, func(json.RawMessage) (any, error) {
		return append(d.scheduler.tasks(), d.mate.notes()...), nil
	})
	h(protocol.MateCallMethod, params(func(p protocol.AgentCall) (any, error) {
		return protocol.Later(func() (any, error) { return d.mate.call(p) }), nil
	}))
	h(protocol.PiModelsMethod, func(json.RawMessage) (any, error) {
		return protocol.Later(func() (any, error) { return askHelper("models") }), nil
	})
	h(protocol.ModelProbeMethod, params(func(p protocol.ModelProbe) (any, error) {
		return protocol.Later(func() (any, error) { return probeModels(p) }), nil
	}))
	h(protocol.Resources, params(func(p protocol.ResourceRef) (any, error) {
		return protocol.Later(func() (any, error) { return askHelper("resources", expandHome(p.Cwd)) }), nil
	}))
	h(protocol.ResourceSwitch, params(func(p protocol.ResourceRef) (any, error) {
		state := "off"
		if p.On {
			state = "on"
		} else if p.Kind == "" {
			state = "follow"
		}
		return protocol.Later(func() (any, error) { return askHelper("switch", expandHome(p.Cwd), p.Kind, p.Path, state) }), nil
	}))
	h(protocol.ResourceRemove, params(func(p protocol.ResourceRef) (any, error) { return nil, putAway(p.Path) }))
	h(protocol.BundleReadMethod, params(func(p protocol.BundleRead) (any, error) {
		return protocol.Later(func() (any, error) { return readBundle(p) }), nil
	}))
	h(protocol.BundleWriteMethod, params(func(p protocol.Bundle) (any, error) {
		return protocol.Later(func() (any, error) { return writeBundle(p) }), nil
	}))
	h(protocol.DataBackupMethod, func(json.RawMessage) (any, error) {
		return protocol.Later(func() (any, error) { return backUp() }), nil
	})
	h(protocol.TextRead, params(func(p protocol.TextFile) (any, error) { return readText(p.Path) }))
	h(protocol.TextWrite, params(func(p protocol.TextFile) (any, error) {
		return protocol.Later(func() (any, error) { return writeText(p) }), nil
	}))
	h(protocol.PiLatestMethod, func(json.RawMessage) (any, error) { return protocol.Later(d.latest.get), nil })
	h(protocol.SessionOpen, params(func(p protocol.OpenParams) (any, error) {
		return protocol.Later(func() (any, error) { return d.open(c, p) }), nil
	}))
	h(protocol.SessionList, func(json.RawMessage) (any, error) { return d.summaries(), nil })
	h(protocol.SessionAttach, params(func(p protocol.AttachParams) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		return s.attach(c, p.LastSeq), nil
	}))
	h(protocol.SessionDetach, params(func(p protocol.SessionRef) (any, error) {
		if s, err := d.session(p.SessionID); err == nil {
			s.detach(c)
		}
		return nil, nil
	}))
	h(protocol.SessionSend, params(func(p protocol.SendParams) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		if p.Command == nil {
			return nil, protocol.Errorf(protocol.CodeInvalidParams, "command가 필요합니다")
		}
		if !readOnly(p.Command) {
			if err := s.needWriter(c); err != nil {
				return nil, err
			}
		}
		if p.NoResponse {
			return nil, s.sendRaw(p.Command)
		}
		later, err := s.send(p.Command)
		if err != nil {
			return nil, err
		}
		return later, nil
	}))
	h(protocol.SessionSnapshot, params(func(p protocol.SessionRef) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		later, err := s.snapshot()
		if err != nil {
			return nil, err
		}
		return later, nil
	}))
	h(protocol.SessionClose, params(func(p protocol.SessionRef) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		if err := s.needWriter(c); err != nil {
			return nil, err
		}
		d.forget(s)
		return protocol.Later(func() (any, error) {
			s.pi.stop()
			d.logf("세션 닫음 %s", s.id)
			d.checkIdle()
			return nil, nil
		}), nil
	}))
	h(protocol.SessionClaimWriter, params(func(p protocol.SessionRef) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		s.claimWriter(c)
		return map[string]string{"writer": protocol.WriterYou}, nil
	}))
	h(protocol.FsListDir, params(func(p protocol.ListDirParams) (any, error) {
		return protocol.Later(func() (any, error) { return listDir(p.Path) }), nil
	}))
	h(protocol.FsMakeDir, params(func(p protocol.ListDirParams) (any, error) {
		return protocol.Later(func() (any, error) { return makeDir(p.Path) }), nil
	}))
	h(protocol.FsSearch, params(func(p protocol.SearchParams) (any, error) {
		return protocol.Later(func() (any, error) { return d.search.find(p) }), nil
	}))
	h(protocol.SessionHistory, params(func(p protocol.HistoryParams) (any, error) {
		if p.Space == agentSpace {
			p.SessionDir = filepath.Join(agentHome(), "sessions")
		}
		return protocol.Later(func() (any, error) { return d.history.list(p), nil }), nil
	}))
	h(protocol.FilesList, params(func(p protocol.ListDirParams) (any, error) {
		return protocol.Later(func() (any, error) { return listFiles(p) }), nil
	}))
	h(protocol.FilesChange, params(func(p protocol.FileChange) (any, error) {
		return protocol.Later(func() (any, error) { return changeFiles(p) }), nil
	}))
	h(protocol.FilesRead, params(func(p protocol.FilePiece) (any, error) {
		return protocol.Later(func() (any, error) { return readPiece(p.Path, p.Offset) }), nil
	}))
	h(protocol.FilesUsage, params(func(p protocol.ListDirParams) (any, error) {
		return protocol.Later(func() (any, error) { return fileUsage(p.Path) }), nil
	}))
	h(protocol.FolderAbout, params(func(p protocol.FolderRef) (any, error) {
		return protocol.Later(func() (any, error) { return folderAbout(p.Cwd) }), nil
	}))
	h(protocol.FolderDiff, params(func(p protocol.FolderRef) (any, error) {
		return protocol.Later(func() (any, error) { return gitDiff(p.Cwd, p.Path) }), nil
	}))
	h(protocol.FolderInherit, params(func(p protocol.FolderRef) (any, error) { return nil, setOwnOnly(p.Cwd, p.Own) }))
	h(protocol.PromptNext, params(func(p protocol.NextPrompt) (any, error) {
		return protocol.Later(func() (any, error) { return guessNext(p) }), nil
	}))
	h(protocol.WatchLookMethod, params(func(p protocol.WatchLook) (any, error) {
		return protocol.Later(func() (any, error) { return d.watches.look(p) }), nil
	}))
	h(protocol.StoredChangeMethod, params(func(p protocol.StoredChange) (any, error) {
		return protocol.Later(func() (any, error) { return d.changeStored(p) }), nil
	}))
	h(protocol.StoredTrash, func(json.RawMessage) (any, error) {
		return protocol.Later(func() (any, error) { return listTrash(), nil }), nil
	})
	h(protocol.SessionExport, params(func(p protocol.SessionRef) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		return protocol.Later(s.exportPage), nil
	}))
	h(protocol.SessionPrune, params(func(p protocol.PruneParams) (any, error) {
		s, err := d.session(p.SessionID)
		if err != nil {
			return nil, err
		}
		if err := s.needWriter(c); err != nil {
			return nil, err
		}
		return protocol.Later(func() (any, error) { return d.prune(s, p.Remove) }), nil
	}))
	h(protocol.SessionOutsideSeen, params(func(p protocol.SessionRef) (any, error) {
		s, err := d.session(p.SessionID)
		if err == nil {
			s.setOutside(false)
		}
		return nil, err
	}))
	h(protocol.TrustGet, params(func(p protocol.TrustSetParams) (any, error) { return projectTrust(p.Cwd) }))
	h(protocol.TrustSet, params(func(p protocol.TrustSetParams) (any, error) {
		return protocol.Later(func() (any, error) { return setProjectTrust(p.Cwd, p.Decision) }), nil
	}))
	d.terminals.handle(h)
	d.logins.handle(h)
	h(protocol.DaemonStatusMethod, func(json.RawMessage) (any, error) {
		d.mu.Lock()
		n := len(d.clients)
		d.mu.Unlock()
		return protocol.DaemonStatus{PID: os.Getpid(), AgentVersion: Version, AgentBuild: d.build, StartedAt: d.started.UnixMilli(),
			Clients: n, Sessions: d.summaries(), Terminals: d.terminals.count(), IdleShutdownMs: d.idle.Milliseconds()}, nil
	})
	h(protocol.DaemonShutdown, func(json.RawMessage) (any, error) {
		d.quit("종료 요청")
		return nil, nil
	})
}

func located(path string) (any, error) {
	l, err := locatePi(path)
	if err != nil {
		return nil, err
	}
	return l, nil
}

func (d *daemon) session(id string) (*session, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if s := d.sessions[id]; s != nil {
		return s, nil
	}
	return nil, protocol.Errorf(protocol.CodeSessionNotFound, "세션을 찾을 수 없습니다: %s", id)
}

func (d *daemon) summaries() []protocol.SessionSummary {
	d.mu.Lock()
	defer d.mu.Unlock()
	list := make([]protocol.SessionSummary, 0, len(d.order))
	for _, id := range d.order {
		list = append(list, d.sessions[id].summary())
	}
	return list
}

func (d *daemon) forget(s *session) {
	d.mu.Lock()
	delete(d.sessions, s.id)
	d.order = slices.DeleteFunc(d.order, func(id string) bool { return id == s.id })
	d.mu.Unlock()
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
}

func (d *daemon) open(c *client, p protocol.OpenParams) (any, error) {
	if p.Cwd == "" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "cwd가 필요합니다")
	}
	if p.SessionFile != "" && p.ForkFrom != "" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "sessionFile과 forkFrom은 함께 줄 수 없습니다")
	}
	if p.CreateCwd {
		if err := os.MkdirAll(p.Cwd, 0o777); err != nil {
			return nil, protocol.Errorf(protocol.CodeInvalidParams, "작업 폴더를 만들지 못했습니다: %s (%v)", p.Cwd, err)
		}
	}
	// Said here: starting a process in a missing folder fails with a
	// message that names the program.
	if st, err := os.Stat(p.Cwd); err != nil || !st.IsDir() {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "작업 폴더를 찾을 수 없습니다: %s", p.Cwd)
	}
	pi, err := locatePi(p.PiCliPath)
	if err != nil {
		return nil, err
	}
	node, err := findNode(pi)
	if err != nil {
		return nil, err
	}
	if p, err = inSpace(p); err != nil {
		return nil, err
	}
	// What the folders above have is one more thing to have, not a reason not
	// to open. The agent has skills of its own instead.
	if p.Space == "" {
		if above, err := inherited(p.Cwd); err == nil {
			p.PiArgs = append(p.PiArgs, above.Args...)
		} else {
			d.logf("위 폴더의 것을 읽지 못함: %v", err)
		}
	}
	s := newSession(p, c)
	if err := s.start(p, pi, node); err != nil {
		return nil, err
	}
	d.mu.Lock()
	d.sessions[s.id] = s
	d.order = append(d.order, s.id)
	if !d.clients[c] {
		s.leave(c) // it went while Pi started
	}
	d.mu.Unlock()
	go func() {
		<-s.pi.done
		s.ended()
		d.logf("Pi 종료 %s", s.id)
		d.checkIdle()
	}()
	d.logf("세션 시작 %s cwd=%s pi=%s", s.id, p.Cwd, pi.Version)
	return protocol.OpenResult{Session: s.summary()}, nil
}

// makeDir makes a folder, with those it is in, and tells where it is.
func makeDir(path string) (any, error) {
	path = expandHome(strings.TrimSpace(path))
	if path == "" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "폴더의 경로를 적으세요")
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(userHome(), path)
	}
	if err := os.MkdirAll(path, 0o777); err != nil {
		return nil, fmt.Errorf("폴더를 만들지 못했습니다: %w", err)
	}
	return listDir(path)
}

// folderAbout tells of a folder a conversation works in.
func folderAbout(cwd string) (any, error) {
	about := protocol.Folder{Git: gitAbout(cwd), Guides: []string{}}
	above, err := inherited(cwd)
	if err != nil {
		about.Problem = err.Error()
	}
	about.Inherited = above
	// As Pi reads them: the user's, then from the top down to the folder.
	dirs := []string{}
	for dir := filepath.Clean(cwd); ; dir = filepath.Dir(dir) {
		dirs = append([]string{dir}, dirs...)
		if filepath.Dir(dir) == dir {
			break
		}
	}
	for _, dir := range append([]string{agentDir()}, dirs...) {
		for _, name := range []string{"AGENTS.override.md", "AGENTS.md", "CLAUDE.md"} {
			if path := filepath.Join(dir, name); isFile(path) && !slices.Contains(about.Guides, path) {
				about.Guides = append(about.Guides, path)
				break
			}
		}
	}
	return about, nil
}

// maxDirs is how many folders of one folder are listed.
const maxDirs = 1000

// listDir gives the folders in a folder; links to folders count. "" and ~
// are the home folder, and what is relative is so to it.
func listDir(path string) (any, error) {
	home := userHome()
	path = strings.TrimSpace(path)
	switch {
	case path == "" || path == "~":
		path = home
	case strings.HasPrefix(path, "~/"), strings.HasPrefix(path, `~\`):
		path = filepath.Join(home, path[2:])
	case !filepath.IsAbs(path):
		path = filepath.Join(home, path)
	}
	path = filepath.Clean(path)
	st, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("폴더가 없습니다: %s", path)
	}
	if !st.IsDir() {
		return nil, fmt.Errorf("폴더가 아닙니다: %s", path)
	}
	entries, err := os.ReadDir(path)
	if err != nil {
		return nil, fmt.Errorf("폴더를 읽지 못했습니다: %w", err)
	}
	r := protocol.ListDirResult{Path: path, Home: home, Dirs: []string{}}
	if up := filepath.Dir(path); up != path {
		r.Parent = up
	}
	for _, e := range entries {
		dir := e.IsDir()
		if !dir && !e.Type().IsRegular() {
			st, err := os.Stat(filepath.Join(path, e.Name()))
			dir = err == nil && st.IsDir()
		}
		if dir {
			r.Dirs = append(r.Dirs, e.Name())
		}
	}
	slices.SortFunc(r.Dirs, func(a, b string) int { return strings.Compare(strings.ToLower(a), strings.ToLower(b)) })
	if len(r.Dirs) > maxDirs {
		r.Dirs, r.Truncated = r.Dirs[:maxDirs], true
	}
	return r, nil
}
