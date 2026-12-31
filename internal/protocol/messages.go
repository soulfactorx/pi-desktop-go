package protocol

import "encoding/json"

// Version of the protocol, as pi-desktop counts it.
const Version = 1

// The methods this daemon answers so far. pi-desktop has 84; the others
// come with the features that need them (docs/DESIGN.md).
const (
	HostInfoMethod     = "host.info"
	HostLog            = "host.log"
	PiLocateMethod     = "pi.locate"
	PiStatusMethod     = "pi.status"
	PiLatestMethod     = "pi.latest"
	AuthProviders      = "auth.providers"
	PiModelsMethod     = "pi.models"
	ModelProbeMethod   = "models.probe"
	DataBackupMethod   = "data.backup"
	TextRead           = "text.read"
	TextWrite          = "text.write"
	Resources          = "resources.list"
	ResourceSwitch     = "resources.switch"
	ResourceRemove     = "resources.remove"
	BundleReadMethod   = "bundle.read"
	BundleWriteMethod  = "bundle.write"
	AgentCallMethod    = "agent.call"
	AgentTasksMethod   = "agent.tasks"
	AgentImportMethod  = "agent.import"
	MateCallMethod     = "mate.call"
	MateImportMethod   = "mate.import"
	MovePlanMethod     = "move.plan"
	MovePackMethod     = "move.pack"
	MoveBeginMethod    = "move.begin"
	MoveReadMethod     = "move.read"
	MoveWriteMethod    = "move.write"
	MoveDropMethod     = "move.drop"
	MoveLookMethod     = "move.look"
	MoveUnpackMethod   = "move.unpack"
	SessionOpen        = "session.open"
	SessionList        = "session.list"
	SessionAttach      = "session.attach"
	SessionDetach      = "session.detach"
	SessionSend        = "session.send"
	SessionClose       = "session.close"
	SessionClaimWriter = "session.claimWriter"
	SessionPrune       = "session.prune"
	SessionSnapshot    = "session.snapshot" // not in pi-desktop
	SessionHistory     = "session.history"
	SessionExport      = "session.export"      // the four are not in pi-desktop
	SessionOutsideSeen = "session.outsideSeen" // go on in spite of what another program wrote
	StoredChangeMethod = "stored.change"
	StoredTrash        = "stored.trash"
	FsListDir          = "fs.listDir"
	FsMakeDir          = "fs.makeDir"
	FilesList          = "files.list"
	FilesChange        = "files.change"
	FilesRead          = "files.read"
	FilesUsage         = "files.usage"
	FolderAbout        = "folder.about"
	FolderDiff         = "folder.diff"
	FolderInherit      = "folder.inherit"
	PromptNext         = "prompt.next"
	WatchLookMethod    = "watch.look"
	FsSearch           = "fs.search"
	TrustGet           = "trust.get"
	TrustSet           = "trust.set"
	DaemonStatusMethod = "daemon.status"
	DaemonShutdown     = "daemon.shutdown"

	// Not in pi-desktop: there one signs in on Pi's own screen.
	AuthLogout        = "auth.logout"
	LoginStartMethod  = "login.start"
	LoginReadMethod   = "login.read"
	LoginAnswerMethod = "login.answer"
	LoginCancelMethod = "login.cancel"

	// Not in pi-desktop: there the terminals belong to the app.
	TerminalOpenMethod   = "terminal.open"
	TerminalList         = "terminal.list"
	TerminalReadMethod   = "terminal.read"
	TerminalWriteMethod  = "terminal.write"
	TerminalResizeMethod = "terminal.resize"
	TerminalClose        = "terminal.close"
)

// What the daemon tells by itself.
const (
	SessionEvent         = "session.event"
	SessionExit          = "session.exit"
	SessionUIResolved    = "session.uiResolved"
	SessionWriterChanged = "session.writerChanged"
)

// ReplacedEvent in a session's journal: the conversation is another one from
// here on. Who follows it has to begin again with a snapshot.
const ReplacedEvent = "pi_desktop_replaced"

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
	// Install is what a terminal of the kind "install" runs, when something is missing.
	Install string     `json:"install,omitempty"`
	Data    DataStatus `json:"data"`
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
	Space       string            `json:"space,omitempty"` // agent; empty: Pi as it is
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
	Space       string `json:"space,omitempty"`
	Outside     bool   `json:"outside,omitempty"` // another program wrote to its file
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

