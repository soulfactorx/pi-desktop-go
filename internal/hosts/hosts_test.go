package hosts

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// This test program is the daemon's program too: TestMain runs it so when a
// Host starts it with "connect", and that one starts it with "daemon".
func TestMain(m *testing.M) {
	if len(os.Args) == 2 {
		switch os.Args[1] {
		case "daemon":
			_ = hostd.RunDaemon()
			return
		case "connect":
			_ = hostd.Connect(os.Stdin, os.Stdout)
			return
		}
	}
	os.Exit(m.Run())
}

const fakePi = `
const out = (r) => process.stdout.write(JSON.stringify(r) + "\n");
const messages = [];
let n = 0;
require("readline").createInterface({ input: process.stdin }).on("close", () => process.exit(0)).on("line", async (l) => {
  const c = JSON.parse(l);
  out({ id: c.id, type: "response", success: true, data: c.type === "get_messages" ? { messages } : {} });
  if (c.type !== "prompt") return;
  out({ type: "agent_start" });
  for (let i = 0; i < 300; i++) {
    const message = { role: "user", content: String(n++) };
    out({ type: "message_start", message });
    messages.push(message);
    out({ type: "message_end", message });
    await new Promise((r) => setTimeout(r, 3));
  }
  out({ type: "agent_settled" });
});
`

// follower keeps what a page would show: the messages, in their order.
type follower struct {
	mu        sync.Mutex
	texts     []string
	last      int64
	settled   bool
	snapshots int
	delay     time.Duration
}

func (f *follower) take(b Batch) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	type message struct{ Content string }
	if b.Snapshot != nil {
		var ms []message
		_ = json.Unmarshal(b.Snapshot.Messages, &ms)
		f.texts = nil
		for _, m := range ms {
			f.texts = append(f.texts, m.Content)
		}
		f.last, f.settled = b.Snapshot.Seq, !b.Snapshot.Busy
		f.snapshots++
	}
	for _, e := range b.Events {
		var v struct {
			Type    string
			Message message
		}
		_ = json.Unmarshal(e.Event, &v)
		switch v.Type {
		case "message_start":
			f.texts = append(f.texts, v.Message.Content)
		case "agent_start":
			f.settled = false
		case "agent_settled":
			f.settled = true
		}
		f.last = e.Seq
	}
	time.Sleep(f.delay)
	return nil
}

func (f *follower) check(t *testing.T, who string) {
	t.Helper()
	for end := time.Now().Add(15 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		f.mu.Lock()
		done, n := f.settled && len(f.texts) >= 300, len(f.texts)
		f.mu.Unlock()
		if done {
			break
		}
		if time.Now().After(end) {
			t.Fatalf("%s: only %d messages", who, n)
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.texts) != 300 {
		t.Fatalf("%s: %d messages", who, len(f.texts))
	}
	for i, s := range f.texts {
		if want := mustInt(i); s != want {
			t.Fatalf("%s: message %d is %s", who, i, s)
		}
	}
}

func mustInt(i int) string { b, _ := json.Marshal(i); return string(b) }

// endDaemon stops the daemon and waits for its end where that can be waited
// for: Windows can't delete a program that runs, and Go deletes this one next.
func endDaemon(t *testing.T, h *Host) {
	var status protocol.DaemonStatus
	if err := h.Call(context.Background(), protocol.DaemonStatusMethod, nil, &status); err != nil {
		t.Errorf("the daemon's status: %v", err)
		return
	}
	p, err := os.FindProcess(status.PID)
	_ = h.Call(context.Background(), protocol.DaemonShutdown, nil, nil)
	if err != nil {
		return
	}
	ended := make(chan struct{})
	go func() {
		_, _ = p.Wait() // elsewhere it returns at once: the daemon is no child of this one
		close(ended)
	}()
	select {
	case <-ended:
	case <-time.After(20 * time.Second):
		t.Error("the daemon goes on")
	}
}

func TestEveryFollowerHasEverything(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no Node here")
	}
	home, err := os.MkdirTemp("", "pdg") // short, for the socket's path
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(home)
	t.Setenv(hostd.HomeEnv, home)
	cli := filepath.Join(home, "pi.cjs")
	_ = os.WriteFile(cli, []byte(fakePi), 0o600)
	t.Setenv("PI_DESKTOP_PI_CLI", cli)
	exe, _ := os.Executable()
	h := New(func(bool) (*exec.Cmd, string, error) { return exec.Command(exe, "connect"), "", nil })
	defer h.Close()
	ctx := t.Context()
	defer endDaemon(t, h)

	var r protocol.OpenResult
	if err := h.Call(ctx, protocol.SessionOpen, protocol.OpenParams{Cwd: home}, &r); err != nil {
		t.Fatal(err)
	}
	id := r.Session.SessionID
	start := func(ctx context.Context, f *follower) {
		f.mu.Lock()
		after := f.last
		f.mu.Unlock()
		go h.Follow(ctx, id, after, f.take)
	}
	var early, slow, late, back follower
	slow.delay = 120 * time.Millisecond
	start(ctx, &early)
	start(ctx, &slow)
	away, leave := context.WithCancel(ctx)
	start(away, &back)
	if err := h.Call(ctx, protocol.SessionSend, map[string]any{"sessionId": id, "command": map[string]string{"type": "prompt"}}, nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond)
	leave() // a window closed
	start(ctx, &late)
	time.Sleep(200 * time.Millisecond)
	start(ctx, &back) // and opened again
	h.mu.Lock()
	peer := h.peer
	h.mu.Unlock()
	peer.Close() // the connection breaks

	early.check(t, "early")
	slow.check(t, "slow")
	late.check(t, "late")
	back.check(t, "back")
	if early.snapshots != 1 || back.snapshots != 1 {
		t.Errorf("snapshots: early %d, back %d", early.snapshots, back.snapshots)
	}
}
