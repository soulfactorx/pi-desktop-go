package hostd

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func place(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	// As the extensions do: nobody reads half a file.
	if err := os.WriteFile(path+".tmp", []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	// Windows lets nobody replace what is just being read.
	eventually(t, "can't write "+path, func() bool { return os.Rename(path+".tmp", path) == nil })
}

func eventually(t *testing.T, what string, is func() bool) {
	t.Helper()
	for range 500 {
		if is() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal(what)
}

func TestScheduler(t *testing.T) {
	t.Setenv("PI_DESKTOP_TEND_MS", "30")
	a := startTestDaemon(t)()
	time.Sleep(200 * time.Millisecond)
	started := filepath.Join(agentHome(), "scheduler", "started")
	if _, err := os.Stat(started); err == nil {
		t.Fatal("it runs with nothing planned")
	}
	place(t, filepath.Join(agentData(), "schedules.json"), `{"schedules":[{"enabled":true,"nextRun":"2030-01-01T00:00:00Z"}]}`)
	eventually(t, "it doesn't start", func() bool { b, _ := os.ReadFile(started); return strings.Contains(string(b), "schedule") })

	var list []protocol.SessionSummary
	a.must(protocol.SessionList, nil, &list)
	if len(list) != 0 {
		t.Errorf("it is among the conversations: %v", list)
	}

	tasks := filepath.Join(agentData(), "tasks")
	place(t, filepath.Join(tasks, "a.json"), `{"id":"a","title":"아침 정리","origin":"schedule","status":"done"}`)
	place(t, filepath.Join(tasks, "b.json"), `{"id":"b","title":"맡긴 일","origin":"delegate","status":"done"}`)
	eventually(t, "the task isn't told of", func() bool {
		var told []protocol.AgentTask
		a.must(protocol.AgentTasksMethod, nil, &told)
		return len(told) == 1 && told[0] == protocol.AgentTask{ID: "a", Title: "아침 정리", Status: "done"}
	})
}

func TestNeedsScheduler(t *testing.T) {
	t.Setenv(HomeEnv, filepath.Join(t.TempDir(), "h"))
	plan := filepath.Join(agentData(), "schedules.json")
	for _, c := range []struct {
		path, text string
		want       bool
	}{
		{plan, `{"schedules":[{"enabled":false,"nextRun":"2030-01-01T00:00:00Z"},{"enabled":true}]}`, false},
		{plan, `{"schedules":[{"enabled":true,"nextRun":"2030-01-01T00:00:00Z"}]}`, true},
		{plan, `{`, false},
		{filepath.Join(agentData(), "peers", "settings.json"), `{"enabled":true}`, true},
	} {
		place(t, c.path, c.text)
		if got := needsScheduler(); got != c.want {
			t.Errorf("%s: %v", c.text, got)
		}
	}
}
