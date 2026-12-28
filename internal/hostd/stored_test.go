package hostd

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestStored(t *testing.T) {
	t.Setenv("PI_DESKTOP_GO_HOME", t.TempDir())
	agent := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agent)
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", "")
	file := filepath.Join(agent, "sessions", "--x--", "1.jsonl")
	write(t, file, `{"type":"session","id":"s","cwd":"/x"}`+"\n"+`{"type":"message","id":"e1","message":{"role":"user","content":"안녕"}}`)
	d := &daemon{sessions: map[string]*session{}}
	do := func(p protocol.StoredChange) {
		t.Helper()
		if _, err := d.changeStored(p); err != nil {
			t.Fatal(err)
		}
	}

	do(protocol.StoredChange{What: "name", Path: file, Name: " 새\n이름 "})
	b, _ := os.ReadFile(file)
	if lines := strings.Split(strings.TrimSpace(string(b)), "\n"); len(lines) != 3 || !strings.Contains(lines[2], `"parentId":"e1"`) {
		t.Fatalf("%s", b)
	}
	do(protocol.StoredChange{What: "archive", Path: file})
	if got := d.history.list(protocol.HistoryParams{}); len(got) != 1 || got[0].Name != "새 이름" || !got[0].Archived || got[0].MessageCount != 1 {
		t.Fatalf("%+v", got)
	}

	do(protocol.StoredChange{What: "trash", Path: file})
	in := listTrash()
	if len(in) != 1 || in[0].Name != "새 이름" || len(d.history.list(protocol.HistoryParams{})) != 0 {
		t.Fatalf("%+v", in)
	}
	write(t, file, "another\n")
	if _, err := d.changeStored(protocol.StoredChange{What: "restore", ID: in[0].ID}); err == nil {
		t.Fatal("it wrote over a file")
	}
	os.Remove(file)
	do(protocol.StoredChange{What: "restore", ID: in[0].ID})
	if len(listTrash()) != 0 || len(d.history.list(protocol.HistoryParams{})) != 1 {
		t.Fatal("not restored")
	}

	d.sessions["a"] = &session{file: file}
	d.order = []string{"a"}
	if _, err := d.changeStored(protocol.StoredChange{What: "trash", Path: file}); err == nil {
		t.Fatal("it took an open one away")
	}
	d.sessions, d.order = nil, nil
	do(protocol.StoredChange{What: "trash", Path: file})
	do(protocol.StoredChange{What: "erase"})
	if left, _ := os.ReadDir(sessionTrash()); len(left) != 0 {
		t.Fatal(left)
	}
	for _, p := range []protocol.StoredChange{{What: "erase", ID: "../x.jsonl"}, {What: "trash", Path: filepath.Join(agent, "settings.json")}, {What: "?"}} {
		if _, err := d.changeStored(p); err == nil {
			t.Fatalf("%+v", p)
		}
	}
}

func TestPageName(t *testing.T) {
	for in, want := range map[string]string{"": "대화.html", "a/b: c?": "a b  c.html", "..": "대화.html"} {
		if got := pageName(in); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
}

func TestHasMessage(t *testing.T) {
	file := filepath.Join(t.TempDir(), "a")
	write(t, file, `{"type":"message"}`+"\n"+`{"type":"label"}`)
	if !hasMessage(file, 0, 10_000) || hasMessage(file, 19, 40) {
		t.Fatal()
	}
}
