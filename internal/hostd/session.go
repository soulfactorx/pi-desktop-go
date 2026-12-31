package hostd

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	journalSize = 10_000
	titleChars  = 80
)

// What the daemon itself writes into the journal: Pi tells what a `!`
// command prints, but not that it began or ended.
const (
	bashStart = "pi_desktop_bash_start"
	bashEnd   = "pi_desktop_bash_end"
	// Replaced: the conversation is another one from here on (another file,
	// or another branch); what came before says nothing about it.
	replaced = protocol.ReplacedEvent
)

// switching are the commands after which the same Pi is in another session file.
var switching = []string{"fork", "clone", "switch_session", "new_session"}

// session is one conversation: a Pi process and the journal of what it said.
// It goes on whether an app is there or not.
type session struct {
	id      string
	cwd     string
	space   string
	piVer   string
	started time.Time
	pi      *piProcess

	mu      sync.Mutex
	apps    map[*client]bool // who hears of this session
	writer  *client          // the one connection that may change it; nil is nobody
	closed  bool             // by session.close: nobody is told of the end
	journal journal
	file    string
	exited  bool
	exit    piExit
	busy    bool
	active  time.Time // when Pi last did something
	outside bool      // another program wrote to the file since
	pruning bool      // a part is being taken away (prune.go)
	name    string
	open    int64                  // the event that began a message still being written, or 0
	first   string                 // the first question, for a title
	dialogs map[string]*time.Timer // what Pi's extensions wait an answer for
	order   []string               // the dialogs, oldest first
}

func journalMax() int {
	if n, err := strconv.Atoi(os.Getenv("PI_DESKTOP_JOURNAL_CAPACITY")); err == nil && n > 0 {
		return n
	}
	return journalSize
}

func newSession(p protocol.OpenParams, writer *client) *session {
	return &session{id: random(8), cwd: p.Cwd, space: p.Space, writer: writer, journal: journal{max: journalMax()},
		apps: map[*client]bool{}, dialogs: map[string]*time.Timer{}}
}

// start starts Pi and waits until it answers.
func (s *session) start(p protocol.OpenParams, pi *protocol.PiLocation, node nodeInfo) error {
	s.piVer, s.file, s.started = pi.Version, p.SessionFile, time.Now()

	args := append(caArgs(node.version), pi.CliPath, "--mode", "rpc")
	if file := extensionFile(); file != "" {
		args = append(args, "-e", file)
	}
	args = append(args, p.PiArgs...)
	switch p.Trust {
	case "yes":
		args = append(args, "--approve")
	case "no":
		args = append(args, "--no-approve")
	}
	if p.SessionFile != "" {
		args = append(args, "--session", p.SessionFile)
	}
	if p.ForkFrom != "" {
		args = append(args, "--fork", p.ForkFrom)
	}
	proc, err := startPi(node.path, args, p.Cwd, piEnv(pi, node, p.Env), s.record, s.answered)
	if err != nil {
		return err
	}
	s.pi = proc
	st, err := s.state()
	if err != nil {
		select {
		case <-proc.done: // why is in what it wrote
			if tail := strings.TrimSpace(proc.exit.stderr); tail != "" {
				lines := strings.Split(tail, "\n")
				return fmt.Errorf("Pi가 시작 중 종료되었습니다:\n%s", strings.Join(lines[max(0, len(lines)-10):], "\n"))
			}
		default:
			proc.stop()
		}
		return err
	}
	s.moved(st)
	go s.watchDiagnostics()
	go s.watchOutside()
	return nil
}

//go:embed pi-extension.ts
var extension []byte

// extensionFile is where Pi reads our extension from. Without it a
// conversation works all the same, but for moving in its tree.
func extensionFile() string {
	file, err := ownFile("pi-desktop-extension.ts", extension)
	if err != nil {
		return ""
	}
	return file
}

