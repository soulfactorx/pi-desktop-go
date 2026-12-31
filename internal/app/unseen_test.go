package app

import (
	"os"
	"strconv"
	"testing"
	"time"
)

func TestUnseen(t *testing.T) {
	t.Setenv("PI_DESKTOP_GO_HOME", t.TempDir())
	a := &App{}
	list := func(want ...string) []Unseen {
		t.Helper()
		got, err := a.Unseen()
		if err != nil || got == nil || len(got) != len(want) {
			t.Fatalf("%v, %v, want %v", got, err, want)
		}
		for i, u := range got {
			if u.Space+": "+u.Text != want[i] {
				t.Errorf("%d: %v, want %s", i, u, want[i])
			}
		}
		return got
	}
	add := func(n Notice) {
		t.Helper()
		if err := addUnseen(n, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	list()
	add(Notice{Host: "local", Session: "a", Text: "asks"})
	was := list(": asks")
	time.Sleep(20 * time.Millisecond) // Windows' clock goes in steps
	add(Notice{Host: "local", Space: "mate", Task: "a", Text: "proposes"})
	add(Notice{Host: "local", Space: "agent", Task: "b", Text: "did it"})
	add(Notice{Host: "local", Session: "a", Text: "done"}) // in the place of its older one
	if err := a.Seen([]string{was[0].ID}); err != nil {
		t.Fatal(err)
	}
	now := list("mate: proposes", "agent: did it", ": done") // what came since stays
	if err := a.Seen([]string{now[0].ID, now[2].ID}); err != nil {
		t.Fatal(err)
	}
	list("agent: did it")

	if err := os.WriteFile(unseenPath(), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	list()
	for i := range unseenKept + 5 {
		add(Notice{Task: strconv.Itoa(i)})
	}
	if got, _ := a.Unseen(); len(got) != unseenKept {
		t.Errorf("%d are kept", len(got))
	}
}
