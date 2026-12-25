package hostd

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestMateNeeded(t *testing.T) {
	t.Setenv(HomeEnv, filepath.Join(t.TempDir(), "h"))
	m := mate{home: mateHome()}
	config, duty := filepath.Join(m.home, "config.json"), filepath.Join(m.home, "duties", "d.json")
	if m.needed() {
		t.Error("needed with nothing there")
	}
	for _, c := range []struct {
		path, text string
		want       bool
	}{
		{duty, `{"enabled":true,"trigger":{"kind":"manual"}}`, false},
		{duty, `{"enabled":false,"trigger":{"kind":"daily"}}`, false},
		{duty, `{`, false},
		{duty, `{"enabled":true,"trigger":{"kind":"daily"}}`, true},
		{duty, `{}`, false},
		{config, `{"observe":{"enabled":false,"system":{"health":false}}}`, false},
		{config, `{"observe":{"enabled":false,"system":{"health":true}}}`, true},
		{config, `{"observe":{"enabled":true}}`, true},
		{config, `{}`, false},
		{telegramToken(), `{"token":"x"}`, true},
	} {
		place(t, c.path, c.text)
		if got := m.needed(); got != c.want {
			t.Errorf("%s: %v", c.text, got)
		}
	}
	if err := os.Remove(telegramToken()); err != nil || m.needed() {
		t.Error("needed without a phone", err)
	}
}

// What the runner writes reaches who asked, and what it tells is kept.
func TestMateLines(t *testing.T) {
	var m mate
	in, stdin := io.Pipe()
	stdout, out := io.Pipe()
	r := &mateRunner{stdin: stdin, ready: make(chan struct{}), done: make(chan struct{}), asks: map[int]chan mateLine{}}
	go func() { r.end(m.read(r, stdout)) }()
	go func() {
		b := make([]byte, 200)
		_, _ = io.WriteString(out, "not a line of ours\n{\"ready\":true}\n{\"note\":{\"id\":\"n\",\"title\":\"새 제안\",\"text\":\"임무\"}}\n")
		_, _ = in.Read(b)
		_, _ = io.WriteString(out, "{\"id\":1,\"answer\":{\"a\":1}}\n")
		_, _ = in.Read(b)
		_, _ = io.WriteString(out, "{\"id\":2,\"failed\":\"안 됨\"}\n")
		_, _ = in.Read(b)
		out.Close()
	}()
	if a, err := r.call(protocol.AgentCall{Name: "one"}); err != nil || fmt.Sprintf("%s", a) != `{"a":1}` {
		t.Error(a, err)
	}
	if _, err := r.call(protocol.AgentCall{Name: "two"}); err == nil || err.Error() != "안 됨" {
		t.Error(err)
	}
	if _, err := r.call(protocol.AgentCall{Name: "three"}); err == nil || !strings.Contains(err.Error(), "멈췄습니다") {
		t.Error("it ended meanwhile: ", err)
	}
	if n := m.notes(); len(n) != 1 || n[0] != (protocol.AgentTask{ID: "n", Title: "새 제안", Status: "mate", Text: "임무"}) {
		t.Error(n)
	}
}