// moved notes the file Pi is in, and reads from it what to call the session.
func (s *session) moved(st piState) {
	var stored *protocol.StoredSession
	if st.SessionFile != "" {
		stored = readStored(st.SessionFile, time.Now())
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.name, s.first = strings.TrimSpace(st.SessionName), ""
	if st.SessionFile != "" {
		s.file = st.SessionFile
	}
	if stored != nil && stored.FirstMessage != noMessages {
		s.first = shorten(stored.FirstMessage)
	}
}

type piState struct {
	SessionFile string `json:"sessionFile"`
	SessionName string `json:"sessionName"`
}

func (s *session) state() (piState, error) {
	var st piState
	wait, err := s.pi.ask(command{"type": rawJSON("get_state")}, defaultWait, nil)
	if err != nil {
		return st, err
	}
	r, err := wait()
	if err != nil {
		return st, err
	}
	if !r.Success {
		return st, errors.New("Pi 초기화 실패: " + r.problem())
	}
	_ = json.Unmarshal(r.Data, &st)
	return st, nil
}

// send writes a command to Pi now and returns how to wait for the answer,
// which is Pi's own response as it is.
func (s *session) send(cmd command) (protocol.Later, error) {
	kind := text(cmd["type"])
	s.mu.Lock()
	pruning := s.pruning
	s.mu.Unlock()
	if pruning && !readOnly(cmd) { // it would go into the file that is left
		return nil, errors.New("대화를 지우는 중입니다. 잠시 뒤 다시 하세요")
	}
	tree := kind == "prompt" && strings.HasPrefix(text(cmd["message"]), "/desktop:tree ")
	wait := defaultWait
	switch kind {
	case "prompt", "compact": // an extension's command, or a summary, takes its time
		wait = 0
	}
	var bashID string
	var before func(string)
	if kind == "bash" {
		wait = 0 // answered when the command ends
		before = func(id string) {
			bashID = id
			s.record(rawJSON(map[string]any{"type": bashStart, "id": id, "command": text(cmd["command"]),
				"excludeFromContext": string(cmd["excludeFromContext"]) == "true"}))
		}
	}
	get, err := s.pi.ask(cmd, wait, before)
	if err != nil {
		if bashID != "" {
			s.record(rawJSON(map[string]any{"type": bashEnd, "id": bashID, "error": err.Error()}))
		}
		return nil, err
	}
	return func() (any, error) {
		r, err := get()
		if kind == "bash" {
			s.record(bashEndEvent(bashID, r, err))
		}
		if err != nil {
			return nil, err
		}
		if r.Success {
			switch {
			case slices.Contains(switching, kind), tree:
				if st, err := s.state(); err == nil {
					s.moved(st)
				}
				s.record(rawJSON(map[string]string{"type": replaced}))
			case kind == "set_session_name":
				s.mu.Lock()
				s.name = strings.TrimSpace(text(cmd["name"]))
				s.mu.Unlock()
			}
		}
		return r.raw, nil
	}, nil
}

// answered notes where in the journal an answer of Pi's came.
func (s *session) answered(r *response) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active = time.Now()
	r.seq, r.busy = s.journal.seq, s.busy
	if s.open > 0 { // Pi's messages don't have this one yet
		r.seq = s.open - 1
	}
}

func (s *session) snapshot() (protocol.Later, error) {
	get, err := s.pi.ask(command{"type": rawJSON("get_messages")}, defaultWait, nil)
	if err != nil {
		return nil, err
	}
	return func() (any, error) {
		r, err := get()
		if err != nil {
			return nil, err
		}
		if !r.Success {
			return nil, errors.New("대화를 읽지 못했습니다: " + r.problem())
		}
		var data struct {
			Messages json.RawMessage `json:"messages"`
		}
		if json.Unmarshal(r.Data, &data) != nil || data.Messages == nil {
			data.Messages = json.RawMessage("[]")
		}
		return protocol.Snapshot{Seq: r.seq, Busy: r.busy, Messages: data.Messages}, nil
	}, nil
}

func bashEndEvent(id string, r *response, err error) json.RawMessage {
	e := map[string]any{"type": bashEnd, "id": id}
	switch {
	case err != nil:
		e["error"] = err.Error()
	case !r.Success:
		e["error"] = r.problem()
	default:
		var d map[string]json.RawMessage
		_ = json.Unmarshal(r.Data, &d)
		e["cancelled"], e["truncated"] = string(d["cancelled"]) == "true", string(d["truncated"]) == "true"
		for _, k := range []string{"exitCode", "fullOutputPath", "fullOutputError"} {
			if v, ok := d[k]; ok {
				e[k] = v
			}
		}
	}
	return rawJSON(e)
}

// sendRaw writes what has no answer: the reply to an extension's dialog.
func (s *session) sendRaw(cmd command) error {
	if err := s.pi.write(cmd); err != nil {
		return err
	}
	if text(cmd["type"]) == "extension_ui_response" {
		s.resolveDialog(text(cmd["id"]))
	}
	return nil
}

