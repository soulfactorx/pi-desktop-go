package hostd

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	historyLimit = 200
	firstChars   = 200
	noMessages   = "(no messages)" // as Pi says it
)

// storedFile is what one session file told, kept until the file changes.
type storedFile struct {
	at   time.Time
	size int64
	info *protocol.StoredSession // nil: not a session
}

// history lists the conversations Pi has saved, by Pi's own rules
// (SessionManager.list). It only ever reads the files: another Pi may be
// writing to them.
type history struct {
	mu    sync.Mutex
	files map[string]storedFile
}

func (h *history) list(p protocol.HistoryParams) []protocol.StoredSession {
	h.mu.Lock() // a second asker finds it all read
	defer h.mu.Unlock()
	var paths []string
	only := ""
	switch root := sessionsDir(p.SessionDir); {
	case root == "": // Pi's own place: a folder for each working folder
		root = filepath.Join(agentDir(), "sessions")
		if p.Cwd != "" {
			paths = jsonlIn(filepath.Join(root, folderKey(p.Cwd)))
			break
		}
		dirs, _ := os.ReadDir(root)
		for _, d := range dirs {
			paths = append(paths, jsonlIn(filepath.Join(root, d.Name()))...)
		}
	default: // a place of the user's: all in one folder
		paths, only = jsonlIn(root), p.Cwd
	}

	read := make([]storedFile, len(paths))
	next := make(chan int)
	var wg sync.WaitGroup
	for range min(8, len(paths)) {
		wg.Go(func() {
			for i := range next {
				read[i] = h.read(paths[i])
			}
		})
	}
	for i := range paths {
		next <- i
	}
	close(next)
	wg.Wait()

	if h.files == nil || only == "" && p.Cwd == "" && p.SessionDir == "" {
		h.files = map[string]storedFile{} // forgets the files that are gone
	}
	found := []protocol.StoredSession{}
	for i, f := range read {
		h.files[paths[i]] = f
		if f.info != nil && (only == "" || samePath(f.info.Cwd, only)) {
			found = append(found, *f.info)
		}
	}
	slices.SortStableFunc(found, func(a, b protocol.StoredSession) int { return int(b.Modified - a.Modified) })
	if p.Limit <= 0 {
		p.Limit = historyLimit
	}
	found = found[:min(len(found), p.Limit)]
	there, aside := map[string]bool{}, archived()
	for i := range found {
		cwd := found[i].Cwd
		ok, known := there[cwd]
		if !known {
			st, err := os.Stat(cwd)
			ok = err == nil && st.IsDir()
			there[cwd] = ok
		}
		found[i].CwdMissing, found[i].Archived = !ok, aside[found[i].Path] > 0
	}
	return found
}

// sessionsDir is the folder the user chose for the sessions, "" for none.
func sessionsDir(asked string) string {
	if asked != "" {
		return asked
	}
	if d := os.Getenv("PI_CODING_AGENT_SESSION_DIR"); d != "" {
		return expandHome(d)
	}
	var s struct {
		SessionDir string `json:"sessionDir"`
	}
	_ = json.Unmarshal(readSettings(), &s)
	return expandHome(s.SessionDir)
}

func readSettings() []byte {
	b, _ := os.ReadFile(filepath.Join(agentDir(), "settings.json"))
	return []byte(strings.TrimPrefix(string(b), "\uFEFF"))
}

func expandHome(path string) string {
	if path == "~" {
		return userHome()
	}
	if strings.HasPrefix(path, "~/") || strings.HasPrefix(path, `~\`) {
		return filepath.Join(userHome(), path[2:])
	}
	return path
}

// folderKey is the name of the folder Pi keeps cwd's sessions in.
func folderKey(cwd string) string {
	if abs, err := filepath.Abs(cwd); err == nil {
		cwd = abs
	}
	if strings.HasPrefix(cwd, "/") || strings.HasPrefix(cwd, `\`) {
		cwd = cwd[1:]
	}
	return "--" + strings.NewReplacer("/", "-", `\`, "-", ":", "-").Replace(cwd) + "--"
}

func jsonlIn(dir string) (paths []string) {
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".jsonl") {
			paths = append(paths, filepath.Join(dir, e.Name()))
		}
	}
	return paths
}

func (h *history) read(path string) storedFile {
	st, err := os.Stat(path)
	if err != nil {
		return storedFile{}
	}
	if f, ok := h.files[path]; ok && f.at.Equal(st.ModTime()) && f.size == st.Size() {
		return f
	}
	return storedFile{st.ModTime(), st.Size(), readStored(path, st.ModTime())}
}

func readStored(path string, changed time.Time) *protocol.StoredSession {
	file, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer file.Close()
	var info *protocol.StoredSession
	r := bufio.NewReaderSize(file, 64<<10)
	for {
		line, err := protocol.ReadLine(r)
		if err != nil {
			break
		}
		var e struct {
			Type          string `json:"type"`
			ID            string `json:"id"`
			Timestamp     string `json:"timestamp"`
			Cwd           string `json:"cwd"`
			ParentSession string `json:"parentSession"`
			Name          string `json:"name"`
			Message       struct {
				Role      string          `json:"role"`
				Content   json.RawMessage `json:"content"`
				Timestamp float64         `json:"timestamp"`
			} `json:"message"`
		}
		if err := json.Unmarshal(line, &e); err != nil && e.Type == "" {
			continue // cut off, or not Pi's
		}
		if info == nil {
			if e.Type != "session" {
				return nil
			}
			info = &protocol.StoredSession{Path: path, ID: e.ID, Cwd: e.Cwd, ParentSessionPath: e.ParentSession, Created: changed.UnixMilli()}
			if at, err := time.Parse(time.RFC3339, e.Timestamp); err == nil {
				info.Created = at.UnixMilli()
			}
			continue
		}
		switch e.Type {
		case "session_info": // the last one counts, an empty one too
			info.Name = strings.TrimSpace(e.Name)
		case "message":
			info.MessageCount++
			if e.Message.Role != "user" && e.Message.Role != "assistant" {
				continue
			}
			at := int64(e.Message.Timestamp)
			if at == 0 {
				if t, err := time.Parse(time.RFC3339, e.Timestamp); err == nil {
					at = t.UnixMilli()
				}
			}
			info.Modified = max(info.Modified, at)
			if info.FirstMessage == "" && e.Message.Role == "user" {
				info.FirstMessage = contentText(e.Message.Content)
			}
		}
	}
	if info == nil {
		return nil
	}
	if info.Modified == 0 {
		info.Modified = info.Created
	}
	if info.FirstMessage == "" {
		info.FirstMessage = noMessages
	}
	if r := []rune(info.FirstMessage); len(r) > firstChars {
		info.FirstMessage = string(r[:firstChars])
	}
	return info
}

// contentText joins the texts of a message's content.
func contentText(content json.RawMessage) string {
	if t := text(content); t != "" {
		return t
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	_ = json.Unmarshal(content, &parts)
	var texts []string
	for _, p := range parts {
		if p.Type == "text" {
			texts = append(texts, p.Text)
		}
	}
	return strings.Join(texts, " ")
}
