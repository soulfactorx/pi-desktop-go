package protocol

import "encoding/json"

// Version of the protocol, as pi-desktop counts it.
const Version = 1

// The methods this daemon answers so far. pi-desktop has 84; the others
// come with the features that need them (docs/DESIGN.md).
const (
	HostInfoMethod     = "host.info"
	PiLocateMethod     = "pi.locate"
	PiStatusMethod     = "pi.status"
	SessionOpen        = "session.open"
	SessionList        = "session.list"
	SessionAttach      = "session.attach"
	SessionDetach      = "session.detach"
	SessionSend        = "session.send"
	SessionClose       = "session.close"
	SessionClaimWriter = "session.claimWriter"
	SessionSnapshot    = "session.snapshot" // not in pi-desktop
	FsListDir          = "fs.listDir"
	DaemonStatusMethod = "daemon.status"
	DaemonShutdown     = "daemon.shutdown"
)

// What the daemon tells by itself.
const (
	SessionEvent         = "session.event"
	SessionExit          = "session.exit"
	SessionUIResolved    = "session.uiResolved"
	SessionWriterChanged = "session.writerChanged"
)

type HostInfo struct {
	ProtocolVersion int    `json:"protocolVersion"`
	AgentVersion    string `json:"agentVersion"`
	// AgentBuild is the first 12 digits of the running file's SHA-256: the
	// app tells an old daemon by it.
	AgentBuild  string `json:"agentBuild,omitempty"`
	Platform    string `json:"platform"` // as Node names it: win32, linux, darwin
	Arch        string `json:"arch"`     // x64, arm64
	NodeVersion string `json:"nodeVersion"`
	PID         int    `json:"pid"`
	HomeDir     string `json:"homeDir"`
}

type PiLocation struct {
	CliPath    string            `json:"cliPath"`
	PackageDir string            `json:"packageDir"`
	Version    string            `json:"version"`
	Source     string            `json:"source"` // param, env, managed, npm-global, path
	NodePath   string            `json:"nodePath,omitempty"`
	Env        map[string]string `json:"env,omitempty"`
}

type PiStatus struct {
	Platform string      `json:"platform"`
	Pi       *PiLocation `json:"pi,omitempty"`
	PiError  string      `json:"piError,omitempty"`
	Node     NodeStatus  `json:"node"`
	Data     DataStatus  `json:"data"`
}

type NodeStatus struct {
	Path     string `json:"path"`
	Version  string `json:"version,omitempty"`
	Required string `json:"required,omitempty"`
	OK       bool   `json:"ok"`
	Error    string `json:"error,omitempty"`
}

type DataStatus struct {
	AgentDir string `json:"agentDir"`
	Exists   bool   `json:"exists"`
	Sessions struct {
		Count int `json:"count"`
	} `json:"sessions"`
}

type OpenParams struct {
	Cwd         string            `json:"cwd"`
	SessionFile string            `json:"sessionFile,omitempty"`
	ForkFrom    string            `json:"forkFrom,omitempty"`
	PiCliPath   string            `json:"piCliPath,omitempty"`
	PiArgs      []string          `json:"piArgs,omitempty"`
	Env         map[string]string `json:"env,omitempty"`
	Trust       string            `json:"trust,omitempty"` // yes, no, or Pi's own rule
	CreateCwd   bool              `json:"createCwd,omitempty"`
}

type SessionSummary struct {
	SessionID   string `json:"sessionId"`
	Cwd         string `json:"cwd"`
	State       string `json:"state"` // running, exited
	LastSeq     int64  `json:"lastSeq"`
	SessionFile string `json:"sessionFile,omitempty"`
	PiVersion   string `json:"piVersion"`
	StartedAt   int64  `json:"startedAt"`
	ExitCode    *int   `json:"exitCode,omitempty"`
	PendingUI   int    `json:"pendingUi"`
	Busy        bool   `json:"busy"`
	Title       string `json:"title,omitempty"`
}

type OpenResult struct {
	Session SessionSummary `json:"session"`
}

type AttachParams struct {
	SessionID string `json:"sessionId"`
	LastSeq   int64  `json:"lastSeq"`
}

// Writer states, from the asking connection's side.
const (
	WriterYou   = "you"
	WriterOther = "other"
	WriterNone  = "none"
)

type Range struct {
	FromSeq int64 `json:"fromSeq"`
	ToSeq   int64 `json:"toSeq"`
}

type AttachResult struct {
	Session SessionSummary `json:"session"`
	Writer  string         `json:"writer"`
	// Truncated: the events right after LastSeq are gone; the state must be
	// asked of Pi (get_messages).
	Truncated bool     `json:"truncated"`
	Replayed  *Range   `json:"replayed"`
	PendingUI []string `json:"pendingUi"`
}

type SessionRef struct {
	SessionID string `json:"sessionId"`
}

// Snapshot is a session's conversation at one moment. Whoever shows Messages
// and then the events after Seq has missed nothing and sees nothing twice.
type Snapshot struct {
	Seq      int64           `json:"seq"`
	Busy     bool            `json:"busy"`
	Messages json.RawMessage `json:"messages"`
}

type SendParams struct {
	SessionID string `json:"sessionId"`
	// Command is a Pi RPC command as it is; the daemon gives it its id.
	Command    map[string]json.RawMessage `json:"command"`
	NoResponse bool                       `json:"noResponse,omitempty"`
}

// Entry is one event of a session's journal.
type Entry struct {
	Seq   int64           `json:"seq"`
	At    int64           `json:"at"` // ms
	Event json.RawMessage `json:"event"`
}

type EventNotice struct {
	SessionID string `json:"sessionId"`
	Entry
}

type ExitNotice struct {
	SessionID  string  `json:"sessionId"`
	ExitCode   *int    `json:"exitCode"`
	Signal     *string `json:"signal"`
	StderrTail string  `json:"stderrTail"`
}

type UIResolvedNotice struct {
	SessionID string `json:"sessionId"`
	ID        string `json:"id"`
}

type WriterNotice struct {
	SessionID string `json:"sessionId"`
	Writer    string `json:"writer"`
}

type ListDirParams struct {
	Path string `json:"path"`
}

type ListDirResult struct {
	Path      string   `json:"path"`
	Parent    string   `json:"parent,omitempty"`
	Home      string   `json:"home"`
	Dirs      []string `json:"dirs"`
	Truncated bool     `json:"truncated"`
}

type DaemonStatus struct {
	PID            int              `json:"pid"`
	AgentVersion   string           `json:"agentVersion"`
	AgentBuild     string           `json:"agentBuild,omitempty"`
	StartedAt      int64            `json:"startedAt"`
	Clients        int              `json:"clients"`
	Sessions       []SessionSummary `json:"sessions"`
	IdleShutdownMs int64            `json:"idleShutdownMs"`
}