// PruneRemove is what to take away of a conversation: a question and its
// answer (turn), a question and all after it (from), or every branch but the
// one the conversation is in (others).
type PruneRemove struct {
	Kind    string `json:"kind"`
	EntryID string `json:"entryId,omitempty"`
}

type PruneParams struct {
	SessionID string      `json:"sessionId"`
	Remove    PruneRemove `json:"remove"`
}

type PruneResult struct {
	Questions int    `json:"questions"`         // how many went
	Text      string `json:"text,omitempty"`    // of the question chosen, to ask it anew
	TrashID   string `json:"trashId,omitempty"` // the conversation as it was; empty: it is still in its place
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
	Terminals      int              `json:"terminals"` // still running
	IdleShutdownMs int64            `json:"idleShutdownMs"`
}

// HistoryParams asks for the saved conversations, the latest first; without
// Cwd those of every folder.
type HistoryParams struct {
	Cwd        string `json:"cwd,omitempty"`
	SessionDir string `json:"sessionDir,omitempty"`
	Limit      int    `json:"limit,omitempty"`
	Space      string `json:"space,omitempty"`
}

// StoredSession is a conversation in a file of Pi's.
type StoredSession struct {
	Path              string `json:"path"`
	ID                string `json:"id"`
	Cwd               string `json:"cwd"`
	Name              string `json:"name,omitempty"`
	ParentSessionPath string `json:"parentSessionPath,omitempty"` // forked from it
	Created           int64  `json:"created"`
	Modified          int64  `json:"modified"`
	MessageCount      int    `json:"messageCount"`
	FirstMessage      string `json:"firstMessage"`
	CwdMissing        bool   `json:"cwdMissing,omitempty"` // the folder is gone: Pi can't open it
	Archived          bool   `json:"archived,omitempty"`   // put aside by the user
}

