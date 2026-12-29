package webserver

import (
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"os"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/soulfactorx/pi-desktop-go/internal/app"
)

func TestDoor(t *testing.T) {
	dir := t.TempDir()
	a := app.New()
	ui := fstest.MapFS{"index.html": {Data: []byte("page")}}
	d := NewDoor(a, ui, dir)
	app.SetDoor(a, d)
	if d.SetAccess(true) == nil {
		t.Fatal("opened without a password")
	}
	password, err := d.NewPassword(false)
	if err != nil || len(password) != 17 {
		t.Fatal(password, err)
	}
	looks, _ := d.NewPassword(true)
	d.kept.Port = freePort(t)
	if err := d.SetAccess(true); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = d.SetAccess(false) }()
	if s := d.Access(); !s.On || s.Problem != "" || len(s.Fingerprint) != 95 {
		t.Fatalf("%+v", s)
	}
	base := "https://127.0.0.1:" + strconv.Itoa(d.kept.Port)
	browser := func() func(method, path, body string, header ...string) (int, string) {
		jar, _ := cookiejar.New(nil)
		c := &http.Client{Jar: jar, Transport: &http.Transport{DisableKeepAlives: true, TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}}
		return func(method, path, body string, header ...string) (int, string) {
			r, _ := http.NewRequest(method, base+path, strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			if len(header) == 2 {
				r.Header.Set(header[0], header[1])
			}
			w, err := c.Do(r)
			if err != nil {
				return 0, err.Error()
			}
			defer w.Body.Close()
			b, _ := io.ReadAll(w.Body)
			return w.StatusCode, string(b)
		}
	}
	check := func(what string, code int, do func(string, string, string, ...string) (int, string), method, path, body string, header ...string) {
		t.Helper()
		if got, said := do(method, path, body, header...); got != code {
			t.Errorf("%s: %d %s, want %d", what, got, said, code)
		}
	}

	if r, err := http.Get("http://" + strings.TrimPrefix(base, "https://")); err == nil {
		r.Body.Close()
		if r.StatusCode != 400 {
			t.Error("answers without encryption", r.StatusCode)
		}
	}
	stranger, owner, viewer := browser(), browser(), browser()
	check("the page", 200, stranger, "GET", "/", "")
	check("a stranger's call", 401, stranger, "POST", "/api/call/Notifies", "[]")
	check("a stranger's stream", 401, stranger, "GET", "/api/stream", "")
	check("wrong", 401, stranger, "POST", "/api/login", `{"password":"x"}`)
	check("empty", 401, stranger, "POST", "/api/login", `{}`)
	check("still a stranger", 401, stranger, "POST", "/api/call/Notifies", "[]")

	check("sign in", 200, owner, "POST", "/api/login", `{"password":" `+strings.ToUpper(password)+`"}`)
	check("call", 200, owner, "POST", "/api/call/Notifies", "[]")
	check("another site", 403, owner, "POST", "/api/call/Notifies", "[]", "Origin", "https://evil.example")
	check("passwords from afar", 403, owner, "POST", "/api/call/NewPassword", "[false]")
	check("closing from afar", 403, owner, "POST", "/api/call/SetAccess", "[false]")
	check("its notices from afar", 403, owner, "POST", "/api/call/SetNoticesOn", "[false]")

	check("viewer signs in", 200, viewer, "POST", "/api/login", `{"password":"`+looks+`"}`)
	check("viewer looks", 200, viewer, "POST", "/api/call/UpdateStatus", "[]")
	for method, args := range map[string]string{
		"Send":          `["local","x",{"type":"prompt","message":"get_state"}]`,
		"OpenSession":   `["local",{"cwd":"/"}]`,
		"OpenTerminal":  `["local",{}]`,
		"WriteTerminal": `["local","x","y"]`,
		"ListDir":       `["local","/"]`,
		"SaveHost":      `["",{}]`,
		"ApplyUpdate":   `[]`,
		"CheckUpdate":   `[]`,
		"Access":        `[]`,
	} {
		check("viewer: "+method, 403, viewer, "POST", "/api/call/"+method, args)
	}

	// The program starts again: who was in still is.
	print := d.Access().Fingerprint
	d.mu.Lock()
	d.closeLocked()
	d.mu.Unlock()
	d = NewDoor(a, ui, dir)
	if d.Access().Fingerprint != print {
		t.Error("another certificate")
	}
	check("after a restart", 200, owner, "POST", "/api/call/Notifies", "[]")

	if err := d.RemoveViewer(); err != nil {
		t.Fatal(err)
	}
	check("viewer is out", 401, viewer, "POST", "/api/call/UpdateStatus", "[]")
	check("viewer's password is gone", 401, viewer, "POST", "/api/login", `{"password":"`+looks+`"}`)
	check("the owner stays", 200, owner, "POST", "/api/call/Notifies", "[]")
	check("sign out", 200, owner, "POST", "/api/logout", "")
	check("signed out", 401, owner, "POST", "/api/call/Notifies", "[]")

	b, _ := os.ReadFile(d.file())
	if strings.Contains(string(b), password) {
		t.Error("the password is in the file")
	}
}

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}
