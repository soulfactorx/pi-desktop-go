package hostd

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// A fake Pi in Node's place: what findNode finds is a Node, so these tests
// need one; without it they are skipped.
const fakePi = `
let n = 0;
if (process.env.PI_DESKTOP_AGENT_SCHEDULER) require("fs").writeFileSync("started", process.argv.join("\n"));
const out = (r) => process.stdout.write(JSON.stringify(r) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const messages = [];
async function handle(c) {
  const answer = (data) => out({ id: c.id, type: "response", command: c.type, success: true, data });
  if (c.type === "get_state") return answer({ sessionFile: "/fake/s.jsonl" });
  if (c.type === "get_messages") return answer({ messages });
  if (c.type === "die") process.exit(3);
  if (c.type === "ask") { out({ type: "extension_ui_request", id: "q1", method: "confirm" }); return answer(); }
  if (c.type !== "prompt") return out({ id: c.id, type: "response", command: c.type, success: false, error: "no" });
  answer();
  out({ type: "agent_start" });
  out({ type: "message_start", message: { role: "assistant", content: [] } });
  for (let i = 0; i < 40; i++) {
    out({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "가\u2028" + i } });
    await sleep(5);
  }
  messages.push({ role: "assistant", content: [{ type: "text", text: "all" }] });
  out({ type: "message_end", message: messages.at(-1) });
  out({ type: "agent_settled" });
}
require("readline").createInterface({ input: process.stdin }).on("line", (l) => handle(JSON.parse(l))).on("close", () => process.exit(0));
`

type app struct {
	*protocol.Peer
	t      *testing.T
	events chan protocol.EventNotice
	other  chan string
}