// StoredChange does something with a saved conversation: name, trash,
// archive and unarchive one by its path; restore and erase one in the trash
// by its id, and erase all of them without one.
type StoredChange struct {
	What string `json:"what"`
	Path string `json:"path,omitempty"`
	ID   string `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
}

type FileEntry struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Dir      bool   `json:"dir,omitempty"`
	Link     bool   `json:"link,omitempty"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

type FileList struct {
	Path      string      `json:"path"`
	Parent    string      `json:"parent,omitempty"`
	Home      string      `json:"home"`
	Files     []FileEntry `json:"files"`
	Truncated bool        `json:"truncated,omitempty"`
}

// FileChange makes a folder or a file of a name in To, puts a file that came
// with move.write (Name is its id) at To, gives one a name, copies or moves
// Paths into the folder To, or erases them.
type FileChange struct {
	What  string   `json:"what"` // folder, file, put, name, copy, move, erase
	Paths []string `json:"paths,omitempty"`
	To    string   `json:"to,omitempty"`
	Name  string   `json:"name,omitempty"`
}

type FilePiece struct {
	Path   string `json:"path"`
	Offset int64  `json:"offset"`
}

// FileUsage is what the things in a folder take of the disk.
type FileUsage struct {
	Total   int64            `json:"total"`
	Sizes   map[string]int64 `json:"sizes"` // by name
	Largest []FileEntry      `json:"largest"`
	Partial bool             `json:"partial,omitempty"` // it took too long
}

type FolderRef struct {
	Cwd  string `json:"cwd"`
	Path string `json:"path,omitempty"` // of a changed file, as git names it
	Own  bool   `json:"own,omitempty"`  // takes nothing from the folders above
}

type Folder struct {
	Git       *GitInfo  `json:"git,omitempty"`
	Guides    []string  `json:"guides"` // the AGENTS.md files Pi reads
	Inherited Inherited `json:"inherited"`
	Problem   string    `json:"problem,omitempty"`
}

type GitInfo struct {
	Root    string      `json:"root"`
	Branch  string      `json:"branch,omitempty"`
	Head    string      `json:"head,omitempty"`
	Subject string      `json:"subject,omitempty"`
	Remote  string      `json:"remote,omitempty"`
	Ahead   int         `json:"ahead,omitempty"`
	Behind  int         `json:"behind,omitempty"`
	Changed int         `json:"changed"`
	Changes []GitChange `json:"changes"` // the first of them
}

type GitChange struct {
	State string `json:"state"` // git's two letters
	Path  string `json:"path"`
}

// Inherited is what a folder has from those above it.
type Inherited struct {
	Own     bool            `json:"own"` // it takes nothing
	Sources []InheritSource `json:"sources"`
	Args    []string        `json:"-"` // for Pi
}

type InheritSource struct {
	Dir     string   `json:"dir"`
	Trusted bool     `json:"trusted"`
	Names   []string `json:"names"`
}

type NextPrompt struct {
	Talk  string `json:"talk"`
	Model string `json:"model,omitempty"` // provider/id
}

type WatchLook struct {
	ID    string   `json:"id"`
	Roots []string `json:"roots"`
}

type TrashedSession struct {
	ID           string `json:"id"`
	DeletedAt    int64  `json:"deletedAt"`
	Cwd          string `json:"cwd"`
	Name         string `json:"name,omitempty"`
	FirstMessage string `json:"firstMessage"`
}

type SearchParams struct {
	Cwd   string `json:"cwd"`
	Query string `json:"query"`
	Limit int    `json:"limit,omitempty"`
}

type SearchResult struct {
	Files     []string `json:"files"` // relative to Cwd, with "/"; folders end with one
	Truncated bool     `json:"truncated"`
}

// ProjectTrust is whether Pi may load what a folder's .pi has.
type ProjectTrust struct {
	Cwd       string `json:"cwd"`
	Required  bool   `json:"required"` // there is something to load
	Saved     *bool  `json:"saved"`
	Default   string `json:"defaultProjectTrust"` // ask, always, never
	Effective string `json:"effective"`           // trusted, untrusted, ask
}

type TrustSetParams struct {
	Cwd      string `json:"cwd"`
	Decision *bool  `json:"decision"`
}

type Terminal struct {
	ID        string `json:"id"`
	Cwd       string `json:"cwd"`
	Kind      string `json:"kind"` // shell, pi, install or update (of Pi), package
	StartedAt int64  `json:"startedAt"`
	Ended     bool   `json:"ended"`
}

// TextFile is a file that is edited. Mark tells what it was when it was
// read; one that isn't there has none.
type TextFile struct {
	Path     string `json:"path"`
	Exists   bool   `json:"exists"`
	Text     string `json:"text"`
	Mark     string `json:"mark"`
	NoBackup bool   `json:"noBackup,omitempty"` // no .bak beside it: a file of the user's own
}

// ResourceRef names an extension, skill, prompt or theme that Pi loads for a
// folder, or with no Cwd for the user everywhere.
// Switched with no Kind, Path is one of the user's packages, for which the
// folder makes no choice of its own any more.
type ResourceRef struct {
	Cwd  string `json:"cwd,omitempty"`
	Kind string `json:"kind,omitempty"`
	Path string `json:"path,omitempty"`
	On   bool   `json:"on,omitempty"`
}

// DataBackup is where a copy of Pi's own folder was put.
type DataBackup struct {
	Path  string `json:"path"`
	Bytes int64  `json:"bytes"`
}

// BundleRead asks for a file or a folder as a whole; Brief leaves out what
// is in the files.
type BundleRead struct {
	Root  string `json:"root"`
	Brief bool   `json:"brief,omitempty"`
}

// Bundle is such a whole. Mark is alike for what is alike.
type Bundle struct {
	Root   string       `json:"root"`
	Exists bool         `json:"exists"`
	Mark   string       `json:"mark"`
	Files  []BundleFile `json:"files"`
}

// BundleFile has a name from the root on, with slashes; "." is the root.
type BundleFile struct {
	Name string `json:"name"`
	Data []byte `json:"data,omitempty"`
	Runs bool   `json:"runs,omitempty"`
}

// ModelProbe asks a server at URL for its models. Key is as in models.json.
type ModelProbe struct {
	URL string `json:"url"`
	Key string `json:"key,omitempty"`
}

// PiLatest is the newest Pi there is.
type PiLatest struct {
	Version string `json:"version"`
}

// AgentImport asks for the agent's data, or Mate's, of Pi Desktop from before this app.
type AgentImport struct {
	Look bool `json:"look"` // only count what there is
}

// MovePack asks for a conversation as a file for another computer, or with
// move.plan for what could be in it.
type MovePack struct {
	Path        string `json:"path"`
	Content     string `json:"content"` // of its folder: all, text (files), or none
	FullHistory bool   `json:"fullHistory"`
	Password    string `json:"password,omitempty"`
}

// MovePacked is the file that was made; move.read gives what is in it.
type MovePacked struct {
	ID      string          `json:"id"`
	Size    int64           `json:"size"`
	Name    string          `json:"name"`
	Summary json.RawMessage `json:"summary"` // agentkit's SessionBundleSummary
}

// MovePiece is a part of such a file. One without data is after its end.
type MovePiece struct {
	ID     string `json:"id"`
	Offset int64  `json:"offset"`
	Data   []byte `json:"data"`
}

// MoveUnpack asks what is in a file, or with move.unpack to put it in the
// folder To and its conversation among those of a workspace.
type MoveUnpack struct {
	ID       string `json:"id"`
	Password string `json:"password,omitempty"`
	To       string `json:"to,omitempty"`
	Space    string `json:"space,omitempty"`
}

// MateImported is how much was missing here and copied.
type MateImported struct {
	Path    string `json:"path"`
	Exists  bool   `json:"exists"`
	Duties  int    `json:"duties"`
	Inbox   int    `json:"inbox"`
	Runs    int    `json:"runs"`
	Lines   int    `json:"lines"` // of the conversation
	Skills  int    `json:"skills"`
	Servers int    `json:"servers"`
}

// AgentImported is how much was missing here and copied.
type AgentImported struct {
	Path          string `json:"path"`
	Exists        bool   `json:"exists"`
	Conversations int    `json:"conversations"`
	Knowledge     int    `json:"knowledge"`
	Skills        int    `json:"skills"`
	Schedules     int    `json:"schedules"`
	Rules         int    `json:"rules"`
	Servers       int    `json:"servers"`
}

// AgentTask is work that the agent ended by itself, or that another agent
// asks for. What Mate has to say comes as one too, with its Text.
type AgentTask struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Status string `json:"status"` // done, failed, waiting (to be allowed), mate
	Text   string `json:"text,omitempty"`
}

