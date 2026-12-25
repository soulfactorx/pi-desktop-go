package hostd

import (
	"encoding/json"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// journal keeps a session's last events, numbered from 1 without gaps, so
// that an app that comes back gets what it missed.
type journal struct {
	max     int
	entries []protocol.Entry
	seq     int64
}

func (j *journal) add(event json.RawMessage) protocol.Entry {
	j.seq++
	e := protocol.Entry{Seq: j.seq, At: time.Now().UnixMilli(), Event: event}
	j.entries = append(j.entries, e)
	// Cut in larger steps: moving the rest for every event would be slow.
	if len(j.entries) >= j.max+j.max/4+1 {
		j.entries = append(make([]protocol.Entry, 0, j.max+j.max/4+1), j.entries[len(j.entries)-j.max:]...)
	}
	return e
}

// since gives the events after seq. truncated says that some right after it
// are no longer kept.
func (j *journal) since(seq int64) (entries []protocol.Entry, truncated bool) {
	kept := j.entries
	if len(kept) > j.max {
		kept = kept[len(kept)-j.max:]
	}
	if len(kept) == 0 {
		return nil, false
	}
	first := kept[0].Seq
	return kept[min(max(0, seq+1-first), int64(len(kept))):], seq+1 < first
}
