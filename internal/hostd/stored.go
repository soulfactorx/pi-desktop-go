package hostd

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// What the user does with saved conversations: names, puts aside, throws
// away and takes back. A thrown away one is moved to a folder of ours with a
// note of where it was, and is gone for good only when that is emptied.

func sessionTrash() string { return filepath.Join(Home(), "session-trash") }
func archiveFile() string  { return filepath.Join(Home(), "archive.json") }

const trashNote = ".meta.json"

type trashed struct {
	OriginalPath string `json:"originalPath"`
	DeletedAt    int64  `json:"deletedAt"`
}

// storedChange holds one change of these files at a time.
var storedChange sync.Mutex

// closedSession tells whether path is a conversation that no Pi of ours has open.
func (d *daemon) closedSession(path string) error {
	if !strings.HasSuffix(strings.ToLower(path), ".jsonl") || readStored(path, time.Now()) == nil {
		return protocol.Errorf(protocol.CodeInvalidParams, "Pi의 대화 파일이 아닙니다: %s", path)
	}
	for _, s := range d.summaries() {
		if s.State == "running" && s.SessionFile != "" && samePath(s.SessionFile, path) {
			return errors.New("열려 있는 대화입니다. 먼저 닫으세요")
		}
	}
	return nil
}

func (d *daemon) changeStored(p protocol.StoredChange) (any, error) {
	storedChange.Lock()
	defer storedChange.Unlock()
	switch p.What {
	case "restore":
		return restoreStored(p.ID)
	case "erase":
		return nil, eraseStored(p.ID)
	case "archive", "unarchive":
		return nil, archiveStored(p.Path, p.What == "archive")
	}
	if err := d.closedSession(p.Path); err != nil {
		return nil, err
	}
	switch p.What {
	case "name":
		return nil, nameStored(p.Path, p.Name)
	case "trash":
		_, err := trashStored(p.Path)
		return nil, err
	}
	return nil, protocol.Errorf(protocol.CodeInvalidParams, "모르는 일입니다: %s", p.What)
}

// nameStored adds the entry Pi itself adds for a name, after the last one.
func nameStored(path, name string) error {
	f, err := os.OpenFile(path, os.O_RDWR|os.O_APPEND, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	var parent any
	whole := true
	for r := bufio.NewReader(f); ; {
		line, err := r.ReadBytes('\n')
		var e struct {
			Type string `json:"type"`
			ID   string `json:"id"`
		}
		if json.Unmarshal(line, &e) == nil && e.ID != "" && e.Type != "session" {
			parent = e.ID
		}
		if err == io.EOF {
			whole = len(line) == 0
			break
		}
		if err != nil {
			return err
		}
	}
	id := make([]byte, 4)
	_, _ = rand.Read(id)
	entry := append(rawJSON(map[string]any{"type": "session_info", "id": hex.EncodeToString(id), "parentId": parent,
		"timestamp": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), "name": strings.Join(strings.Fields(name), " ")}), '\n')
	if !whole {
		entry = append([]byte("\n"), entry...)
	}
	_, err = f.Write(entry)
	return errors.Join(err, f.Close())
}

// trashStored gives the id it has in the trash.
func trashStored(path string) (string, error) {
	if err := os.MkdirAll(sessionTrash(), 0o700); err != nil {
		return "", err
	}
	now := time.Now()
	to := filepath.Join(sessionTrash(), now.UTC().Format("20060102-150405")+"-"+filepath.Base(path))
	if _, err := os.Stat(to); err == nil {
		return "", fmt.Errorf("이미 휴지통에 있습니다: %s", filepath.Base(path))
	}
	if err := os.WriteFile(to+trashNote, rawJSON(trashed{path, now.UnixMilli()}), 0o600); err != nil {
		return "", err
	}
	if err := moveAcross(path, to); err != nil {
		_ = os.Remove(to + trashNote)
		return "", err
	}
	return filepath.Base(to), nil
}

// moveAcross moves a file, to another disk too, and never over another file.
func moveAcross(from, to string) error {
	if _, err := os.Stat(to); err == nil {
		return fmt.Errorf("그 자리에 이미 파일이 있습니다: %s", to)
	}
	if os.Rename(from, to) == nil {
		return nil
	}
	b, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	if err := os.WriteFile(to, b, 0o600); err != nil {
		_ = os.Remove(to)
		return err
	}
	return os.Remove(from)
}

func listTrash() []protocol.TrashedSession {
	found := []protocol.TrashedSession{}
	for _, path := range jsonlIn(sessionTrash()) {
		var note trashed
		b, _ := os.ReadFile(path + trashNote)
		info := readStored(path, time.Now())
		if json.Unmarshal(b, &note) != nil || note.OriginalPath == "" || info == nil {
			continue
		}
		found = append(found, protocol.TrashedSession{ID: filepath.Base(path), DeletedAt: note.DeletedAt, Cwd: info.Cwd, Name: info.Name, FirstMessage: info.FirstMessage})
	}
	slices.SortFunc(found, func(a, b protocol.TrashedSession) int { return int(b.DeletedAt - a.DeletedAt) })
	return found
}

func trashedFile(id string) (string, error) {
	if id == "" || id != filepath.Base(id) || strings.ContainsAny(id, `/\`) || !strings.HasSuffix(id, ".jsonl") {
		return "", protocol.Errorf(protocol.CodeInvalidParams, "휴지통에 없는 대화입니다")
	}
	file := filepath.Join(sessionTrash(), id)
	if _, err := os.Stat(file); err != nil {
		return "", errors.New("휴지통에 없는 대화입니다")
	}
	return file, nil
}

func restoreStored(id string) (any, error) {
	file, err := trashedFile(id)
	if err != nil {
		return nil, err
	}
	var note trashed
	b, err := os.ReadFile(file + trashNote)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, &note); err != nil || note.OriginalPath == "" {
		return nil, errors.New("원래 자리를 알 수 없습니다")
	}
	if err := os.MkdirAll(filepath.Dir(note.OriginalPath), 0o700); err != nil {
		return nil, err
	}
	if err := moveAcross(file, note.OriginalPath); err != nil {
		return nil, err
	}
	_ = os.Remove(file + trashNote)
	return nil, nil
}

// eraseStored removes one for good; without an id, all that are in the trash.
func eraseStored(id string) error {
	files := jsonlIn(sessionTrash())
	if id != "" {
		file, err := trashedFile(id)
		if err != nil {
			return err
		}
		files = []string{file}
	}
	var failed error
	for _, file := range files {
		if err := os.Remove(file); err != nil {
			failed = err
			continue
		}
		_ = os.Remove(file + trashNote)
	}
	return failed
}

// archived are the conversations put aside, and when. Their files stay where
// they are: Pi's own list has them still.
func archived() map[string]int64 {
	var kept struct {
		Sessions map[string]int64 `json:"sessions"`
	}
	b, _ := os.ReadFile(archiveFile())
	_ = json.Unmarshal(b, &kept)
	if kept.Sessions == nil {
		kept.Sessions = map[string]int64{}
	}
	return kept.Sessions
}

func archiveStored(path string, away bool) error {
	all := archived()
	if away {
		all[path] = time.Now().UnixMilli()
	} else {
		delete(all, path)
	}
	temp := archiveFile() + ".tmp"
	if err := os.WriteFile(temp, rawJSON(map[string]any{"sessions": all}), 0o600); err != nil {
		return err
	}
	return os.Rename(temp, archiveFile())
}
