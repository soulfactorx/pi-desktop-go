// Package app is what the UI can do. The desktop's windows call the methods
// of App through Wails, browsers through internal/webserver; nothing else of
// the program is open to a page.
package app

import (
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostbin"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
	"github.com/soulfactorx/pi-desktop-go/internal/push"
	"github.com/soulfactorx/pi-desktop-go/internal/update"
)

// App holds the hosts. Every exported method is callable from a page: what
// isn't for pages is a function of this package.
type App struct {
	local   *hosts.Host
	others  others       // the machines the user added, and Windows' own Linux
	asked   atomic.Int64 // when a page last asked for the sessions, see Looking
	seen    atomic.Int64 // the same, but for Hidden
	push    *push.Center
	starter Starter
	door    Door                               // nil where it can't be opened to other devices
	updater *update.Updater                    // nil where the program doesn't update itself
	show    atomic.Pointer[func(Notice) error] // set where notices are shown without a browser
}

func New() *App {
	return &App{push: push.New(filepath.Join(hostd.Home(), "push.json")), local: hosts.New(func(bool) (*exec.Cmd, string, error) {
		path, build, err := hostbin.Path()
		if err != nil {
			return nil, "", err
		}
		return exec.Command(path, "connect"), build, nil
	})}
}

// Stop ends the connections; the daemons go on.
func Stop(a *App) {
	a.local.Close()
	a.others.close()
}

// FollowRequest is what a page asks to follow.
type FollowRequest struct {
	Host    string `json:"host"`
	Session string `json:"session"`
	After   int64  `json:"after"` // the last event the page has
}

// Follow sends a session's state and events to a page until ctx ends.
func Follow(ctx context.Context, a *App, r FollowRequest, send func(hosts.Batch) error) error {
	h, err := a.host(r.Host)
	if err != nil {
		return err
	}
	return h.Follow(ctx, r.Session, r.After, send)
}

// host finds a host by its id; "" is this machine.
func (a *App) host(name string) (*hosts.Host, error) {
	if name == "" || name == "local" {
		return a.local, nil
	}
	return a.others.get(name)
}

// ask calls a daemon. wait covers what is quick; opening and asking Pi have
// limits of their own in the daemon.
func ask[T any](a *App, host, method string, params any, wait time.Duration) (T, error) {
	var v T
	h, err := a.host(host)
	if err != nil {
		return v, err
	}
	ctx := context.Background()
	if wait > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, wait)
		defer cancel()
	}
	err = h.Call(ctx, method, params, &v)
	if errors.Is(err, context.DeadlineExceeded) {
		err = errors.New("호스트가 답하지 않습니다")
	}
	if what, on := worthNoting(method, params); what != "" {
		note(host, what, on, err)
	}
	return v, err
}

const quick = 30 * time.Second

func (a *App) HostInfo(host string) (protocol.HostInfo, error) {
	return ask[protocol.HostInfo](a, host, protocol.HostInfoMethod, nil, quick)
}

// HostLog is the end of what the daemon wrote down of its work.
func (a *App) HostLog(host string) (string, error) {
	return ask[string](a, host, protocol.HostLog, nil, quick)
}

// PiStatus tells whether Pi and Node are there.
func (a *App) PiStatus(host string) (protocol.PiStatus, error) {
	return ask[protocol.PiStatus](a, host, protocol.PiStatusMethod, nil, quick)
}

// PiLatest is the newest Pi there is.
func (a *App) PiLatest(host string) (protocol.PiLatest, error) {
	return ask[protocol.PiLatest](a, host, protocol.PiLatestMethod, nil, quick)
}

// Providers lists the providers Pi knows, and which it is signed in to.
func (a *App) Providers(host string) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.AuthProviders, nil, time.Minute)
}

// Logout removes what is stored for a provider.
func (a *App) Logout(host, provider string) error {
	_, err := ask[any](a, host, protocol.AuthLogout, protocol.LoginStart{Provider: provider}, time.Minute)
	return err
}

// PiModels lists the models that can be used, by who is signed in to where.
func (a *App) PiModels(host string) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.PiModelsMethod, nil, time.Minute)
}

// ProbeModels asks a server of the user's own for its models.
func (a *App) ProbeModels(host string, p protocol.ModelProbe) ([]string, error) {
	return ask[[]string](a, host, protocol.ModelProbeMethod, p, quick)
}

