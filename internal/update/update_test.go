package update

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestNewer(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{
		{"0.1.10", "0.1.9", true}, {"0.1.9", "0.1.10", false}, {"0.1.9", "0.1.9", false}, {"1.0.0", "0.9.9", true},
		{"", "0.1.1", false}, {"0.2", "0.1.1", false}, {"0.1.x", "0.1.1", false}, {"../../0.1.2", "0.1.1", false},
	} {
		if newer(c.a, c.b) != c.want {
			t.Errorf("newer(%q, %q)", c.a, c.b)
		}
	}
}

func TestUpdate(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the program is a shell script here")
	}
	Version = "0.1.1"
	defer func() { Version = "dev" }()
	exe := filepath.Join(t.TempDir(), Server)
	if err := os.WriteFile(exe, []byte("old"), 0o700); err != nil {
		t.Fatal(err)
	}
	var m Manifest
	var program string
	var u *Updater
	var during []string // what was said to be fetched, at each fetch
	files := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asset := Server + "-" + runtime.GOOS + "-" + runtime.GOARCH
		switch r.URL.Path {
		case "/latest/download/" + asset + ".json":
			_ = json.NewEncoder(w).Encode(m)
		case "/download/v" + m.Version + "/" + asset + ".gz":
			during = append(during, u.Fetching())
			var b bytes.Buffer
			z := gzip.NewWriter(&b)
			_, _ = z.Write([]byte(program))
			_ = z.Close()
			_, _ = w.Write(b.Bytes())
		default:
			http.NotFound(w, r)
		}
	}))
	defer files.Close()
	started := make(chan string, 1)
	u = &Updater{name: Server, base: files.URL, exe: exe, client: files.Client(), start: func(exe string) error {
		started <- exe
		return nil
	}}
	release := func(version, code string) {
		program = code
		sum := sha256.Sum256([]byte(code))
		m = Manifest{version, hex.EncodeToString(sum[:])}
	}

	release("0.1.1", "#!/bin/sh\necho 0.1.1\n")
	if err := u.Check(t.Context()); err != nil || u.Ready() != "" {
		t.Fatal("the same version:", err)
	}
	if u.Apply() == nil {
		t.Fatal("applied nothing")
	}
	for what, spoil := range map[string]func(){
		"another file":  func() { program += "# more" },
		"does not run":  func() { release("0.1.2", "#!/bin/sh\nexit 1\n") },
		"other version": func() { release("0.1.2", "#!/bin/sh\necho 0.1.3\n") },
	} {
		release("0.1.2", "#!/bin/sh\necho 0.1.2\n")
		spoil()
		if err := u.Check(t.Context()); err == nil || u.Ready() != "" {
			t.Errorf("%s was taken", what)
		}
		if _, err := os.Stat(u.file()); err == nil {
			t.Errorf("%s was left", what)
		}
	}

	release("0.1.2", "#!/bin/sh\n[ \"$1\" = -check ] && echo 0.1.2\n")
	during = nil
	both := make(chan error, 2) // the hour's and the user's
	for range 2 {
		go func() { both <- u.Check(t.Context()) }()
	}
	if err := errors.Join(<-both, <-both); err != nil || u.Ready() != "0.1.2" {
		t.Fatal(err, u.Ready())
	}
	if len(during) != 1 || during[0] != "0.1.2" || u.Fetching() != "" {
		t.Fatal("fetched", during, u.Fetching())
	}
	if err := u.Apply(); err != nil {
		t.Fatal(err)
	}
	if got := <-started; got != exe {
		t.Fatal(got)
	}
	now, _ := os.ReadFile(exe)
	old, _ := os.ReadFile(exe + ".old")
	if !strings.Contains(string(now), "0.1.2") || string(old) != "old" {
		t.Fatalf("%s / %s", now, old)
	}
}

func TestTells(t *testing.T) {
	Version = "0.1.5"
	defer func() { Version = "dev" }()
	files := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/latest/download/pi-desktop-macos.json" {
			t.Errorf("asked for %s", r.URL)
		}
		w.Write([]byte(`{"version":"0.1.6"}`))
	}))
	defer files.Close()
	u := &Updater{name: "pi-desktop", base: files.URL, client: files.Client(), tells: true}
	if err := u.Check(t.Context()); err != nil || u.Newer() != "0.1.6" || u.Ready() != "" {
		t.Fatal(err, u.Newer(), u.Ready())
	}
}
