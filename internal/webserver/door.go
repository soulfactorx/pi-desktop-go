package webserver

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/app"
)

// Door serves the app to other devices: over TLS only, and to nobody without
// a password. The passwords are made up here, never chosen: too long to be
// guessed, so a plain hash keeps them, and no count of the wrong ones is
// needed.
type Door struct {
	a   *app.App
	ui  fs.FS
	dir string

	mu          sync.Mutex
	kept        kept
	server      *http.Server
	problem     string
	fingerprint string
}

// kept is what outlives the program.
type kept struct {
	On     bool   `json:"on"`
	Port   int    `json:"port,omitempty"` // stays the same, as browsers remember it
	Full   string `json:"full,omitempty"` // hashes of the passwords
	Viewer string `json:"viewer,omitempty"`
	// Sessions are the sign-ins, by the hash of the cookie.
	Sessions map[string]signIn `json:"sessions,omitempty"`
}

type signIn struct {
	Until  time.Time `json:"until"`
	Viewer bool      `json:"viewer,omitempty"`
}

const (
	doorPort   = 34119
	doorCookie = "pi_desktop_go_door"
	signInLife = 30 * 24 * time.Hour
	wrongDelay = 700 * time.Millisecond
)

// NewDoor opens the app to other devices if it was left open. What it keeps
// is in dir.
func NewDoor(a *app.App, ui fs.FS, dir string) *Door {
	d := &Door{a: a, ui: ui, dir: dir}
	b, err := os.ReadFile(d.file())
	if err == nil {
		err = json.Unmarshal(b, &d.kept)
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Print("other devices: ", err)
		d.kept = kept{} // closed, then
	}
	if d.kept.On {
		d.mu.Lock()
		d.openLocked()
		d.mu.Unlock()
	}
	return d
}

func (d *Door) file() string { return filepath.Join(d.dir, "access.json") }

func (d *Door) saveLocked() error {
	b, err := json.Marshal(d.kept)
	if err != nil {
		return err
	}
	return writeSecret(d.file(), b)
}

func (d *Door) Access() app.Access {
	d.mu.Lock()
	defer d.mu.Unlock()
	s := app.Access{On: d.kept.On, Problem: d.problem, Addresses: []string{}, Password: d.kept.Full != "", Viewer: d.kept.Viewer != ""}
	if d.server != nil {
		s.Fingerprint = d.fingerprint
		for _, ip := range addresses() {
			s.Addresses = append(s.Addresses, "https://"+net.JoinHostPort(ip.String(), strconv.Itoa(d.kept.Port)))
		}
	}
	return s
}

func (d *Door) SetAccess(on bool) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if on && d.kept.Full == "" {
		return errors.New("비밀번호를 먼저 만드세요")
	}
	d.kept.On = on
	d.closeLocked()
	if on {
		d.openLocked()
	}
	return d.saveLocked()
}

func (d *Door) NewPassword(viewer bool) (string, error) {
	password := newPassword()
	return password, d.change(viewer, hashed(password))
}

func (d *Door) RemoveViewer() error { return d.change(true, "") }

// change sets a password's hash. Who came in with the one before is out,
// also from what is open now: the server starts again.
func (d *Door) change(viewer bool, hash string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if viewer {
		d.kept.Viewer = hash
	} else {
		d.kept.Full = hash
	}
	for id, s := range d.kept.Sessions {
		if s.Viewer == viewer {
			delete(d.kept.Sessions, id)
		}
	}
	if d.server != nil {
		d.closeLocked()
		d.openLocked()
	}
	return d.saveLocked()
}

func (d *Door) closeLocked() {
	if d.server != nil {
		_ = d.server.Close()
		d.server = nil
	}
	d.problem = ""
}

func (d *Door) openLocked() {
	cert, print, err := certificate(filepath.Join(d.dir, "access.pem"))
	if err != nil {
		d.problem = "인증서를 만들지 못했습니다: " + err.Error()
		return
	}
	l, err := d.listen()
	if err != nil {
		d.problem = fmt.Sprintf("포트를 열지 못했습니다: %v", err)
		return
	}
	d.kept.Port = l.Addr().(*net.TCPAddr).Port
	d.fingerprint = print
	d.server = &http.Server{
		Handler:           d.handler(),
		TLSConfig:         &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12},
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// Each browser that warns of the certificate would be an error here.
		ErrorLog: log.New(io.Discard, "", 0),
	}
	go func(s *http.Server) { _ = s.ServeTLS(l, "", "") }(d.server)
}

// listen takes the port of the last time, or at first one that is free.
func (d *Door) listen() (net.Listener, error) {
	if d.kept.Port != 0 {
		return net.Listen("tcp", ":"+strconv.Itoa(d.kept.Port))
	}
	l, err := net.Listen("tcp", ":"+strconv.Itoa(doorPort))
	if err != nil {
		return net.Listen("tcp", ":0")
	}
	return l, nil
}