// ReadText and WriteText edit a text file, such as Pi's settings.
func (a *App) ReadText(host, path string) (protocol.TextFile, error) {
	return ask[protocol.TextFile](a, host, protocol.TextRead, protocol.TextFile{Path: path}, quick)
}

func (a *App) WriteText(host string, f protocol.TextFile) (protocol.TextFile, error) {
	return ask[protocol.TextFile](a, host, protocol.TextWrite, f, quick)
}

// Resources lists the extensions, skills, prompts, themes and packages Pi
// loads for a folder, or with none for the user everywhere.
func (a *App) Resources(host, cwd string) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.Resources, protocol.ResourceRef{Cwd: cwd}, time.Minute)
}

// SwitchResource turns one of them on or off.
func (a *App) SwitchResource(host string, r protocol.ResourceRef) error {
	_, err := ask[any](a, host, protocol.ResourceSwitch, r, time.Minute)
	return err
}

// RemoveResource moves one to the app's trash folder on that machine.
func (a *App) RemoveResource(host, path string) error {
	_, err := ask[any](a, host, protocol.ResourceRemove, protocol.ResourceRef{Path: path}, quick)
	return err
}

// ReadBundle and WriteBundle copy one between machines.
func (a *App) ReadBundle(host string, p protocol.BundleRead) (protocol.Bundle, error) {
	return ask[protocol.Bundle](a, host, protocol.BundleReadMethod, p, time.Minute)
}

func (a *App) WriteBundle(host string, b protocol.Bundle) error {
	_, err := ask[any](a, host, protocol.BundleWriteMethod, b, time.Minute)
	return err
}

// BackUp keeps all of Pi's own folder on a machine in one file there.
func (a *App) BackUp(host string) (protocol.DataBackup, error) {
	return ask[protocol.DataBackup](a, host, protocol.DataBackupMethod, struct{}{}, 15*time.Minute)
}

// AgentCall reads and changes what the agent keeps: its knowledge, rules,
// schedules and tasks (agentkit/kit/src/app-api.ts).
func (a *App) AgentCall(host string, p protocol.AgentCall) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.AgentCallMethod, p, 2*time.Minute)
}

// MateCall reads and changes what Mate has: its duties, inbox, conversation
// and settings. Installing a package may take long.
func (a *App) MateCall(host string, p protocol.AgentCall) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.MateCallMethod, p, 15*time.Minute)
}

// AgentImport copies the agent's data of Pi Desktop from before this app, or
// with look only counts what there is.
func (a *App) AgentImport(host string, look bool) (protocol.AgentImported, error) {
	return ask[protocol.AgentImported](a, host, protocol.AgentImportMethod, protocol.AgentImport{Look: look}, 5*time.Minute)
}

// MateImport does the same for Mate's data.
func (a *App) MateImport(host string, look bool) (protocol.MateImported, error) {
	return ask[protocol.MateImported](a, host, protocol.MateImportMethod, protocol.AgentImport{Look: look}, 5*time.Minute)
}

// StartLogin begins signing in to a provider: with an account (oauth) or a
// key (api_key). What it asks and tells comes with ReadLogin.
func (a *App) StartLogin(host, provider, kind string) (protocol.LoginRef, error) {
	return ask[protocol.LoginRef](a, host, protocol.LoginStartMethod, protocol.LoginStart{Provider: provider, Type: kind}, quick)
}

func (a *App) ReadLogin(host, id string, after int) (protocol.LoginOutput, error) {
	return ask[protocol.LoginOutput](a, host, protocol.LoginReadMethod, protocol.LoginRead{ID: id, After: after}, time.Minute)
}

func (a *App) AnswerLogin(host, id string, question int, value string) error {
	_, err := ask[any](a, host, protocol.LoginAnswerMethod, protocol.LoginAnswer{ID: id, Question: question, Value: value}, quick)
	return err
}

func (a *App) CancelLogin(host, id string) error {
	_, err := ask[any](a, host, protocol.LoginCancelMethod, protocol.LoginRef{ID: id}, quick)
	return err
}

// SessionsOf are the open conversations of one machine.
type SessionsOf struct {
	Host     string                    `json:"host"`
	Sessions []protocol.SessionSummary `json:"sessions"`
}

