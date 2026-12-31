package hostd

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Taking a part of a conversation away, as pi-desktop's session-prune.ts does.
// Pi's file is a tree that is only added to, and Pi has no command for it. So
// what is to stay goes into a new file, Pi is moved to that one, and the old
// file, unchanged, goes to the trash.

// entry is one of a conversation's entries: what is read of it, and all of it.
type entry struct {
	ID        string  `json:"id"`
	Type      string  `json:"type"`
	ParentID  *string `json:"parentId"`
	TargetID  string  `json:"targetId"`
	FirstKept string  `json:"firstKeptEntryId"`
	Name      string  `json:"name"`
	Message   struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	raw json.RawMessage
}

func (e *entry) UnmarshalJSON(b []byte) error {
	type plain entry
	// A field of another shape than ours leaves the others read.
	var wrong *json.UnmarshalTypeError
	if err := json.Unmarshal(b, (*plain)(e)); err != nil && !errors.As(err, &wrong) {
		return err
	}
	e.raw = slices.Clone(b)
	return nil
}

func (e *entry) question() bool { return e.Type == "message" && e.Message.Role == "user" }

// answers tells what goes with a question. Changes of the model, names,
// system prompts and summaries aren't what was said: they stay.
func (e *entry) answers() bool {
	return e.Type == "custom_message" || e.Type == "message" && e.Message.Role != "user" && e.Message.Role != "system"
}

// with is the entry with fields changed.
func (e *entry) with(fields map[string]any) *entry {
	all := map[string]json.RawMessage{}
	_ = json.Unmarshal(e.raw, &all)
	for k, v := range fields {
		all[k] = rawJSON(v)
	}
	var changed entry
	_ = json.Unmarshal(rawJSON(all), &changed)
	return &changed
}

// prune gives what stays, in the order for the file: parents first, and the
// place the conversation is at last, for that is how Pi finds it. No
// recursion: a long conversation is as deep as it is long.
func prune(all []*entry, leaf string, remove protocol.PruneRemove) (kept []*entry, questions int, err error) {
	byID := make(map[string]*entry, len(all))
	for _, e := range all {
		byID[e.ID] = e
	}
	parentOf := func(e *entry) string {
		if e.ParentID == nil || *e.ParentID == e.ID || byID[*e.ParentID] == nil {
			return ""
		}
		return *e.ParentID
	}
	children := map[string][]*entry{}
	for _, e := range all {
		if p := parentOf(e); p != "" {
			children[p] = append(children[p], e)
		}
	}

	gone := map[string]bool{}
	switch remove.Kind {
	case "others":
		line := map[string]bool{}
		for at := byID[leaf]; at != nil && !line[at.ID]; at = byID[parentOf(at)] {
			line[at.ID] = true
		}
		for _, e := range all {
			if !line[e.ID] {
				gone[e.ID] = true
			}
		}
	case "turn", "from":
		start := byID[remove.EntryID]
		if start == nil {
			return nil, 0, errors.New("지울 질문을 찾지 못했습니다. 대화의 갈래를 다시 열어 보세요")
		}
		if !start.question() {
			return nil, 0, errors.New("질문만 골라 지울 수 있습니다")
		}
		gone[start.ID] = true
		for stack := slices.Clone(children[start.ID]); len(stack) > 0; {
			e := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if remove.Kind == "turn" && e.question() {
				continue // from the next question on it stays
			}
			if remove.Kind == "from" || e.answers() {
				gone[e.ID] = true
			}
			stack = append(stack, children[e.ID]...)
		}
	default:
		return nil, 0, protocol.Errorf(protocol.CodeInvalidParams, "모르는 일입니다: %s", remove.Kind)
	}
	for _, e := range all { // what was said of something that goes
		if (e.Type == "label" || e.Type == "context_edit") && gone[e.TargetID] {
			gone[e.ID] = true
		}
		if gone[e.ID] && e.question() {
			questions++
		}
	}

	// What stays is joined to the nearest before it that stays. Remembered:
	// many that go may follow one another.
	nearest := map[string]string{}
	stays := func(id string) string {
		var passed []string
		for gone[id] {
			if found, ok := nearest[id]; ok {
				id = found
				break
			}
			passed = append(passed, id)
			id = parentOf(byID[id])
		}
		for _, p := range passed {
			nearest[p] = id
		}
		return id
	}
	if byID[leaf] == nil {
		leaf = ""
	}
	leaf = stays(leaf)

	parent := map[string]string{}
	for _, e := range all {
		if gone[e.ID] {
			continue
		}
		was := parentOf(e)
		now := stays(was)
		parent[e.ID] = now
		change := map[string]any{}
		if now != was || now == "" && e.ParentID != nil {
			change["parentId"] = orNull(now)
		}
		if e.Type == "compaction" && gone[e.FirstKept] {
			// It kept the conversation from an entry that goes: from the next
			// that stays, then.
			next := e.ID
			for at := was; at != "" && at != e.FirstKept; at = parentOf(byID[at]) {
				if !gone[at] {
					next = at
				}
			}
			change["firstKeptEntryId"] = next
		}
		if len(change) > 0 {
			e = e.with(change)
		}
		kept = append(kept, e)
	}
	line := map[string]bool{}
	for at := leaf; at != "" && !line[at]; at = parent[at] {
		line[at] = true
	}
	slices.SortStableFunc(kept, func(a, b *entry) int {
		switch {
		case line[a.ID] == line[b.ID]:
			return 0
		case line[a.ID]:
			return 1
		}
		return -1
	})

	id := make([]byte, 4)
	_, _ = rand.Read(id)
	stamp := map[string]any{"id": hex.EncodeToString(id), "parentId": orNull(leaf), "timestamp": time.Now().UTC().Format("2006-01-02T15:04:05.000Z")}
	name, still := lastName(all), lastName(kept)
	switch {
	case name != nil && (still == nil || still.Name != name.Name): // the file's last name is the conversation's
		kept = append(kept, name.with(stamp))
	case leaf == "" && len(kept) > 0: // at the beginning, not at the end of the branch that is left
		stamp["type"], stamp["customType"] = "custom", "pi-desktop.root"
		kept = append(kept, (&entry{raw: json.RawMessage("{}")}).with(stamp))
	}
	return kept, questions, nil
}

