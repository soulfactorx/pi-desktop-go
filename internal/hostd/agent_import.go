package hostd

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// oldAgentHome is where Pi Desktop from before this app kept the agent's data.
func oldAgentHome() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, ".pi-desktop-agent"), err
}

// importAgent copies the agent's data of the app before this one; that app
// goes on with its own. What is already here is left as it is, so that it
// can be done again. Schedules come switched off: both apps would do them.
// Not copied: the pairings with other agents (an agent has one address), and
// the leave to act as administrator. With look, it only counts.
func importAgent(look bool) (any, error) {
	from, err := oldAgentHome()
	if err != nil {
		return nil, err
	}
	i := importer{from: from, to: agentHome(), look: look}
	r := protocol.AgentImported{Path: from}
	if _, err := os.Stat(from); errors.Is(err, fs.ErrNotExist) {
		return r, nil
	}
	r.Exists = true
	r.Conversations = i.files("sessions", func(path string, _ []byte) bool {
		// The conversations of the old scheduler are none.
		return strings.HasSuffix(path, ".jsonl") && !strings.Contains(path, ".pi-desktop-agent-scheduler--")
	})
	r.Knowledge = i.files(filepath.Join("data", "memory"), func(string, []byte) bool { return true })
	i.files(filepath.Join("data", "tasks"), func(_ string, b []byte) bool {
		var t struct{ Status string }
		return json.Unmarshal(b, &t) == nil && t.Status != "running" && t.Status != "waiting"
	})
	r.Skills = i.folders("skills")
	i.files("prompts", func(string, []byte) bool { return true })
	i.file("AGENTS.md")
	i.lines(filepath.Join("data", "usage.jsonl"), nil)
	i.lines(filepath.Join("data", "audit.jsonl"), nil)
	r.Schedules = i.list(filepath.Join("data", "schedules.json"), "schedules", func(s map[string]any) { s["enabled"] = false })
	r.Rules = i.list(filepath.Join("data", "permissions.json"), "rules", nil)
	r.Servers = i.keys("mcp.json", "mcpServers")
	return r, i.err
}

// importer copies what is missing. After an error it does no more.
type importer struct {
	from, to string
	look     bool
	err      error
}

func (i *importer) keep(err error) bool {
	if i.err == nil && err != nil && !errors.Is(err, fs.ErrNotExist) {
		i.err = err
	}
	return i.err == nil && err == nil
}

func (i *importer) write(name string, b []byte) bool {
	if i.look || i.err != nil {
		return i.err == nil
	}
	to := filepath.Join(i.to, name)
	if !i.keep(os.MkdirAll(filepath.Dir(to), 0o700)) {
		return false
	}
	// First beside it: nobody reads half a file.
	f, err := os.CreateTemp(filepath.Dir(to), ".part-")
	if !i.keep(err) {
		return false
	}
	defer os.Remove(f.Name())
	_, err = io.Copy(f, bytes.NewReader(b))
	if err = errors.Join(err, f.Close()); !i.keep(err) {
		return false
	}
	return i.keep(os.Rename(f.Name(), to))
}

func (i *importer) has(name string) bool {
	_, err := os.Lstat(filepath.Join(i.to, name))
	return err == nil
}

// file copies one file and tells whether it did.
func (i *importer) file(name string) bool {
	if i.err != nil || i.has(name) {
		return false
	}
	b, err := os.ReadFile(filepath.Join(i.from, name))
	return i.keep(err) && i.write(name, b)
}

// files copies the files in a folder that want says yes to, and counts them.
func (i *importer) files(folder string, want func(path string, b []byte) bool) (n int) {
	i.keep(filepath.WalkDir(filepath.Join(i.from, folder), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		name, err := filepath.Rel(i.from, path)
		if err != nil || !d.Type().IsRegular() || i.has(name) {
			return err
		}
		b, err := os.ReadFile(path)
		if err == nil && want(path, b) && i.write(name, b) {
			n++
		}
		return errors.Join(err, i.err)
	}))
	return n
}