// Everywhere lists the open conversations of this machine and of each other
// one that is connected to; it connects to none.
func (a *App) Everywhere() []SessionsOf {
	list := []SessionsOf{}
	for _, host := range append([]string{"local"}, a.others.connected()...) {
		sessions, err := ask[[]protocol.SessionSummary](a, host, protocol.SessionList, nil, 5*time.Second)
		if err == nil {
			list = append(list, SessionsOf{host, sessions})
		}
	}
	return list
}

func (a *App) Sessions(host string) ([]protocol.SessionSummary, error) {
	now := time.Now().UnixMilli()
	a.asked.Store(now)
	a.seen.Store(now)
	return ask[[]protocol.SessionSummary](a, host, protocol.SessionList, nil, quick)
}

// OpenRequest is what a page may choose about a session. The daemon's other
// choices (another program for Pi, its environment and arguments) are not
// for pages.
type OpenRequest struct {
	Cwd         string `json:"cwd"`
	SessionFile string `json:"sessionFile"`
	ForkFrom    string `json:"forkFrom"` // a conversation's file to go on with in Cwd, as a new one
	Trust       string `json:"trust"`    // yes, no, or "" for Pi's own rule
	Space       string `json:"space"`    // agent, or "" for Pi as it is
}

func (a *App) OpenSession(host string, r OpenRequest) (protocol.SessionSummary, error) {
	v, err := ask[protocol.OpenResult](a, host, protocol.SessionOpen,
		protocol.OpenParams{Cwd: r.Cwd, SessionFile: r.SessionFile, ForkFrom: r.ForkFrom, Trust: r.Trust, Space: r.Space}, 0)
	if err == nil && v.Session.Space != r.Space {
		// A daemon from before the agent opened a Pi that asks for nothing.
		if err := a.CloseSession(host, v.Session.SessionID); err != nil {
			return protocol.SessionSummary{}, err
		}
		return protocol.SessionSummary{}, errors.New("Agent를 쓰려면 앱을 업데이트하기 전부터 돌던 데몬을 먼저 다시 시작하세요")
	}
	return v.Session, err
}

// Send gives Pi a command and answers with Pi's response, as it is.
func (a *App) Send(host, session string, command map[string]json.RawMessage) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.SessionSend, protocol.SendParams{SessionID: session, Command: command}, 0)
}

// Answer answers a question of one of Pi's extensions.
func (a *App) Answer(host, session string, answer map[string]json.RawMessage) error {
	c := map[string]json.RawMessage{}
	for k, v := range answer {
		c[k] = v
	}
	c["type"] = json.RawMessage(`"extension_ui_response"`)
	_, err := ask[any](a, host, protocol.SessionSend, protocol.SendParams{SessionID: session, Command: c, NoResponse: true}, quick)
	return err
}

// ClaimWriter takes over a session another app has been writing to.
func (a *App) ClaimWriter(host, session string) error {
	_, err := ask[any](a, host, protocol.SessionClaimWriter, protocol.SessionRef{SessionID: session}, quick)
	return err
}

// CloseSession ends the session's Pi. The conversation's file stays.
func (a *App) CloseSession(host, session string) error {
	_, err := ask[any](a, host, protocol.SessionClose, protocol.SessionRef{SessionID: session}, quick)
	return err
}

func (a *App) ListDir(host, path string) (protocol.ListDirResult, error) {
	return ask[protocol.ListDirResult](a, host, protocol.FsListDir, protocol.ListDirParams{Path: path}, quick)
}

// History lists the conversations Pi has saved, the latest first.
func (a *App) History(host, space string) ([]protocol.StoredSession, error) {
	return ask[[]protocol.StoredSession](a, host, protocol.SessionHistory, protocol.HistoryParams{Limit: 500, Space: space}, time.Minute)
}

// MakeDir makes a folder and lists what is in it.
func (a *App) MakeDir(host, path string) (protocol.ListDirResult, error) {
	return ask[protocol.ListDirResult](a, host, protocol.FsMakeDir, protocol.ListDirParams{Path: path}, quick)
}

