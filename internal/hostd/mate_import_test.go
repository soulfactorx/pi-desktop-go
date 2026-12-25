package hostd

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestImportMate(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv(HomeEnv, filepath.Join(home, "new", "h"))
	m := mate{home: mateHome()}
	run := func(look bool) protocol.MateImported {
		t.Helper()
		r, err := m.copyOld(look)
		if err != nil {
			t.Fatal(err)
		}
		return r.(protocol.MateImported)
	}
	if run(false).Exists {
		t.Fatal("found where nothing is")
	}
	old := filepath.Join(home, ".pi-desktop-mate")
	quoted, _ := json.Marshal(filepath.Join(old, "sessions", "s.jsonl"))
	files := map[string]string{
		"duties/d1.json":    `{"id":"d1","enabled":true,"trigger":{"kind":"daily"},"createdAt":1766697380123}`,
		"duties/d2.json":    `{"id":"d2","name":"old","enabled":true}`,
		"runs/r1.json":      `{"id":"r1","status":"done","sessionFile":` + string(quoted) + `}`,
		"runs/r2.json":      `{"id":"r2","status":"running"}`,
		"sessions/s.jsonl":  "{}",
		"inbox.jsonl":       `{"id":"plain"}` + "\n" + `{"id":"waits","change":{"worktree":"x"}}` + "\n" + `{"id":"applied","change":{"worktree":"x"}}` + "\n",
		"inbox-state.json":  `{"applied":{"status":"applied","at":1}}`,
		"chat.jsonl":        `{"id":"q1","kind":"question"}` + "\n" + `{"id":"a1","answerTo":"q1"}` + "\n" + `{"id":"q2","kind":"question"}` + "\n",
		"skills/s/SKILL.md": "old",
		"mcp.json":          `{"mcpServers":{"exa":{"url":"old"}}}`,
		"config.json":       `{"observe":{"enabled":true},"power":{"pcControl":true}}`,
		"remote.json":       `{"chatId":7}`,
	}
	for name, text := range files {
		place(t, filepath.Join(old, name), text)
	}
	place(t, filepath.Join(m.home, "duties", "d2.json"), `{"id":"d2","name":"new"}`)
	place(t, filepath.Join(m.home, "chat.jsonl"), `{"id":"now"}`+"\n")

	want := protocol.MateImported{Path: old, Exists: true, Duties: 1, Runs: 1, Inbox: 2, Lines: 2, Skills: 1, Servers: 1}
	if r := run(true); r != want {
		t.Errorf("%+v", r)
	}
	if _, err := os.Stat(filepath.Join(m.home, "skills")); err == nil {
		t.Error("looking copied")
	}
	if r := run(false); r != want {
		t.Errorf("%+v", r)
	}
	if m.needed() {
		t.Error("what was copied runs by itself")
	}
	for name, want := range map[string]string{
		"duties/d1.json": "1766697380123", "duties/d2.json": "new", "inbox.jsonl": "applied", "inbox-state.json": "applied",
		"chat.jsonl": `{"id":"a1","answerTo":"q1"}` + "\n" + `{"id":"now"}`, "sessions/s.jsonl": "{}", "mcp.json": "old",
	} {
		if b, _ := os.ReadFile(filepath.Join(m.home, name)); !strings.Contains(string(b), want) {
			t.Errorf("%s: %s", name, b)
		}
	}
	var r1 struct{ SessionFile string }
	readJSON(filepath.Join(m.home, "runs", "r1.json"), &r1)
	if r1.SessionFile != filepath.Join(m.home, "sessions", "s.jsonl") {
		t.Error("a run points to the other app's file: ", r1.SessionFile)
	}
	for _, name := range []string{"runs/r2.json", "config.json", "remote.json"} {
		if _, err := os.Stat(filepath.Join(m.home, name)); err == nil {
			t.Error("copied: ", name)
		}
	}
	if r := run(false); r != (protocol.MateImported{Path: old, Exists: true}) {
		t.Errorf("again: %+v", r)
	}
	for name, text := range files {
		if b, _ := os.ReadFile(filepath.Join(old, name)); string(b) != text {
			t.Errorf("the original changed: %s: %s", name, b)
		}
	}
}
