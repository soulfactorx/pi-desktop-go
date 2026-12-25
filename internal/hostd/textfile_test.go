package hostd

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestTextFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "new", "settings.json")
	f, err := readText(path)
	if err != nil || f.Exists || f.Mark != "" {
		t.Fatal(f, err)
	}
	first, err := writeText(protocol.TextFile{Path: path, Text: "{}"})
	if err != nil || first.Mark == "" {
		t.Fatal(first, err)
	}
	if _, err := writeText(protocol.TextFile{Path: path, Text: "[]"}); err == nil {
		t.Fatal("it overwrote a file that was not read")
	}
	second, err := writeText(protocol.TextFile{Path: path, Text: "{\"a\":1}", Mark: first.Mark})
	if err != nil || second.Text != "{\"a\":1}" {
		t.Fatal(second, err)
	}
	if _, err := writeText(protocol.TextFile{Path: path, Text: "{}", Mark: first.Mark}); err == nil {
		t.Fatal("it overwrote what was written since")
	}
	if b, _ := os.ReadFile(path + ".bak"); string(b) != "{}" {
		t.Fatalf("the old one is gone: %q", b)
	}
	if left, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "*")); len(left) != 2 {
		t.Fatal(left)
	}
	_ = os.WriteFile(path, []byte{0xff, 0}, 0o600)
	if _, err := readText(path); err == nil {
		t.Fatal("it read what is no text")
	}
}
