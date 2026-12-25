package outbound

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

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
