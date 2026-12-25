package hostd

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestHistory(t *testing.T) {
	agent, project := t.TempDir(), t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agent)
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", "")
	file := filepath.Join(agent, "sessions", folderKey(project), "1_a.jsonl")
	head := `{"type":"session","version":3,"id":"a","timestamp":"2026-12-01T00:00:00.000Z","cwd":` + string(rawJSON(project)) + "}\n"
	body := `{"type":"message","message":{"role":"system","content":"","timestamp":9999999999999}}
{"type":"message","message":{"role":"user","content":[{"type":"image"},{"type":"text","text":"안녕"}],"timestamp":1796083201000}}
{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"네"}],"timestamp":1796083202000}}
{"type":"session_info","name":" 인사 "}
`
	write(t, file, head+body+`{"type":"mess`) // Pi is writing the last line
	write(t, filepath.Join(agent, "sessions", "--x--", "bad.jsonl"), "not json\n")
	write(t, filepath.Join(agent, "sessions", "--gone--", "2_b.jsonl"), `{"type":"session","id":"b","timestamp":"2026-12-02T00:00:00.000Z","cwd":"/no/such","parentSession":"/p.jsonl"}`+"\n")

	var h history
	all := h.list(protocol.HistoryParams{})
	if len(all) != 2 || all[1].ID != "a" && all[0].ID != "a" {
		t.Fatalf("%+v", all)
	}
	got := h.list(protocol.HistoryParams{Cwd: project})
	want := protocol.StoredSession{Path: file, ID: "a", Cwd: project, Name: "인사", Created: 1796083200000, Modified: 1796083202000, MessageCount: 3, FirstMessage: "안녕"}
	if len(got) != 1 || got[0] != want {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
	for _, s := range all {
		if s.ID == "b" && (!s.CwdMissing || s.ParentSessionPath != "/p.jsonl" || s.FirstMessage != "(no messages)") {
			t.Fatalf("%+v", s)
		}
	}
	// A renamed one is read again.
	write(t, file, head+body+`{"type":"session_info","name":""}`+"\n")
	if got := h.list(protocol.HistoryParams{Cwd: project}); got[0].Name != "" {
		t.Fatalf("%+v", got)
	}
}

func TestSearch(t *testing.T) {
	d := t.TempDir()
	for _, f := range []string{"src/app/main.go", "src/main_test.go", "main.go", "docs/한글 문서.md", "node_modules/main.go", "a.log"} {
		write(t, filepath.Join(d, filepath.FromSlash(f)), "")
	}
	find := func(q string) string {
		var s search
		r, err := s.find(protocol.SearchParams{Cwd: d, Query: q})
		if err != nil {
			t.Fatal(err)
		}
		return strings.Join(r.(protocol.SearchResult).Files, " ")
	}
	check := func(q, want string) {
		t.Helper()
		if got := find(q); got != want {
			t.Errorf("%q: %q, want %q", q, got, want)
		}
	}
	check("main.go", "main.go src/app/main.go src/main_test.go")
	check("main", "main.go src/app/main.go src/main_test.go")
	check("한글", "docs/한글 문서.md")
	check("scan", "src/app/main.go src/main_test.go")
	check("", "src/ a.log docs/ main.go src/app/ src/main_test.go docs/한글 문서.md src/app/main.go")
	if _, err := exec.LookPath("git"); err != nil {
		return
	}
	write(t, filepath.Join(d, ".gitignore"), "*.log\nnode_modules\n")
	if out, err := exec.Command("git", "-C", d, "init", "-q").CombinedOutput(); err != nil {
		t.Fatal(string(out))
	}
	check("log", "")
	check("문서", "docs/한글 문서.md")
}

