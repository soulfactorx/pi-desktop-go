package desktop

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestInstall(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("for Linux")
	}
	home := filepath.Join(t.TempDir(), "a $b")
	exe := filepath.Join(t.TempDir(), "downloaded")
	if err := os.WriteFile(exe, []byte("program"), 0o600); err != nil {
		t.Fatal(err)
	}
	data := filepath.Join(home, "share")
	for range 2 { // once more over itself
		to, err := Install(exe, home, data, []byte("<svg/>"))
		if err != nil {
			t.Fatal(err)
		}
		if st, err := os.Stat(to); err != nil || st.Mode().Perm() != 0o755 {
			t.Errorf("%v %v", st, err)
		}
		exe = to
	}
	b, _ := os.ReadFile(filepath.Join(data, "applications", ID+".desktop"))
	if !strings.Contains(string(b), `a \\$b/.local/bin/pi-desktop"`) {
		t.Errorf("%s", b)
	}
}