// folders copies the folders in a folder, each whole or not at all.
func (i *importer) folders(folder string) (n int) {
	list, err := os.ReadDir(filepath.Join(i.from, folder))
	i.keep(err)
	for _, f := range list {
		if name := filepath.Join(folder, f.Name()); f.IsDir() && !i.has(name) {
			i.files(name, func(string, []byte) bool { return true })
			n++
		}
	}
	return n
}

// lines puts the lines that are missing, and that want says yes to, before
// those that are here, and counts them.
func (i *importer) lines(name string, want func(line string) bool) (n int) {
	old, err := os.ReadFile(filepath.Join(i.from, name))
	if !i.keep(err) {
		return 0
	}
	now, err := os.ReadFile(filepath.Join(i.to, name))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		i.keep(err)
		return 0
	}
	here := map[string]bool{"": true}
	for l := range strings.Lines(string(now)) {
		here[strings.TrimSpace(l)] = true
	}
	var missing strings.Builder
	for l := range strings.Lines(string(old)) {
		if l = strings.TrimSpace(l); !here[l] && (want == nil || want(l)) {
			missing.WriteString(l + "\n")
			n++
		}
	}
	if n > 0 {
		i.write(name, append([]byte(missing.String()), now...))
	}
	return n
}

func (i *importer) object(root, name string) map[string]any {
	b, err := os.ReadFile(filepath.Join(root, name))
	v := map[string]any{}
	if err == nil {
		err = json.Unmarshal(b, &v)
	}
	i.keep(err)
	return v
}

func (i *importer) put(name string, v any) {
	b, err := json.MarshalIndent(v, "", "  ")
	if i.keep(err) {
		i.write(name, append(b, '\n'))
	}
}

// list adds what a JSON file's list lacks, each changed first, and counts it.
func (i *importer) list(name, key string, change func(map[string]any)) (n int) {
	old, now := i.object(i.from, name), i.object(i.to, name)
	have, _ := now[key].([]any)
	theirs, _ := old[key].([]any)
	for _, item := range theirs {
		o, ok := item.(map[string]any)
		if !ok || hasItem(have, o) {
			continue
		}
		if change != nil {
			change(o)
		}
		have = append(have, o)
		n++
	}
	if n > 0 {
		now[key] = have
		i.put(name, now)
	}
	return n
}

// hasItem tells whether a list has an item: by its id, or else as a whole.
func hasItem(list []any, item map[string]any) bool {
	for _, l := range list {
		if o, ok := l.(map[string]any); ok && (item["id"] != nil && o["id"] == item["id"] || reflect.DeepEqual(o, item)) {
			return true
		}
	}
	return false
}

// keys adds what a JSON file's object lacks, by its names, and counts it.
// The object is the file's own, or with key the one in it.
func (i *importer) keys(name, key string) (n int) {
	old, now := i.object(i.from, name), i.object(i.to, name)
	theirs, have := old, now
	if key != "" {
		theirs, _ = old[key].(map[string]any)
		if have, _ = now[key].(map[string]any); have == nil {
			have = map[string]any{}
			now[key] = have
		}
	}
	for k, v := range theirs {
		if _, ok := have[k]; !ok {
			have[k] = v
			n++
		}
	}
	if n > 0 {
		i.put(name, now)
	}
	return n
}

// objects copies the JSON files in a folder, each changed first, and counts
// them. Those that change says no to stay.
func (i *importer) objects(folder string, change func(map[string]any) bool) (n int) {
	files, _ := filepath.Glob(filepath.Join(i.from, folder, "*.json"))
	for _, f := range files {
		name := filepath.Join(folder, filepath.Base(f))
		if i.has(name) {
			continue
		}
		if o := i.object(i.from, name); i.err == nil && len(o) > 0 && change(o) {
			i.put(name, o)
			n++
		}
	}
	return n
}
