package hostd

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// oldMateHome is where Pi Desktop from before this app kept Mate's data.
func oldMateHome() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, ".pi-desktop-mate"), err
}

// importMate copies Mate's data of the app before this one, as importAgent
// does. Duties come switched off: both apps would do them. Not copied: the
// settings, with what it may watch and do, the phone, whose token the other
// app has encrypted, and what waits for an answer that only the other app can
// carry out. With look, it only counts.
func importMate(look bool) (any, error) {
	from, err := oldMateHome()
	if err != nil {
		return nil, err
	}
	i := importer{from: from, to: mateHome(), look: look}
	r := protocol.MateImported{Path: from}
	if _, err := os.Stat(from); errors.Is(err, fs.ErrNotExist) {
		return r, nil
	}
	r.Exists = true
	r.Duties = i.objects("duties", func(d map[string]any) bool { d["enabled"] = false; return true })
	r.Runs = i.objects("runs", func(run map[string]any) bool {
		if file, ok := run["sessionFile"].(string); ok {
			run["sessionFile"] = filepath.Join(i.to, "sessions", filepath.Base(file))
		}
		return run["status"] != "running"
	})
	i.files("sessions", func(path string, _ []byte) bool { return strings.HasSuffix(path, ".jsonl") })

	handled := i.object(from, "inbox-state.json")
	r.Inbox = i.lines("inbox.jsonl", func(line string) bool {
		var item struct {
			ID              string
			Change, Install json.RawMessage
		}
		if json.Unmarshal([]byte(line), &item) != nil {
			return false
		}
		// What was mended waits in the other app's own folders.
		return handled[item.ID] != nil || item.Change == nil && item.Install == nil
	})
	i.keys("inbox-state.json", "")

	type said struct{ ID, Kind, AnswerTo string }
	answered := map[string]bool{}
	chat, err := os.ReadFile(filepath.Join(from, "chat.jsonl"))
	i.keep(err)
	for l := range strings.Lines(string(chat)) {
		var s said
		if json.Unmarshal([]byte(l), &s) == nil && s.AnswerTo != "" {
			answered[s.AnswerTo] = true
		}
	}
	r.Lines = i.lines("chat.jsonl", func(line string) bool {
		var s said
		return json.Unmarshal([]byte(line), &s) == nil && (s.Kind != "question" || answered[s.ID])
	})
	r.Skills = i.folders("skills")
	r.Servers = i.keys("mcp.json", "mcpServers")
	return r, i.err
}

// copyOld runs importMate while the runner, which writes the same files, is
// away. It comes back when it is needed.
func (m *mate) copyOld(look bool) (any, error) {
	if look {
		return importMate(true)
	}
	m.away.Lock()
	defer m.away.Unlock()
	if m.running() && m.busy() {
		return nil, errors.New("Mate가 일하는 중입니다. 끝난 뒤에 가져오세요")
	}
	m.stop()
	return importMate(false)
}
