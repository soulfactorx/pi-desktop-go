package hostd

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Only the rule is tried here: nothing is moved.
func TestIsResource(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", filepath.Join(dir, "agent"))
	for path, want := range map[string]bool{
		filepath.Join(dir, "agent", "skills", "one"):              true,
		filepath.Join(dir, "work", ".pi", "extensions", "x.ts"):   true,
		filepath.Join(dir, "work", ".agents", "skills", "a", "b"): true,
		filepath.Join(dir, "agent", "skills"):                     false,
		filepath.Join(dir, "agent", "auth.json"):                  false,
		filepath.Join(dir, "agent"):                               false,
		filepath.Join(dir, "work", "skills", "one"):               false,
		filepath.Join(dir, "work"):                                false,
		filepath.VolumeName(dir) + string(filepath.Separator):     false,
		filepath.Join(dir, "agent") + "/skills/../../work":        false,
		"skills/one": false,
		"":           false,
	} {
		if got := isResource(path); got != want {
			t.Errorf("%q: %v", path, got)
		}
	}
}

func TestBundle(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PI_DESKTOP_GO_HOME", filepath.Join(dir, "home"))
	t.Setenv("PI_CODING_AGENT_DIR", filepath.Join(dir, "agent"))
	from, to := filepath.Join(dir, "work", ".pi", "skills", "skill"), filepath.Join(dir, "agent", "skills", "skill")
	for name, text := range map[string]string{"SKILL.md": "one", "scripts/run": "\x00\x01", "node_modules/x": "x"} {
		path := filepath.Join(from, filepath.FromSlash(name))
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		_ = os.WriteFile(path, []byte(text), 0o700)
	}
	b, err := readBundle(protocol.BundleRead{Root: from})
	if err != nil || len(b.Files) != 2 {
		t.Fatal(b, err)
	}
	copied := protocol.Bundle{Root: to, Files: b.Files}
	if _, err := writeBundle(copied); err != nil {
		t.Fatal(err)
	}
	got, err := readBundle(protocol.BundleRead{Root: to, Brief: true})
	if err != nil || got.Mark != b.Mark || got.Files[0].Data != nil {
		t.Fatal(got, err)
	}
	if _, err := writeBundle(copied); err == nil {
		t.Fatal("it replaced what was not compared")
	}
	copied.Mark = got.Mark
	if _, err := writeBundle(copied); err != nil {
		t.Fatal(err)
	}
	if kept, _ := filepath.Glob(filepath.Join(trashDir(), "*-skill", "SKILL.md")); len(kept) != 1 {
		t.Fatal("the old one is gone")
	}
	for _, name := range []string{"../out", "/out", ""} {
		if _, err := writeBundle(protocol.Bundle{Root: to + "2", Files: []protocol.BundleFile{{Name: name}}}); err == nil {
			t.Fatalf("it wrote %q", name)
		}
	}
	one := filepath.Join(dir, "agent", "prompts", "one.md")
	if _, err := writeBundle(protocol.Bundle{Root: one, Files: []protocol.BundleFile{{Name: ".", Data: []byte("x")}}}); err != nil {
		t.Fatal(err)
	}
	if s, _ := os.ReadFile(one); string(s) != "x" {
		t.Fatal("a file by itself did not come")
	}
}
