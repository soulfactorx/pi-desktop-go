package app

import "testing"

func TestCopies(t *testing.T) {
	t.Setenv("PI_DESKTOP_GO_HOME", t.TempDir())
	a := &App{}
	for _, c := range []Copy{{Host: "b", Root: "/s", From: "local", Mark: "1"}, {Host: "c", Root: "/s"}, {Host: "b", Root: "/s", From: "local", Mark: "2"}} {
		if err := a.Copied(c); err != nil {
			t.Fatal(err)
		}
	}
	if list, err := a.Copies("b"); err != nil || len(list) != 1 || list[0].Mark != "2" || list[0].At == 0 {
		t.Fatal(list, err)
	}
}
