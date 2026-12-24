package webserver

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

const cookie = "pi_desktop_go"

// Locked lets in only browsers that opened the address with the key once
// (KeyPath). Being on this machine is not enough where others share it: on
// a phone every app can reach 127.0.0.1, and whoever is let in can run
// programs through Pi.
func Locked(key string, next http.Handler) http.Handler {
	is := func(s string) bool { return subtle.ConstantTimeCompare([]byte(s), []byte(key)) == 1 }
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if why := refuse(r); why != "" {
			http.Error(w, why, http.StatusForbidden)
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/open" && is(r.URL.Query().Get("key")) {
			http.SetCookie(w, &http.Cookie{Name: cookie, Value: key, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: 400 * 24 * 3600})
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		if c, err := r.Cookie(cookie); err != nil || !is(c.Value) {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, "pi-desktop-server가 보여 준 주소(열쇠가 붙은 주소)로 여세요.\n")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// KeyPath is where on the server the key is given in.
func KeyPath(key string) string { return "/open?key=" + key }

// Key reads the key kept in file, or makes one that only this user can read.
func Key(file string) (string, error) {
	b, err := os.ReadFile(file)
	if key := strings.TrimSpace(string(b)); err == nil && len(key) == 64 {
		return key, nil
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return "", err
	}
	raw := make([]byte, 32)
	_, _ = rand.Read(raw) // never fails
	key := hex.EncodeToString(raw)
	return key, os.WriteFile(file, []byte(key), 0o600)
}
