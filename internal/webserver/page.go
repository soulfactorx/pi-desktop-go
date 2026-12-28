package webserver

import "net/http"

// policy is what a page may load. A conversation is written by a model, and
// by what it read: whatever of it might get into the page as HTML can't
// reach the App or the network with it.
const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; " +
	"font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// Page sets how the pages behave, in the window and in a browser alike.
func Page(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", policy)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// Window guards Wails' own endpoint, through which a window's page calls Go.
// Wails lets any request in, an <img> with the call in its address too. Only
// the runtime's own requests pass: a POST with a header that nothing but a
// script of the page can set.
func Window(next http.Handler) http.Handler {
	return Page(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/wails/runtime" && (r.Method != http.MethodPost || r.Header.Get("x-wails-client-id") == "") {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	}))
}
