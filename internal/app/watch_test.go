package app

import (
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestCompare(t *testing.T) {
	at := func(busy bool, state string, asking int) []protocol.SessionSummary {
		return []protocol.SessionSummary{{SessionID: "a", Title: "일", Busy: busy, State: state, PendingUI: asking}}
	}
	var before map[string]protocol.SessionSummary
	for i, c := range []struct {
		list []protocol.SessionSummary
		want string
	}{
		{at(false, "running", 1), ""}, // was so before we looked
		{at(true, "running", 0), ""},
		{at(true, "running", 1), "Pi가 답을 기다립니다"},
		{at(true, "running", 1), ""},
		{at(false, "running", 0), "작업을 마쳤습니다"},
		{at(false, "running", 0), ""},
		{at(false, "exited", 0), "Pi가 끝났습니다"},
		{nil, ""},
	} {
		var notices []Notice
		notices, before = compare(before, c.list)
		got := ""
		if len(notices) > 0 {
			got = notices[0].Text
		}
		if got != c.want {
			t.Errorf("%d: %q, want %q", i, got, c.want)
		}
	}
}
