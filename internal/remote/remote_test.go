package remote

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostbin"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
	"github.com/soulfactorx/pi-desktop-go/internal/update"
)

// This test program is the daemon's program too.
func TestMain(m *testing.M) {
	if len(os.Args) == 2 {
		switch os.Args[1] {
		case "daemon":
			_ = hostd.RunDaemon()
			return
		case "connect":
			_ = hostd.Connect(os.Stdin, os.Stdout)
			return
		case "version":
			_, _ = os.Stdout.WriteString(hostd.Version + " " + hostd.Build() + "\n")
			return
		}
	}
	os.Exit(m.Run())
}

// there is another machine: a home of its own on this one.
func there(t *testing.T) (string, Shell, *[]string) {
	if runtime.GOOS == "windows" {
		t.Skip("no sh here")
	}
	home, err := os.MkdirTemp("", "far") // short: it holds a socket
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(home) })
	scripts := &[]string{}
	return home, func(ctx context.Context, script string) *exec.Cmd {
		*scripts = append(*scripts, script)
		cmd := exec.CommandContext(ctx, "sh", "-c", script)
		cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + home, "PI_DESKTOP_IDLE_SHUTDOWN_MS=300"}
		return cmd
	}, scripts
}

func TestConnector(t *testing.T) {
	self, _ := os.Executable()
	t.Setenv(hostbin.Env, self)
	home, shell, scripts := there(t)
	down := false
	line := func(ctx context.Context, script string) *exec.Cmd {
		if down {
			return exec.Command("sh", "-c", "echo gone >&2; exit 255")
		}
		return shell(ctx, script)
	}
	connector := Connector(line, func(s string) string { return "explained: " + s })
	h := hosts.NewFar(connector)
	info, err := h.Info(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if info.HomeDir != home {
		t.Fatal(info.HomeDir)
	}
	if out, _ := h.Outdated(t.Context()); out {
		t.Fatal("the daemon there is not the one that was sent")
	}
	if len(*scripts) != 3 {
		t.Fatal("look, send, connect:", len(*scripts))
	}
	h.Close()

	// The program is there now.
	*scripts = nil
	h = hosts.NewFar(Connector(line, nil))
	if _, err := h.Info(t.Context()); err != nil || len(*scripts) != 2 {
		t.Fatal(err, len(*scripts))
	}
	h.Close()

	// A machine that is off is not called again at once, but when told to.
	down = true
	h = hosts.NewFar(connector)
	_, err = h.Info(t.Context())
	if err == nil {
		t.Fatal("no error")
	}
	_, err = h.Info(t.Context())
	if err == nil || !strings.Contains(err.Error(), "explained: gone") {
		// The connector knew the place, so the first try was to connect.
		h.Hurry()
		if _, err = h.Info(t.Context()); err == nil || !strings.Contains(err.Error(), "explained: gone") {
			t.Fatal(err)
		}
	}
	down = false
	if _, again := h.Info(t.Context()); again == nil {
		t.Fatal("called at once")
	}
	h.Hurry()
	if _, err := h.Info(t.Context()); err != nil {
		t.Fatal(err)
	}
	h.Close()
	time.Sleep(500 * time.Millisecond) // the daemon ends by itself
}

func TestProgramOfRelease(t *testing.T) {
	t.Setenv(hostd.HomeEnv, t.TempDir())
	code := []byte("a program")
	sum := sha256.Sum256(code)
	digest := hex.EncodeToString(sum[:])
	defer func(o func() map[string]string) { others = o }(others)
	others = func() map[string]string { return map[string]string{"plan9-mips": digest} }
	asked := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		if r.URL.Path != "/download/v"+update.Version+"/pi-desktop-host-plan9-mips.gz" {
			t.Error(r.URL.Path)
		}
		var b bytes.Buffer
		z := gzip.NewWriter(&b)
		_, _ = z.Write(code)
		_ = z.Close()
		_, _ = w.Write(b.Bytes())
	}))
	defer server.Close()
	t.Setenv("PI_DESKTOP_GO_RELEASES", server.URL)
	for range 2 {
		file, build, err := program(t.Context(), "plan9-mips")
		if err != nil || build != digest[:12] {
			t.Fatal(build, err)
		}
		if b, _ := os.ReadFile(file); !bytes.Equal(b, code) {
			t.Fatalf("%s", b)
		}
	}
	if asked != 1 {
		t.Fatal("fetched", asked, "times")
	}
	if _, _, err := program(t.Context(), "plan9-386"); err == nil {
		t.Fatal("a program for an unknown system")
	}
	_ = os.RemoveAll(filepath.Join(hostd.Home(), "hosts"))
	code = []byte("another")
	if _, _, err := program(t.Context(), "plan9-mips"); err == nil {
		t.Fatal("took another program")
	}
}

func TestWords(t *testing.T) {
	system, folder, have := parse("Welcome!\r\npi-desktop-system Linux aarch64 Android\npi-desktop-folder /data/a b/bin\npi-desktop-have /x/1/pi-desktop-host\n")
	if system != "android-arm64" || folder != "/data/a b/bin" || !slices.Equal(have, []string{"/x/1/pi-desktop-host"}) {
		t.Error(system, folder, have)
	}
	for in, want := range map[string]string{"Linux x86_64 GNU/Linux": "linux-amd64", "Darwin arm64": "darwin-arm64", "Linux armv7l GNU/Linux": "", "MINGW64_NT x86_64 Msys": ""} {
		if got := systemOf(strings.Fields(in)); got != want {
			t.Errorf("%s: %s", in, got)
		}
	}
	for _, s := range []SSH{{"a", "me@10.0.0.2", 0}, {"a", "pc", 22}, {"집 PC", "me@[::1]", 0}} {
		if err := s.Check(); err != nil {
			t.Error(s, err)
		}
	}
	for _, s := range []SSH{{"", "pc", 0}, {"a", "-oProxyCommand=x", 0}, {"a", "a b", 0}, {"a", "a;b", 0}, {"a", "$(x)", 0}, {"a", "pc", 70000}, {"a", "", 0}} {
		if s.Check() == nil {
			t.Error(s)
		}
	}
	if got := names([]byte("\xff\xfeU\x00b\x00\r\x00\n\x00d\x00o\x00c\x00k\x00e\x00r\x00-\x00d\x00e\x00s\x00k\x00t\x00o\x00p\x00\r\x00\n\x00")); !slices.Equal(got, []string{"Ub"}) {
		t.Errorf("%q", got)
	}
	if got := ExplainSSH(errors.New("me@pc: Permission denied (publickey).").Error()); !strings.HasPrefix(got, "키로 로그인") {
		t.Error(got)
	}
}
