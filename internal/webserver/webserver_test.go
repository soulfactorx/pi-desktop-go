package webserver

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/soulfactorx/pi-desktop-go/internal/app"
)

func TestWhoIsAnswered(t *testing.T) {
	h := Handler(app.New(), fstest.MapFS{"index.html": {Data: []byte("page")}})
	for name, c := range map[string]struct {
		host, method, path, body string
		header                   map[string]string
		want                     int
	}{
		"page":          {"127.0.0.1:1", "GET", "/", "", nil, 200},
		"call":          {"localhost:1", "POST", "/api/call/Notifies", "[]", nil, 200},
		"own origin":    {"localhost:1", "POST", "/api/call/Notifies", "[]", map[string]string{"Origin": "http://localhost:1"}, 200},
		"other name":    {"evil.example:1", "POST", "/api/call/Notifies", "[]", nil, 403},
		"other origin":  {"localhost:1", "POST", "/api/call/Notifies", "[]", map[string]string{"Origin": "https://evil.example"}, 403},
		"no origin":     {"localhost:1", "POST", "/api/call/Notifies", "[]", map[string]string{"Origin": "null"}, 403},
		"cross stream":  {"localhost:1", "GET", "/api/stream", "", map[string]string{"Sec-Fetch-Site": "cross-site"}, 403},
		"image":         {"localhost:1", "GET", "/api/call/Notifies", "", nil, 404},
		"form":          {"localhost:1", "POST", "/api/call/Notifies", "[]", map[string]string{"Content-Type": "text/plain"}, 415},
		"unknown":       {"localhost:1", "POST", "/api/call/Stop", "[]", nil, 404},
		"few arguments": {"localhost:1", "POST", "/api/call/Sessions", "[]", nil, 400},
	} {
		r := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
		r.Host = c.host
		r.Header.Set("Content-Type", "application/json")
		for k, v := range c.header {
			r.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != c.want {
			t.Errorf("%s: %d %s, want %d", name, w.Code, w.Body, c.want)
		}
	}
}

func TestWindowCalls(t *testing.T) {
	h := Window(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	for name, c := range map[string]struct {
		method, path, client string
		want                 int
	}{
		"the runtime": {"POST", "/wails/runtime", "x", 200},
		"an image":    {"GET", "/wails/runtime?object=0", "", 403},
		"a form":      {"POST", "/wails/runtime", "", 403},
		"a script":    {"GET", "/wails/runtime.js", "", 200},
	} {
		r := httptest.NewRequest(c.method, c.path, nil)
		if c.client != "" {
			r.Header.Set("x-wails-client-id", c.client)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != c.want {
			t.Errorf("%s: %d", name, w.Code)
		}
	}
}
