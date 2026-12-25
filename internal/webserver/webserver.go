// Package webserver serves the UI to a browser: the pages, the App's methods
// at /api/call/<Method> and a session's events at /api/stream.
//
// It asks for no password, so it is for this machine only: whoever may call
// it can run programs through Pi. It answers only requests made to a
// loopback name, from pages it served itself.
package webserver

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/app"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
)

var errorType = reflect.TypeFor[error]()

// maxBody is room for a prompt with a few pictures.
const maxBody = 64 << 20

// Handler serves a, with the built pages ui.
func Handler(a *app.App, ui fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/call/{method}", func(w http.ResponseWriter, r *http.Request) { call(w, r, reflect.ValueOf(a)) })
	mux.HandleFunc("GET /api/stream", func(w http.ResponseWriter, r *http.Request) { stream(w, r, a) })
	mux.Handle("GET /", http.FileServerFS(ui))
	return Page(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if why := refuse(r); why != "" {
			http.Error(w, why, http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	}))
}

// refuse tells why a request isn't answered. A name that is not this
// machine's own means a site that had its name lead here (DNS rebinding);
// another Origin, or a cross-site request, a page of another site. That a
// program on this machine can still call is what development needs.
func refuse(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.Host)
	if err != nil {
		host = r.Host
	}
	if ip := net.ParseIP(strings.Trim(host, "[]")); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
		return "이 주소로는 열 수 없습니다"
	}
	if o := r.Header.Get("Origin"); o != "" {
		if u, err := url.Parse(o); err != nil || u.Host != r.Host {
			return "다른 페이지에서 온 요청입니다"
		}
	}
	if s := r.Header.Get("Sec-Fetch-Site"); strings.HasPrefix(r.URL.Path, "/api/") && s != "" && s != "same-origin" {
		return "다른 페이지에서 온 요청입니다"
	}
	return ""
}

func fail(w http.ResponseWriter, code int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}

// call calls a method with the arguments in the body, a JSON array.
func call(w http.ResponseWriter, r *http.Request, target reflect.Value) {
	m := target.MethodByName(r.PathValue("method"))
	if !m.IsValid() {
		fail(w, http.StatusNotFound, fmt.Errorf("모르는 메서드입니다: %s", r.PathValue("method")))
		return
	}
	// Only JSON: a form of another site can't send that without asking.
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		fail(w, http.StatusUnsupportedMediaType, fmt.Errorf("JSON이 필요합니다"))
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var raw []json.RawMessage
	if err == nil {
		err = json.Unmarshal(body, &raw)
	}
	if err == nil && len(raw) != m.Type().NumIn() {
		err = fmt.Errorf("인자는 %d개여야 합니다", m.Type().NumIn())
	}
	args := make([]reflect.Value, len(raw))
	for i := range raw {
		if err != nil {
			break
		}
		p := reflect.New(m.Type().In(i))
		err = json.Unmarshal(raw[i], p.Interface())
		args[i] = p.Elem()
	}
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	var result any
	for _, v := range m.Call(args) {
		if v.Type() == errorType {
			if !v.IsNil() {
				fail(w, http.StatusUnprocessableEntity, v.Interface().(error))
				return
			}
			continue
		}
		result = v.Interface()
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}

// stream sends a session as server-sent events. Each has as its id the last
// event in it: a browser that connects again sends that back.
func stream(w http.ResponseWriter, r *http.Request, a *app.App) {
	req := app.FollowRequest{Host: r.URL.Query().Get("host"), Session: r.URL.Query().Get("session")}
	after := r.Header.Get("Last-Event-ID")
	if after == "" {
		after = r.URL.Query().Get("after")
	}
	_, _ = fmt.Sscan(after, &req.After)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	rc := http.NewResponseController(w)
	last := req.After
	_ = app.Follow(r.Context(), a, req, func(b hosts.Batch) error {
		if b.Snapshot != nil {
			last = b.Snapshot.Seq
		}
		if n := len(b.Events); n > 0 {
			last = b.Events[n-1].Seq
		}
		data, err := json.Marshal(b)
		if err != nil {
			return err
		}
		_ = rc.SetWriteDeadline(time.Now().Add(time.Minute))
		if _, err := fmt.Fprintf(w, "id: %d\ndata: %s\n\n", last, data); err != nil {
			return err
		}
		return rc.Flush()
	})
}