func orNull(id string) any {
	if id == "" {
		return nil
	}
	return id
}

func lastName(list []*entry) *entry {
	for _, e := range slices.Backward(list) {
		if e.Type == "session_info" {
			return e
		}
	}
	return nil
}

// writePruned makes a file beside the old one, with its header but another
// id: the old one may come back from the trash.
func writePruned(old string, kept []*entry) (string, error) {
	f, err := os.Open(old)
	if err != nil {
		return "", err
	}
	defer f.Close()
	line, err := protocol.ReadLine(bufio.NewReader(f))
	header := map[string]json.RawMessage{}
	if err != nil || json.Unmarshal(line, &header) != nil || text(header["type"]) != "session" {
		return "", fmt.Errorf("Pi의 대화 파일이 아닙니다: %s", old)
	}
	id := newUUID()
	header["id"] = rawJSON(id)
	out := append(rawJSON(header), '\n')
	for _, e := range kept {
		out = append(append(out, e.raw...), '\n')
	}
	stamp := strings.NewReplacer(":", "-", ".", "-").Replace(time.Now().UTC().Format("2006-01-02T15:04:05.000Z"))
	path := filepath.Join(filepath.Dir(old), stamp+"_"+id+".jsonl")
	to, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	_, err = to.Write(out)
	if err = errors.Join(err, to.Close()); err != nil {
		_ = os.Remove(path)
		return "", err
	}
	return path, nil
}

func newUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// data asks Pi and reads what it answers into v.
func (s *session) data(cmd command, v any) error {
	get, err := s.pi.ask(cmd, defaultWait, nil)
	if err != nil {
		return err
	}
	r, err := get()
	if err != nil {
		return err
	}
	if !r.Success {
		return errors.New(r.problem())
	}
	if v == nil || len(r.Data) == 0 {
		return nil
	}
	return json.Unmarshal(r.Data, v)
}

type piMind struct {
	Model struct {
		Provider string `json:"provider"`
		ID       string `json:"id"`
	} `json:"model"`
	Thinking   string `json:"thinkingLevel"`
	Streaming  bool   `json:"isStreaming"`
	Compacting bool   `json:"isCompacting"`
}

