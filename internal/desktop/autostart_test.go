package desktop

import (
	"runtime"
	"strings"
	"testing"
)

func TestAutostart(t *testing.T) {
	s := Autostart{Exe: `/a b/it's $1 & <x>`, Args: []string{"-hidden"}, Home: t.TempDir()}
	for goos, want := range map[string]string{
		"linux":   `Exec="/a b/it's \\$1 & <x>" -hidden`,
		"darwin":  `<string>/a b/it&#39;s $1 &amp; &lt;x&gt;</string><string>-hidden</string>`,
		"android": `exec '/a b/it'\''s $1 & <x>' -hidden`,
	} {
		if got := s.content(goos); !strings.Contains(got, want) {
			t.Errorf("%s: %s", goos, got)
		}
	}
	if runtime.GOOS == "windows" {
		return // the registry is the user's own
	}
	t.Setenv("XDG_CONFIG_HOME", "")
	for _, on := range []bool{true, true, false, false} {
		if err := s.Set(on); err != nil {
			t.Fatal(err)
		}
		if now, err := s.On(); err != nil || now != on {
			t.Fatal(now, err)
		}
	}
}