// AgentCall is a function of agentkit's app-api.ts and its arguments; for
// Mate, one that its runner has (agentkit/runner/src/serve.ts).
type AgentCall struct {
	Name string          `json:"name"`
	Args json.RawMessage `json:"args,omitempty"`
}

// LoginStart signs in to a provider: Type is oauth (an account) or api_key.
type LoginStart struct {
	Provider string `json:"provider"`
	Type     string `json:"type,omitempty"`
}

type LoginRef struct {
	ID string `json:"id"`
}

type LoginRead struct {
	ID    string `json:"id"`
	After int    `json:"after"`
}

// LoginOutput is what a sign-in said after a place: the lines of
// internal/hostd/pi-helper.mjs.
type LoginOutput struct {
	Said  []json.RawMessage `json:"said"`
	Next  int               `json:"next"`
	Ended bool              `json:"ended"`
}

type LoginAnswer struct {
	ID       string `json:"id"`
	Question int    `json:"question"`
	Value    string `json:"value"`
}

type TerminalOpen struct {
	Cwd  string `json:"cwd"`
	Kind string `json:"kind"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
	// Args are for Pi, of the kind "package": install, remove or update, and which.
	Args []string `json:"args,omitempty"`
}

type TerminalRead struct {
	ID    string `json:"id"`
	After int64  `json:"after"`
}

type TerminalOutput struct {
	Data []byte `json:"data"`
	Next int64  `json:"next"` // where the next read goes on
	// Cut: what was asked for is no longer kept; Data begins later.
	Cut      bool `json:"cut"`
	Ended    bool `json:"ended"`
	ExitCode int  `json:"exitCode"`
}

type TerminalWrite struct {
	ID   string `json:"id"`
	Data string `json:"data"`
}

type TerminalResize struct {
	ID   string `json:"id"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
}