// ChangeStored names, puts aside or throws away a saved conversation, or
// takes one back.
func (a *App) ChangeStored(host string, p protocol.StoredChange) error {
	_, err := ask[any](a, host, protocol.StoredChangeMethod, p, time.Minute)
	return err
}

// Trash lists the conversations that were thrown away.
func (a *App) Trash(host string) ([]protocol.TrashedSession, error) {
	return ask[[]protocol.TrashedSession](a, host, protocol.StoredTrash, nil, time.Minute)
}

// ExportPage makes a web page of a conversation, for MoveRead and MoveSave.
func (a *App) ExportPage(host, session string) (protocol.MovePacked, error) {
	return ask[protocol.MovePacked](a, host, protocol.SessionExport, protocol.SessionRef{SessionID: session}, 5*time.Minute)
}

// Prune takes a part of a conversation away. As it was, it is in the trash.
func (a *App) Prune(host, session string, remove protocol.PruneRemove) (protocol.PruneResult, error) {
	return ask[protocol.PruneResult](a, host, protocol.SessionPrune, protocol.PruneParams{SessionID: session, Remove: remove}, 5*time.Minute)
}

// OutsideSeen lets the user go on with a conversation another program wrote to.
func (a *App) OutsideSeen(host, session string) error {
	_, err := ask[any](a, host, protocol.SessionOutsideSeen, protocol.SessionRef{SessionID: session}, quick)
	return err
}

// SearchFiles finds files under a folder, for @ in the composer.
func (a *App) SearchFiles(host, cwd, query string) (protocol.SearchResult, error) {
	return ask[protocol.SearchResult](a, host, protocol.FsSearch, protocol.SearchParams{Cwd: cwd, Query: query}, quick)
}

// Trust tells whether Pi may load what a project's folder brings.
func (a *App) Trust(host, cwd string) (protocol.ProjectTrust, error) {
	return ask[protocol.ProjectTrust](a, host, protocol.TrustGet, protocol.TrustSetParams{Cwd: cwd}, quick)
}

func (a *App) SetTrust(host, cwd string, trusted bool) (protocol.ProjectTrust, error) {
	return ask[protocol.ProjectTrust](a, host, protocol.TrustSet, protocol.TrustSetParams{Cwd: cwd, Decision: &trusted}, quick)
}

// HostOutdated tells that the daemon is still the one from before the app
// was updated: it holds conversations, and those would end with it.
func (a *App) HostOutdated(host string) (bool, error) {
	h, err := a.host(host)
	if err != nil {
		return false, err
	}
	return h.Outdated(context.Background())
}

// RestartHost ends the daemon with all it runs and starts the app's own.
func (a *App) RestartHost(host string) error {
	h, err := a.host(host)
	if err != nil {
		return err
	}
	err = h.Restart(context.Background())
	note(host, "데몬 다시 시작", "", err)
	return err
}

// Terminals lists the open terminals.
func (a *App) Terminals(host string) ([]protocol.Terminal, error) {
	return ask[[]protocol.Terminal](a, host, protocol.TerminalList, nil, quick)
}

// OpenTerminal starts a shell, or Pi's own screen, in a folder.
func (a *App) OpenTerminal(host string, r protocol.TerminalOpen) (protocol.Terminal, error) {
	return ask[protocol.Terminal](a, host, protocol.TerminalOpenMethod, r, quick)
}

// ReadTerminal gives what a terminal printed after a place. When that is
// nothing yet it waits a while for more.
func (a *App) ReadTerminal(host, id string, after int64) (protocol.TerminalOutput, error) {
	return ask[protocol.TerminalOutput](a, host, protocol.TerminalReadMethod, protocol.TerminalRead{ID: id, After: after}, time.Minute)
}

func (a *App) WriteTerminal(host, id, data string) error {
	_, err := ask[any](a, host, protocol.TerminalWriteMethod, protocol.TerminalWrite{ID: id, Data: data}, quick)
	return err
}

func (a *App) ResizeTerminal(host, id string, cols, rows int) error {
	_, err := ask[any](a, host, protocol.TerminalResizeMethod, protocol.TerminalResize{ID: id, Cols: cols, Rows: rows}, quick)
	return err
}

func (a *App) CloseTerminal(host, id string) error {
	_, err := ask[any](a, host, protocol.TerminalClose, protocol.TerminalRead{ID: id}, quick)
	return err
}
