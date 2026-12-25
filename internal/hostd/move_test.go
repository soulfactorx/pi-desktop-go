package hostd

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestMovePieces(t *testing.T) {
	t.Setenv(HomeEnv, t.TempDir())
	id, err := newMove()
	if err != nil {
		t.Fatal(err)
	}
	write := func(offset int64, text string) error {
		_, err := moveWrite(protocol.MovePiece{ID: id, Offset: offset, Data: []byte(text)})
		return err
	}
	// The second comes twice, as after a lost answer.
	for _, p := range []struct {
		at   int64
		text string
	}{{0, "one "}, {4, "two"}, {4, "two"}} {
		if err := write(p.at, p.text); err != nil {
			t.Fatal(err)
		}
	}
	if write(9, "hole") == nil || write(-1, "x") == nil {
		t.Error("wrote where nothing leads to")
	}
	read := func(offset int64) string {
		p, err := moveRead(protocol.MovePiece{ID: id, Offset: offset})
		if err != nil {
			t.Fatal(err)
		}
		return string(p.(protocol.MovePiece).Data)
	}
	if read(0) != "one two" || read(4) != "two" || read(7) != "" {
		t.Error(read(0), read(4), read(7))
	}
	for _, id := range []string{"", "../../telegram.json", "AAAAAAAAAAAAAAAAAAAAAAAAAA/.."} {
		if _, err := moveRead(protocol.MovePiece{ID: id}); err == nil {
			t.Error("read ", id)
		}
	}
	old := time.Now().Add(-2 * moveStays)
	if err := os.Chtimes(filepath.Join(moveDir(), id), old, old); err != nil {
		t.Fatal(err)
	}
	if _, err := newMove(); err != nil {
		t.Fatal(err)
	}
	if _, err := moveRead(protocol.MovePiece{ID: id}); err == nil {
		t.Error("what was left behind stays")
	}
}
