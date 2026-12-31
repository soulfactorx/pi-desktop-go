package hostd

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// tree reads "id<parent kind" words: q a question, a an answer, t a tool's
// result, s a system prompt, m a change of the model.
func tree(words string) (all []*entry) {
	bodies := map[string]string{
		"q": `"type":"message","message":{"role":"user","content":"질문"}`,
		"a": `"type":"message","message":{"role":"assistant","content":[]}`,
		"t": `"type":"message","message":{"role":"toolResult","content":[]}`,
		"s": `"type":"message","message":{"role":"system","content":"s"}`,
		"m": `"type":"model_change","modelId":"x"`,
	}
	for _, w := range strings.Fields(words) {
		id, parent, _ := strings.Cut(w, "<")
		all = append(all, entryOf(id, parent, bodies[id[:1]]))
	}
	return all
}

func entryOf(id, parent, body string) *entry {
	var e entry
	if err := json.Unmarshal(fmt.Appendf(nil, `{"id":%q,"parentId":%s,%s}`, id, rawJSON(orNull(parent)), body), &e); err != nil {
		panic(err)
	}
	return &e
}

func links(list []*entry) string {
	var out []string
	for _, e := range list {
		var written entry // what goes into the file
		_ = json.Unmarshal(e.raw, &written)
		w := written.ID
		if written.ParentID != nil {
			w += "<" + *written.ParentID
		}
		out = append(out, w)
	}
	return strings.Join(out, " ")
}

func TestPrune(t *testing.T) {
	const line = "s q1<s a1<q1 q2<a1 t2<q2 a2<t2 q3<a2 a3<q3"
	for _, c := range []struct{ what, all, leaf, kind, id, want string }{
		{"one in the middle", line, "a3", "turn", "q2", "s q1<s a1<q1 q3<a1 a3<q3"},
		{"what isn't an answer stays", "q1 m<q1 a1<m s2<a1 q2<s2", "q2", "turn", "q1", "m s2<m q2<s2"},
		{"all after one, and the other branch is before", line + " qb<a1 ab<qb", "a3", "from", "q3", "qb<a1 ab<qb s q1<s a1<q1 q2<a1 t2<q2 a2<t2"},
		{"another branch", line + " qb<a1 ab<qb", "a3", "from", "qb", line},
		{"the other branches", line + " qb<a1 ab<qb qc<a2", "ab", "others", "", "s q1<s a1<q1 qb<a1 ab<qb"},
		{"everything", "q1 a1<q1", "a1", "from", "q1", ""},
	} {
		kept, _, err := prune(tree(c.all), c.leaf, protocol.PruneRemove{Kind: c.kind, EntryID: c.id})
		if got := links(kept); err != nil || got != c.want {
			t.Errorf("%s: %q, not %q (%v)", c.what, got, c.want, err)
		}
	}

	all := append(tree(line), entryOf("l", "a3", `"type":"label","targetId":"a2"`), entryOf("c", "l", `"type":"compaction","firstKeptEntryId":"q2","summary":"<&>"`), entryOf("n", "c", `"type":"session_info","name":"이름"`))
	kept, questions, _ := prune(all, "n", protocol.PruneRemove{Kind: "turn", EntryID: "q2"})
	if got := links(kept); questions != 1 || got != "s q1<s a1<q1 q3<a1 a3<q3 c<a3 n<c" || kept[5].FirstKept != "q3" || !strings.Contains(string(kept[5].raw), `"<&>"`) {
		t.Errorf("%d %s %s", questions, got, kept[5].raw)
	}
	kept, _, _ = prune(all, "n", protocol.PruneRemove{Kind: "from", EntryID: "q3"})
	if last := kept[len(kept)-1]; last.Name != "이름" || *last.ParentID != "a2" {
		t.Errorf("the name went: %s", last.raw)
	}
	kept, _, _ = prune(tree("q1 a1<q1 qr"), "a1", protocol.PruneRemove{Kind: "from", EntryID: "q1"})
	if last := kept[len(kept)-1]; len(kept) != 2 || last.Type != "custom" || last.ParentID != nil {
		t.Errorf("not at the beginning: %s", links(kept))
	}
	for _, r := range []protocol.PruneRemove{{Kind: "turn", EntryID: "a1"}, {Kind: "from", EntryID: "x"}, {Kind: "?"}} {
		if _, _, err := prune(tree(line), "a3", r); err == nil {
			t.Errorf("%+v", r)
		}
	}

	long := []*entry{entryOf("q", "", `"type":"message","message":{"role":"user","content":"x"}`)}
	for i := range 30_000 {
		long = append(long, entryOf(fmt.Sprint("a", i), long[i].ID, `"type":"message","message":{"role":"assistant"}`))
	}
	long = append(long, entryOf("last", "a29999", `"type":"message","message":{"role":"user","content":"x"}`))
	if kept, _, _ := prune(long, "last", protocol.PruneRemove{Kind: "turn", EntryID: "q"}); links(kept) != "last" {
		t.Error(len(kept))
	}
}

func TestWritePruned(t *testing.T) {
	old := filepath.Join(t.TempDir(), "1.jsonl")
	write(t, old, `{"type":"session","id":"s","cwd":"/x","parentSession":"/p"}`+"\n")
	path, err := writePruned(old, tree("q1 a1<q1"))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(path)
	info := readStored(path, time.Now())
	if info == nil || info.ID == "s" || info.Cwd != "/x" || info.ParentSessionPath != "/p" || info.MessageCount != 2 || strings.Count(string(b), "\n") != 3 {
		t.Fatalf("%s", b)
	}
	if _, err := writePruned(path+"x", nil); err == nil {
		t.Fatal("no file")
	}
}
