package push

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// browser is the receiving side, as RFC 8291 describes it.
type browser struct {
	key  *ecdh.PrivateKey
	auth []byte
}

func newBrowser() browser {
	key, _ := ecdh.P256().GenerateKey(rand.Reader)
	return browser{key, []byte("0123456789abcdef")}
}

func (b browser) subscription(endpoint string) Subscription {
	s := Subscription{Endpoint: endpoint}
	s.Keys.Auth = base64.RawURLEncoding.EncodeToString(b.auth)
	s.Keys.P256dh = base64.RawURLEncoding.EncodeToString(b.key.PublicKey().Bytes())
	return s
}

func (b browser) read(t *testing.T, body []byte) string {
	t.Helper()
	salt, sender, sealed := body[:16], body[21:21+int(body[20])], body[21+int(body[20]):]
	from, err := ecdh.P256().NewPublicKey(sender)
	if err != nil {
		t.Fatal(err)
	}
	secret, _ := b.key.ECDH(from)
	derive := func(secret, salt []byte, info string, n int) []byte {
		k, err := hkdf.Key(sha256.New, secret, salt, info, n)
		if err != nil {
			t.Fatal(err)
		}
		return k
	}
	ikm := derive(secret, b.auth, "WebPush: info\x00"+string(b.key.PublicKey().Bytes())+string(sender), 32)
	block, _ := aes.NewCipher(derive(ikm, salt, "Content-Encoding: aes128gcm\x00", 16))
	gcm, _ := cipher.NewGCM(block)
	plain, err := gcm.Open(nil, derive(ikm, salt, "Content-Encoding: nonce\x00", 12), sealed, nil)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSuffix(strings.TrimRight(string(plain), "\x00"), "\x02")
}

func TestSend(t *testing.T) {
	phone := newBrowser()
	got := make(chan string, 1)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/gone":
			w.WriteHeader(http.StatusGone)
		case "/busy":
			http.Error(w, "later", http.StatusServiceUnavailable)
		default:
			body, _ := io.ReadAll(r.Body)
			if !strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") || r.Header.Get("Urgency") != "high" || r.Header.Get("TTL") == "0" {
				t.Error(r.Header)
			}
			got <- phone.read(t, body)
			w.WriteHeader(http.StatusCreated)
		}
	}))
	defer server.Close()
	file := filepath.Join(t.TempDir(), "a", "push.json")
	c := New(file)
	c.client = server.Client()
	key, err := c.Key()
	if err != nil || len(key) != 87 {
		t.Fatal(key, err)
	}
	if n, err := c.Send(t.Context(), Message{}); n != 0 || err != nil {
		t.Fatal("no browser yet:", n, err)
	}
	if c.Subscribe(phone.subscription("http://plain.example/")) == nil {
		t.Fatal("took an address that isn't https")
	}
	for _, path := range []string{"/ok", "/ok", "/gone", "/busy"} {
		if err := c.Subscribe(phone.subscription(server.URL + path)); err != nil {
			t.Fatal(err)
		}
	}
	n, err := c.Send(t.Context(), Message{Title: "일", Text: "작업을 마쳤습니다", Session: "s"})
	if n != 1 || err == nil || !strings.Contains(err.Error(), "503") {
		t.Fatal(n, err)
	}
	var m Message
	if json.Unmarshal([]byte(<-got), &m) != nil || m != (Message{"일", "작업을 마쳤습니다", "s"}) {
		t.Fatal(m)
	}

	// Another start has the same key, and all but the one that is gone.
	again := New(file)
	if k, _ := again.Key(); k != key {
		t.Fatal("another key")
	}
	var left []string
	for _, s := range again.kept.Subscriptions {
		left = append(left, strings.TrimPrefix(s.Endpoint, server.URL))
	}
	if !slices.Equal(left, []string{"/ok", "/busy"}) {
		t.Fatal(left)
	}
	if st, _ := os.Stat(file); runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Fatal(st.Mode())
	}
}

func TestNameservers(t *testing.T) {
	file := filepath.Join(t.TempDir(), "resolv.conf")
	_ = os.WriteFile(file, []byte("# mine\nnameserver 9.9.9.9\nnameserver x\noptions rotate\n"), 0o600)
	if got := nameservers(file); !slices.Equal(got, []string{"9.9.9.9:53", "1.1.1.1:53", "8.8.8.8:53"}) {
		t.Fatal(got)
	}
	if got := nameservers(file + "-none"); len(got) != 2 {
		t.Fatal(got)
	}
	// Each is asked in its turn.
	r := resolver([]string{"127.0.0.1:1", "127.0.0.1:2"})
	for _, want := range []string{"127.0.0.1:1", "127.0.0.1:2", "127.0.0.1:1"} {
		conn, err := r.Dial(context.Background(), "udp", "ignored")
		if err != nil {
			t.Fatal(err)
		}
		if conn.RemoteAddr().String() != want {
			t.Fatal(conn.RemoteAddr())
		}
		conn.Close()
	}
}