type piEvent struct {
	Type    string  `json:"type"`
	ID      string  `json:"id"`
	Method  string  `json:"method"`
	Timeout float64 `json:"timeout"`
	Message struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

// record puts an event in the journal and passes it on.
func (s *session) record(raw json.RawMessage) {
	// message's shape differs between events; only what these need is read.
	var head struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(raw, &head)
	var e piEvent
	switch head.Type {
	case "message_start", "extension_ui_request":
		_ = json.Unmarshal(raw, &e)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.active = time.Now()
	switch head.Type {
	case "agent_start":
		s.busy = true
	case "agent_settled": // not agent_end: Pi may go on after that one
		s.busy, s.open = false, 0
	case "message_end":
		s.open = 0
	case "message_start":
		s.open = s.journal.seq + 1
		if e.Message.Role == "user" && s.first == "" {
			s.first = shorten(contentText(e.Message.Content))
		}
	case "extension_ui_request":
		if e.ID != "" && slices.Contains([]string{"select", "confirm", "input", "editor"}, e.Method) {
			var t *time.Timer
			if e.Timeout > 0 { // Pi answers it by itself then
				t = time.AfterFunc(time.Duration(e.Timeout)*time.Millisecond, func() { s.resolveDialog(e.ID) })
			}
			s.dialogs[e.ID] = t
			s.order = append(s.order, e.ID)
		}
	}
	s.tell(protocol.SessionEvent, protocol.EventNotice{SessionID: s.id, Entry: s.journal.add(raw)})
}

// tell is called with s.mu held, so everybody hears things in one order.
func (s *session) tell(method string, params any) {
	for c := range s.apps {
		c.peer.Notify(method, params)
	}
}

// attach sends c the events after lastSeq, and from then on each as it comes.
func (s *session) attach(c *client, lastSeq int64) protocol.AttachResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, truncated := s.journal.since(max(0, lastSeq))
	for _, e := range entries {
		c.peer.Notify(protocol.SessionEvent, protocol.EventNotice{SessionID: s.id, Entry: e})
	}
	s.apps[c] = true
	if s.writer == nil {
		s.setWriter(c)
	}
	r := protocol.AttachResult{Session: s.summaryLocked(), Writer: s.writerFor(c), Truncated: truncated, PendingUI: slices.Clone(s.order)}
	if r.PendingUI == nil {
		r.PendingUI = []string{}
	}
	if n := len(entries); n > 0 {
		r.Replayed = &protocol.Range{FromSeq: entries[0].Seq, ToSeq: entries[n-1].Seq}
	}
	return r
}

func (s *session) detach(c *client) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.apps, c)
}

// leave is for a connection that is gone. The next one to write takes over.
func (s *session) leave(c *client) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.apps, c)
	if s.writer == c {
		s.setWriter(nil)
	}
}

func (s *session) writerFor(c *client) string {
	switch s.writer {
	case nil:
		return protocol.WriterNone
	case c:
		return protocol.WriterYou
	}
	return protocol.WriterOther
}

func (s *session) setWriter(c *client) {
	s.writer = c
	for a := range s.apps {
		a.peer.Notify(protocol.SessionWriterChanged, protocol.WriterNotice{SessionID: s.id, Writer: s.writerFor(a)})
	}
}

func (s *session) claimWriter(c *client) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.setWriter(c)
}

// needWriter is asked before anything that changes the session.
func (s *session) needWriter(c *client) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch s.writer {
	case c:
	case nil:
		s.setWriter(c)
	default:
		return protocol.Errorf(protocol.CodeNotWriter, "다른 앱이 이 세션의 입력 권한을 가지고 있습니다. 제어를 가져온 뒤 입력하세요")
	}
	return nil
}

func readOnly(cmd command) bool {
	t := text(cmd["type"])
	return strings.HasPrefix(t, "get_") || t == "export_html"
}

func shorten(t string) string {
	r := []rune(strings.Join(strings.Fields(t), " "))
	if len(r) > titleChars {
		return string(r[:titleChars]) + "…"
	}
	return string(r)
}

func (s *session) resolveDialog(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.dialogs[id]
	if !ok {
		return
	}
	if t != nil {
		t.Stop()
	}
	delete(s.dialogs, id)
	s.order = slices.DeleteFunc(s.order, func(o string) bool { return o == id })
	s.tell(protocol.SessionUIResolved, protocol.UIResolvedNotice{SessionID: s.id, ID: id})
}

