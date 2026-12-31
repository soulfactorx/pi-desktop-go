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

func TestNewTasks(t *testing.T) {
	a, b := protocol.AgentTask{ID: "a", Title: "정리", Status: "waiting"}, protocol.AgentTask{ID: "b", Title: "보고", Status: "failed"}
	m := protocol.AgentTask{ID: "m", Title: "새 제안", Status: "mate", Text: "임무"}
	if n := newTasks(nil, []protocol.AgentTask{a}); len(n) != 0 {
		t.Errorf("told of what was there before: %v", n)
	}
	done := a
	done.Status = "done"
	n := newTasks([]protocol.AgentTask{a}, []protocol.AgentTask{done, b, m})
	if len(n) != 3 || n[0].Text != "예약한 일을 마쳤습니다" || n[1].Title != "보고" || n[1].Space != "agent" || n[2].Space != "mate" || n[2].Task != "m" {
		t.Errorf("%v", n)
	}
}