// prune takes a part away and gives the file the conversation was in, which
// is left as it was.
func (s *session) prune(remove protocol.PruneRemove) (old string, result protocol.PruneResult, err error) {
	s.mu.Lock()
	old = s.file
	busy, outside, pruning := s.busy, s.outside, s.pruning
	if !pruning {
		s.pruning = true
	}
	s.mu.Unlock()
	if pruning {
		return "", result, errors.New("앞의 지우기가 아직 끝나지 않았습니다")
	}
	defer func() {
		s.mu.Lock()
		s.pruning = false
		s.mu.Unlock()
	}()
	if old == "" || !isFile(old) {
		return "", result, errors.New("아직 저장된 대화가 없습니다")
	}
	if outside {
		return "", result, errors.New("다른 프로그램이 이 대화에 이어 썼습니다. 다시 읽은 뒤에 지우세요")
	}
	var before piMind
	if err := s.data(command{"type": rawJSON("get_state")}, &before); err != nil {
		return "", result, err
	}
	if busy || before.Streaming || before.Compacting {
		return "", result, errors.New("작업 중에는 지울 수 없습니다. 끝난 뒤 다시 하세요")
	}
	var now struct {
		Entries []*entry `json:"entries"`
		LeafID  string   `json:"leafId"`
	}
	if err := s.data(command{"type": rawJSON("get_entries")}, &now); err != nil {
		return "", result, fmt.Errorf("대화를 읽지 못했습니다. Pi를 업데이트해야 할 수 있습니다: %w", err)
	}
	kept, questions, err := prune(now.Entries, now.LeafID, remove)
	if err != nil {
		return "", result, err
	}
	if questions == 0 && len(kept) >= len(now.Entries) {
		return "", result, errors.New("지울 것이 없습니다")
	}
	if remove.Kind == "others" && !slices.ContainsFunc(kept, func(e *entry) bool { return e.Type == "message" }) {
		return "", result, errors.New("지금 위치에 남길 대화가 없습니다. 남길 갈래로 먼저 돌아가세요")
	}
	result.Questions = questions
	for _, e := range now.Entries {
		if remove.Kind != "others" && e.ID == remove.EntryID {
			result.Text = contentText(e.Message.Content)
		}
	}

	next, err := writePruned(old, kept)
	if err != nil {
		return "", result, err
	}
	failed := s.data(command{"type": rawJSON("switch_session"), "sessionPath": rawJSON(next)}, nil)
	// Whatever it answered: which file is it in?
	st, err := s.state()
	if err != nil || filepath.Base(st.SessionFile) != filepath.Base(next) {
		_ = os.Remove(next)
		if failed == nil {
			failed = err
		}
		if failed == nil {
			failed = errors.New("확장이 막았습니다")
		}
		return "", result, fmt.Errorf("지우지 못했습니다. 대화는 그대로입니다: %w", failed)
	}
	s.keepMind(before)
	s.moved(st)
	s.record(rawJSON(map[string]string{"type": replaced}))
	return old, result, nil
}

// keepMind has Pi go on with the model it had: in another file it goes back
// to the one written there. The user can choose it again if this fails.
func (s *session) keepMind(before piMind) {
	var now piMind
	if s.data(command{"type": rawJSON("get_state")}, &now) != nil {
		return
	}
	if before.Model.ID != "" && before.Model != now.Model {
		_ = s.data(command{"type": rawJSON("set_model"), "provider": rawJSON(before.Model.Provider), "modelId": rawJSON(before.Model.ID)}, nil)
		_ = s.data(command{"type": rawJSON("get_state")}, &now)
	}
	if before.Thinking != "" && before.Thinking != now.Thinking {
		_ = s.data(command{"type": rawJSON("set_thinking_level"), "level": rawJSON(before.Thinking)}, nil)
	}
}

func (d *daemon) prune(s *session, remove protocol.PruneRemove) (any, error) {
	file := s.summary().SessionFile
	for _, o := range d.summaries() {
		if o.SessionID != s.id && o.State == "running" && file != "" && samePath(o.SessionFile, file) {
			return nil, errors.New("같은 대화가 또 열려 있습니다. 하나를 닫은 뒤 지우세요")
		}
	}
	old, result, err := s.prune(remove)
	if err != nil {
		return nil, err
	}
	storedChange.Lock()
	defer storedChange.Unlock()
	// Done by now: an old file that can't be moved stays in the list.
	if result.TrashID, err = trashStored(old); err != nil {
		d.logf("지우기 전의 대화를 휴지통으로 옮기지 못함 %s: %v", old, err)
	} else if archived()[old] > 0 {
		_ = archiveStored(old, false)
	}
	return result, nil
}