// ended notes Pi's end. The dialogs left can't be answered any more.
func (s *session) ended() {
	s.mu.Lock()
	left := slices.Clone(s.order)
	s.mu.Unlock()
	for _, id := range left {
		s.resolveDialog(id)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.exited, s.busy, s.exit = true, false, s.pi.exit
	if s.closed {
		return
	}
	tail := []rune(s.exit.stderr)
	s.tell(protocol.SessionExit, protocol.ExitNotice{SessionID: s.id, ExitCode: s.exit.code, Signal: s.exit.signal,
		StderrTail: string(tail[max(0, len(tail)-4000):])})
}

func (s *session) summary() protocol.SessionSummary {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.summaryLocked()
}

func (s *session) summaryLocked() protocol.SessionSummary {
	v := protocol.SessionSummary{SessionID: s.id, Cwd: s.cwd, State: "running", LastSeq: s.journal.seq, SessionFile: s.file,
		PiVersion: s.piVer, StartedAt: s.started.UnixMilli(), PendingUI: len(s.order), Busy: s.busy, Title: s.name, Space: s.space, Outside: s.outside}
	if v.Title == "" {
		v.Title = s.first
	}
	if s.exited {
		v.State, v.ExitCode = "exited", s.exit.code
	}
	return v
}

// watchDiagnostics puts what Pi warns of at its start (a broken models.json,
// say) in the journal. Pi writes it to stderr, which may come after its
// first answer: looked at for a while.
func (s *session) watchDiagnostics() {
	told := 0
	for end := time.Now().Add(15 * time.Second); time.Now().Before(end); {
		select {
		case <-s.pi.done:
			return
		case <-time.After(500 * time.Millisecond):
		}
		found := diagnostics(s.pi.errText())
		for ; told < len(found); told++ {
			s.record(rawJSON(map[string]string{"type": "pi_diagnostic", "level": found[told][0], "message": found[told][1]}))
		}
	}
}

// diagnostics picks "Warning: …" and "Error: …" out of what Pi wrote, each
// with the lines after it.
func diagnostics(stderr string) (found [][2]string) {
	for _, line := range strings.Split(strings.ReplaceAll(colors.ReplaceAllString(stderr, ""), "\r\n", "\n"), "\n") {
		level, rest, ok := strings.Cut(line, ": ")
		if ok && (level == "Warning" || level == "Error") {
			if len(found) == 10 {
				break
			}
			found = append(found, [2]string{strings.ToLower(level), rest})
		} else if n := len(found); n > 0 && len(found[n-1][1]) < 2000 {
			found[n-1][1] += "\n" + line
		}
	}
	for i := range found {
		found[i][1] = strings.TrimSpace(found[i][1])
	}
	return found
}

// caArgs lets Pi trust the certificates of the system's store: a company's
// network may show its own. An argument, not NODE_OPTIONS, so that it does
// not reach the programs Pi runs.
func caArgs(nodeVersion string) []string {
	if os.Getenv("PI_DESKTOP_NO_SYSTEM_CA") != "" || strings.Contains(os.Getenv("NODE_OPTIONS"), "-ca") {
		return nil
	}
	v := versionIn(nodeVersion)
	if v[0] >= 24 || v[0] == 23 && v[1] >= 8 || v[0] == 22 && v[1] >= 15 {
		return []string{"--use-system-ca"}
	}
	return nil
}

// piEnv is what Pi runs with: the daemon's environment, with the chosen
// Node on the PATH, what the install needs and what was asked for.
func piEnv(pi *protocol.PiLocation, node nodeInfo, more map[string]string) []string {
	env := os.Environ()
	set := func(k, v string) { env = append(env, k+"="+v) } // the last one counts
	dir := filepath.Dir(node.path)
	if path := os.Getenv("PATH"); !slices.Contains(filepath.SplitList(path), dir) {
		set("PATH", dir+string(os.PathListSeparator)+path)
	}
	if runtime.GOOS == "windows" && os.Getenv("PI_DESKTOP_NO_UTF8") == "" {
		utf8Env(set)
	}
	for k, v := range pi.Env {
		set(k, v)
	}
	for k, v := range more {
		set(k, v)
	}
	return env
}

const bashEnvScript = `# Made by pi-desktop-go (made again when deleted). Keeps Korean in the output
# of commands Pi runs on Windows readable: the console's code page is UTF-8.
chcp.com 65001 >/dev/null 2>&1
if [ -n "${PI_DESKTOP_USER_BASH_ENV:-}" ] && [ -f "$PI_DESKTOP_USER_BASH_ENV" ]; then . "$PI_DESKTOP_USER_BASH_ENV"; fi
`

// utf8Env makes what Windows programs print to Pi UTF-8: they use the
// system's code page (CP949) when they write to a pipe.
func utf8Env(set func(k, v string)) {
	for k, v := range map[string]string{"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"} {
		if os.Getenv(k) == "" {
			set(k, v)
		}
	}
	if os.Getenv("GIT_CONFIG_COUNT") == "" {
		set("GIT_CONFIG_COUNT", "1")
		set("GIT_CONFIG_KEY_0", "core.quotepath")
		set("GIT_CONFIG_VALUE_0", "false")
	}
	file := filepath.Join(Home(), "bash-utf8.sh")
	if err := os.WriteFile(file, []byte(bashEnvScript), 0o600); err != nil {
		return
	}
	file = filepath.ToSlash(file) // for Git Bash
	if own := os.Getenv("BASH_ENV"); own != file {
		if own != "" {
			set("PI_DESKTOP_USER_BASH_ENV", own)
		}
		set("BASH_ENV", file)
	}
}
