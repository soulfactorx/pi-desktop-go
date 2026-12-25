package hostd

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestImportAgent(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv(HomeEnv, filepath.Join(home, "new", "h"))
	run := func(look bool) protocol.AgentImported {
		t.Helper()
		r, err := importAgent(look)
		if err != nil {
			t.Fatal(err)
		}
		return r.(protocol.AgentImported)
	}
	if run(false).Exists {
		t.Fatal("found where nothing is")
	}
	old := filepath.Join(home, ".pi-desktop-agent")
	for name, text := range map[string]string{
		"sessions/--w--/a.jsonl":                                "{}",
		"sessions/--home-.pi-desktop-agent-scheduler--/b.jsonl": "{}",
		"data/memory/m1.md":                                     "old",
		"data/memory/m2.md":                                     "old",
		"data/tasks/t1.json":                                    `{"status":"done"}`,
		"data/tasks/t2.json":                                    `{"status":"running"}`,
		"data/peers/settings.json":                              `{"enabled":true}`,
		"data/elevation.json":                                   `{"enabled":true}`,
		"data/usage.jsonl":                                      "1\n2\n",
		"data/schedules.json":                                   `{"schedules":[{"id":"s1","enabled":true,"nextRun":"2030-01-01T00:00:00Z"}]}`,
		"data/permissions.json":                                 `{"rules":[{"toolName":"bash","pattern":"ls","action":"allow"}]}`,
		"skills/weekly/SKILL.md":                                "old",
		"mcp.json":                                              `{"mcpServers":{"exa":{"url":"old"},"mine":{"url":"old"}}}`,
	} {
		place(t, filepath.Join(old, name), text)
	}
	at := func(name string) string { return filepath.Join(agentHome(), name) }
	place(t, at("data/memory/m1.md"), "new")
	place(t, at("data/usage.jsonl"), "2\n3\n")
	place(t, at("mcp.json"), `{"mcpServers":{"exa":{"url":"new"}}}`)

	want := protocol.AgentImported{Path: old, Exists: true, Conversations: 1, Knowledge: 1, Skills: 1, Schedules: 1, Rules: 1, Servers: 1}
	if r := run(true); r != want {
		t.Errorf("%+v", r)
	}
	if _, err := os.Stat(at("skills")); err == nil {
		t.Error("looking copied")
	}
	if r := run(false); r != want {
		t.Errorf("%+v", r)
	}
	for name, want := range map[string]string{
		"sessions/--w--/a.jsonl": "{}", "data/memory/m1.md": "new", "data/memory/m2.md": "old", "data/tasks/t1.json": "done",
		"data/usage.jsonl": "1\n2\n3\n", "data/schedules.json": `"enabled": false`, "data/permissions.json": "bash", "mcp.json": `"new"`,
	} {
		if b, _ := os.ReadFile(at(name)); !strings.Contains(string(b), want) {
			t.Errorf("%s: %s", name, b)
		}
	}
	for _, name := range []string{"data/tasks/t2.json", "data/peers", "data/elevation.json", "sessions/--home-.pi-desktop-agent-scheduler--"} {
		if _, err := os.Stat(at(name)); err == nil {
			t.Errorf("copied %s", name)
		}
	}
	if needsScheduler() {
		t.Error("what was copied would run")
	}
	if r := run(false); r != (protocol.AgentImported{Path: old, Exists: true}) {
		t.Errorf("a second time: %+v", r)
	}
}
