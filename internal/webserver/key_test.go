package webserver

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLocked(t *testing.T) {
	file := filepath.Join(t.TempDir(), "run", "web.key")
	key, err := Key(file)
	if err != nil || len(key) != 64 {
		t.Fatal(key, err)
	}
	if again, _ := Key(file); again != key {
		t.Fatal("another key the second time")
	}
	if st, _ := os.Stat(file); st.Mode().Perm()&0o077 != 0 && os.PathSeparator == '/' {
		t.Fatal(st.Mode())
	}
	h := Locked(key, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	get := func(path, value, host string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		r.Host = host
		if value != "" {
			r.AddCookie(&http.Cookie{Name: cookie, Value: value})
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	for _, c := range []struct {
		path, value, host string
		want              int
	}{
		{"/", "", "127.0.0.1:1", 401},
		{"/api/call/Notifies", "", "127.0.0.1:1", 401},
		{"/", "wrong", "127.0.0.1:1", 401},
		{"/open?key=wrong", "", "127.0.0.1:1", 401},
		{"/open?key=", "", "127.0.0.1:1", 401},
		{"/", key, "127.0.0.1:1", 200},
		{"/", key, "evil.example:1", 403},
		{KeyPath(key), "", "evil.example:1", 403},
		{KeyPath(key), "", "127.0.0.1:1", 303},
	} {
		if w := get(c.path, c.value, c.host); w.Code != c.want {
			t.Errorf("%s %q %s: %d, want %d", c.path, c.value, c.host, w.Code, c.want)
		}
	}
	if c := get(KeyPath(key), "", "localhost:1").Result().Cookies(); len(c) != 1 || c[0].Value != key || !c[0].HttpOnly {
		t.Errorf("%v", c)
	}
}
