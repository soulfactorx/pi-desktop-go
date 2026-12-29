package app

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
)

func TestNoticesOn(t *testing.T) {
	home := filepath.Join(t.TempDir(), "new")
	t.Setenv(hostd.HomeEnv, home)
	a := &App{}
	if !a.NoticesOn() {
		t.Error("off before anybody said so")
	}
	for _, on := range []bool{false, true, false} {
		if err := a.SetNoticesOn(on); err != nil {
			t.Fatal(err)
		}
		if (&App{}).NoticesOn() != on { // another program sees it too
			t.Errorf("not kept: %v", on)
		}
	}
	if err := os.WriteFile(filepath.Join(home, "notices.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !a.NoticesOn() {
		t.Error("a broken file turned them off")
	}
}