// joinDaemon starts a daemon in this process and joins it.
func startTestDaemon(t *testing.T) func() *app {
	t.Helper()
	home := t.TempDir()
	if len(home) > 80 { // a socket's path may have 104 characters
		home, _ = os.MkdirTemp("", "pdg")
		t.Cleanup(func() { os.RemoveAll(home) })
	}
	t.Setenv(HomeEnv, home)
	cli := filepath.Join(home, "fake-pi.cjs")
	if err := os.WriteFile(cli, []byte(fakePi), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PI_DESKTOP_PI_CLI", cli)
	if _, err := findNode(nil); err != nil {
		t.Skip("no Node here: ", err)
	}
	ended := make(chan error, 1)
	go func() { ended <- RunDaemon() }()
	join := func() *app {
		t.Helper()
		var c net.Conn
		var err error
		for range 100 {
			if c, err = dial(); err == nil {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		if err != nil {
			t.Fatal(err)
		}
		if err := clientHandshake(c, readToken); err != nil {
			t.Fatal(err)
		}
		a := &app{Peer: protocol.NewPeer(c), t: t, events: make(chan protocol.EventNotice, 10000), other: make(chan string, 100)}
		a.On(protocol.SessionEvent, func(p json.RawMessage) {
			var n protocol.EventNotice
			_ = json.Unmarshal(p, &n)
			a.events <- n
		})
		for _, m := range []string{protocol.SessionExit, protocol.SessionUIResolved, protocol.SessionWriterChanged} {
			a.On(m, func(p json.RawMessage) { a.other <- m + string(p) })
		}
		go a.Run()
		return a
	}
	first := join()
	t.Cleanup(func() {
		_ = first.Call(context.Background(), protocol.DaemonShutdown, nil, nil)
		select {
		case <-ended:
		case <-time.After(10 * time.Second):
			t.Error("the daemon didn't end")
		}
	})
	return join
}

func (a *app) call(method string, params, into any) error {
	a.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return a.Call(ctx, method, params, into)
}

func (a *app) must(method string, params, into any) {
	a.t.Helper()
	if err := a.call(method, params, into); err != nil {
		a.t.Fatalf("%s: %v", method, err)
	}
}

func (a *app) open() string {
	a.t.Helper()
	var r protocol.OpenResult
	a.must(protocol.SessionOpen, protocol.OpenParams{Cwd: a.t.TempDir()}, &r)
	return r.Session.SessionID
}

func (a *app) send(id, kind string) {
	a.t.Helper()
	a.must(protocol.SessionSend, map[string]any{"sessionId": id, "command": map[string]string{"type": kind}}, nil)
}

func (a *app) until(kind string) (all []protocol.EventNotice) {
	a.t.Helper()
	for {
		select {
		case e := <-a.events:
			all = append(all, e)
			if strings.Contains(string(e.Event), `"type":"`+kind+`"`) {
				return all
			}
		case <-time.After(10 * time.Second):
			a.t.Fatalf("no %s in %d events", kind, len(all))
		}
	}
}

func TestSnapshotAndEventsMeet(t *testing.T) {
	join := startTestDaemon(t)
	a := join()
	id := a.open()
	a.send(id, "prompt")
	time.Sleep(60 * time.Millisecond) // the answer is being written

	b := join()
	b.must(protocol.SessionAttach, protocol.AttachParams{SessionID: id}, nil)
	var s protocol.Snapshot
	b.must(protocol.SessionSnapshot, protocol.SessionRef{SessionID: id}, &s)
	if !s.Busy || string(s.Messages) != "[]" || s.Seq != 1 {
		t.Fatalf("mid-answer snapshot: %+v %s", s, s.Messages)
	}
	n := 0
	for _, e := range b.until("agent_settled") {
		if e.Seq > s.Seq && strings.Contains(string(e.Event), "text_delta") {
			var u struct {
				E struct{ Delta string } `json:"assistantMessageEvent"`
			}
			if _ = json.Unmarshal(e.Event, &u); u.E.Delta != "가\u2028"+fmt.Sprint(n) {
				t.Fatalf("delta %d is %s", n, e.Event)
			}
			n++
		}
	}
	if n != 40 {
		t.Fatalf("%d deltas", n)
	}
	b.must(protocol.SessionSnapshot, protocol.SessionRef{SessionID: id}, &s)
	if s.Busy || s.Seq != 44 || !strings.Contains(string(s.Messages), "all") {
		t.Fatalf("later snapshot: %+v %s", s, s.Messages)
	}
}

func TestPiEnds(t *testing.T) {
	a := startTestDaemon(t)()
	id := a.open()
	a.must(protocol.SessionAttach, protocol.AttachParams{SessionID: id}, nil)
	a.send(id, "ask")
	if err := a.call(protocol.SessionSend, map[string]any{"sessionId": id, "command": map[string]string{"type": "die"}}, nil); err == nil {
		t.Fatal("die was answered")
	}
	if got := <-a.other; !strings.HasPrefix(got, protocol.SessionUIResolved) {
		t.Fatal(got)
	}
	if got := <-a.other; !strings.HasPrefix(got, protocol.SessionExit) || !strings.Contains(got, `"exitCode":3`) {
		t.Fatal(got)
	}
	var list []protocol.SessionSummary
	a.must(protocol.SessionList, nil, &list)
	if len(list) != 1 || list[0].State != "exited" || list[0].PendingUI != 0 {
		t.Fatalf("%+v", list)
	}
	if err := a.call(protocol.SessionSend, map[string]any{"sessionId": id, "command": map[string]string{"type": "prompt"}}, nil); err == nil {
		t.Fatal("a dead Pi took a prompt")
	}
}

func TestStrangersAreTurnedAway(t *testing.T) {
	startTestDaemon(t)
	c, err := dial()
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if err := clientHandshake(c, func() (string, error) { return "wrong", nil }); err == nil {
		t.Fatal("let in with a wrong token")
	}
	if err := RunDaemon(); err != nil { // a second one gives way
		t.Fatal(err)
	}
}

func TestClientChecksDaemon(t *testing.T) {
	ours, theirs := net.Pipe()
	go func() { // knows how to greet, not the token
		_ = writeAuth(theirs, authLine{Auth: 1, Nonce: "n"})
		_, _ = readAuth(theirs)
		_ = writeAuth(theirs, authLine{Proof: "x"})
		_, _ = io.Copy(io.Discard, theirs)
	}()
	if err := clientHandshake(ours, func() (string, error) { return "secret", nil }); err == nil {
		t.Fatal("took a daemon that doesn't know the token")
	}
}

func TestJournal(t *testing.T) {
	j := journal{max: 3}
	if e, cut := j.since(0); e != nil || cut {
		t.Fatal("empty journal")
	}
	for range 10 {
		j.add(json.RawMessage("1"))
	}
	for _, c := range []struct {
		after int64
		n     int
		cut   bool
	}{{0, 3, true}, {6, 3, true}, {7, 3, false}, {9, 1, false}, {10, 0, false}, {99, 0, false}} {
		if e, cut := j.since(c.after); len(e) != c.n || cut != c.cut {
			t.Errorf("since %d: %d entries, truncated %v", c.after, len(e), cut)
		}
	}
}

func TestDiagnostics(t *testing.T) {
	got := diagnostics("noise\n\x1b[33mWarning: one\x1b[0m\n  more\r\nError: two\n")
	if len(got) != 2 || got[0] != [2]string{"warning", "one\n  more"} || got[1] != [2]string{"error", "two"} {
		t.Fatalf("%q", got)
	}
}

func TestNewEnough(t *testing.T) {
	for v, want := range map[string]bool{"v22.19.0": true, "v22.18.9": false, "v24.0.0": true, "v20.19.0": false} {
		if newEnough(v, ">=22.19.0") != want {
			t.Error(v)
		}
	}
}

func TestListDir(t *testing.T) {
	d := t.TempDir()
	for _, n := range []string{"b", "A", ".hidden"} {
		_ = os.Mkdir(filepath.Join(d, n), 0o700)
	}
	_ = os.WriteFile(filepath.Join(d, "file"), nil, 0o600)
	r, err := listDir(d)
	if err != nil || strings.Join(r.(protocol.ListDirResult).Dirs, " ") != ".hidden A b" {
		t.Fatal(r, err)
	}
}