func (d *Door) handler() http.Handler {
	full, viewer := routes(d.a, d.ui, mayFromAfar), routes(d.a, d.ui, mayView)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/session", func(w http.ResponseWriter, r *http.Request) {
		s, ok := d.who(r)
		answer(w, map[string]bool{"signedIn": ok, "viewer": s.Viewer, "afar": true})
	})
	mux.HandleFunc("POST /api/login", d.login)
	mux.HandleFunc("POST /api/logout", d.logout)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		s, ok := d.who(r)
		switch {
		case !ok:
			fail(w, http.StatusUnauthorized, errors.New("로그인이 필요합니다"))
		case s.Viewer:
			viewer.ServeHTTP(w, r)
		default:
			full.ServeHTTP(w, r)
		}
	})
	// The pages are the same for everybody and have nothing of the user's.
	mux.Handle("/", http.FileServerFS(d.ui))
	return Page(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// By any name: with a name of its own that leads here, another site
		// has no cookie of this one.
		if why := refuseOrigin(r); why != "" {
			http.Error(w, why, http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	}))
}

// who tells whose sign-in a request carries.
func (d *Door) who(r *http.Request) (signIn, bool) {
	c, err := r.Cookie(doorCookie)
	if err != nil {
		return signIn{}, false
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	s, ok := d.kept.Sessions[hashed(c.Value)]
	if !ok || time.Now().After(s.Until) {
		return signIn{}, false
	}
	return s, true
}

func (d *Door) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Password string `json:"password"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&in)
	// As it may have been typed from another screen.
	given := hashed(strings.ToLower(strings.TrimSpace(in.Password)))
	is := func(hash string) bool {
		return hash != "" && subtle.ConstantTimeCompare([]byte(given), []byte(hash)) == 1
	}
	d.mu.Lock()
	full, viewer := is(d.kept.Full), is(d.kept.Viewer)
	if !full && !viewer {
		d.mu.Unlock()
		time.Sleep(wrongDelay)
		fail(w, http.StatusUnauthorized, errors.New("비밀번호가 다릅니다"))
		return
	}
	defer d.mu.Unlock()
	id := rand.Text()
	now := time.Now()
	for k, s := range d.kept.Sessions {
		if now.After(s.Until) {
			delete(d.kept.Sessions, k)
		}
	}
	if d.kept.Sessions == nil {
		d.kept.Sessions = map[string]signIn{}
	}
	d.kept.Sessions[hashed(id)] = signIn{Until: now.Add(signInLife), Viewer: !full}
	if err := d.saveLocked(); err != nil {
		fail(w, http.StatusInternalServerError, err)
		return
	}
	setDoorCookie(w, id, int(signInLife.Seconds()))
	answer(w, true)
}

func (d *Door) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(doorCookie); err == nil {
		d.mu.Lock()
		delete(d.kept.Sessions, hashed(c.Value))
		err := d.saveLocked()
		d.mu.Unlock()
		if err != nil {
			fail(w, http.StatusInternalServerError, err)
			return
		}
	}
	setDoorCookie(w, "", -1)
	answer(w, true)
}

func setDoorCookie(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: doorCookie, Value: value, Path: "/", MaxAge: age, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
}

func hashed(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// newPassword is 15 letters and digits (74 bits) that aren't mistaken for one
// another when typed from another screen.
func newPassword() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789" // 31
	var b strings.Builder
	for n := 0; n < 15; {
		raw := make([]byte, 1)
		_, _ = rand.Read(raw) // never fails
		if raw[0] >= 248 {    // 8 * 31: so that each is as likely
			continue
		}
		if n > 0 && n%5 == 0 {
			b.WriteByte('-')
		}
		b.WriteByte(letters[raw[0]%31])
		n++
	}
	return b.String()
}

// mayFromAfar keeps who comes in, and how, a matter of this machine: a
// device that is lost could otherwise shut its owner out.
func mayFromAfar(method string, _ []json.RawMessage) error {
	if slices.Contains([]string{"Access", "SetAccess", "NewPassword", "RemoveViewer", "SetAutoStart", "SetNoticesOn"}, method) {
		return errors.New("앱이 켜진 기기에서만 바꿀 수 있습니다")
	}
	return nil
}

// mayView lets through only what shows the open conversations.
func mayView(method string, args []json.RawMessage) error {
	switch method {
	case "Hosts", "HostInfo", "PiStatus", "Sessions", "UpdateStatus":
		return nil
	case "Send":
		// The commands of Pi's that only read.
		var c map[string]json.RawMessage
		var kind string
		if len(args) == 3 && json.Unmarshal(args[2], &c) == nil && json.Unmarshal(c["type"], &kind) == nil && strings.HasPrefix(kind, "get_") {
			return nil
		}
	}
	return errors.New("보기 전용으로 들어왔습니다")
}