func TestTrust(t *testing.T) {
	agent, project := t.TempDir(), realPath(t.TempDir())
	t.Setenv("PI_CODING_AGENT_DIR", agent)
	is := func(cwd, want string) {
		t.Helper()
		v, err := projectTrust(cwd)
		if err != nil || v.(protocol.ProjectTrust).Effective != want {
			t.Fatalf("%+v %v, want %s", v, err, want)
		}
	}
	is(project, "trusted") // nothing to load
	write(t, filepath.Join(project, ".pi", "mcp.json"), "{}")
	is(project, "ask")
	yes, no := true, false
	for _, c := range []struct {
		decision *bool
		want     string
	}{{&yes, "trusted"}, {&no, "untrusted"}, {nil, "ask"}} {
		if _, err := setProjectTrust(project, c.decision); err != nil {
			t.Fatal(err)
		}
		is(project, c.want)
	}
	// A folder above decides, unless a nearer one does.
	write(t, filepath.Join(project, "sub", ".pi", "settings.json"), "{}")
	if _, err := setProjectTrust(project, &yes); err != nil {
		t.Fatal(err)
	}
	is(filepath.Join(project, "sub"), "trusted")
	write(t, filepath.Join(agent, "settings.json"), `{"defaultProjectTrust":"never"}`)
	is(project, "trusted")
	if _, err := setProjectTrust(project, nil); err != nil {
		t.Fatal(err)
	}
	is(project, "untrusted")
	if _, err := os.Stat(trustPath() + ".lock"); err == nil {
		t.Fatal("the lock was left")
	}
	write(t, trustPath(), "broken")
	if _, err := setProjectTrust(project, &yes); err == nil {
		t.Fatal("wrote over a file it can't read")
	}
}

func TestTerminal(t *testing.T) {
	ended := make(chan bool, 1)
	ts := terminals{ended: func() { ended <- true }}
	v, err := ts.open(protocol.TerminalOpen{Cwd: t.TempDir(), Kind: "shell", Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	term, _ := ts.get(v.(protocol.Terminal).ID)
	defer term.stop()
	seen, at := "", int64(0)
	until := func(what string) protocol.TerminalOutput {
		t.Helper()
		for end := time.Now().Add(20 * time.Second); time.Now().Before(end); {
			o := term.readFrom(at)
			at = o.Next
			seen += string(o.Data)
			// The console of Windows asks where the cursor is and waits.
			if strings.Contains(string(o.Data), "\x1b[6n") {
				_, _ = term.pty.Write([]byte("\x1b[1;1R"))
			}
			if o.Ended || what != "" && strings.Contains(seen, what) {
				return o
			}
		}
		t.Fatalf("no %q in %q", what, seen)
		return protocol.TerminalOutput{}
	}
	enter := "\r"
	_, _ = term.pty.Write([]byte("echo a$((40+2))b" + enter))
	if runtime.GOOS == "windows" { // the shell is PowerShell
		_, _ = term.pty.Write([]byte("echo a$(40+2)b" + enter))
	}
	until("a42b")
	if ts.count() != 1 {
		t.Fatal("not counted")
	}
	_, _ = term.pty.Write([]byte("exit 3" + enter))
	if o := until(""); !o.Ended || o.ExitCode != 3 {
		t.Fatalf("%+v", o)
	}
	<-ended
	if ts.count() != 0 {
		t.Fatal("still counted")
	}
	// From the beginning, as a page opened later reads it.
	if o := term.readFrom(0); !strings.Contains(string(o.Data), "a42b") {
		t.Fatalf("%q", o.Data)
	}
}

func TestTerminalCloses(t *testing.T) {
	ts := terminals{ended: func() {}}
	v, err := ts.open(protocol.TerminalOpen{Cwd: t.TempDir(), Kind: "shell"})
	if err != nil {
		t.Fatal(err)
	}
	id := v.(protocol.Terminal).ID
	term, _ := ts.get(id)
	ts.close(id)
	for range 100 {
		if o := term.readFrom(1 << 40); o.Ended {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("it goes on")
}

func TestTerminalLocale(t *testing.T) {
	for _, c := range []struct{ goos, has, want string }{
		{"linux", "A=b", "LC_CTYPE=C.UTF-8"},
		{"darwin", "LANG=", "LC_CTYPE=UTF-8"},
		{"linux", "LANG=ko_KR.UTF-8", "LANG=ko_KR.UTF-8"},
		{"windows", "A=b", "A=b"},
	} {
		if got := withLocale([]string{c.has}, c.goos); got[len(got)-1] != c.want {
			t.Errorf("%s with %s: %v", c.goos, c.has, got)
		}
	}
}
