package remote

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
)

// TestWSL reaches a real Linux inside this Windows (CI): the variables name
// it and the daemon's program for it.
func TestWSL(t *testing.T) {
	name, daemon := os.Getenv("PI_DESKTOP_TEST_WSL"), os.Getenv("PI_DESKTOP_TEST_WSL_DAEMON")
	if name == "" {
		t.Skip("no WSL named")
	}
	if list := WSLs(); !slices.Contains(list, name) {
		t.Fatalf("%q", list)
	}
	// As if it was fetched from the release.
	b, err := os.ReadFile(daemon)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(b)
	digest := hex.EncodeToString(sum[:])
	t.Setenv(hostd.HomeEnv, t.TempDir())
	dir := filepath.Join(hostd.Home(), "hosts")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "linux-amd64-"+digest[:12]), b, 0o600); err != nil {
		t.Fatal(err)
	}
	defer func(o func() map[string]string) { others = o }(others)
	others = func() map[string]string { return map[string]string{"linux-amd64": digest} }

	var id string
	for range 2 { // the second finds the daemon of the first
		h := hosts.NewFar(Connector(WSL(name).Shell, func(s string) string { return s }))
		info, err := h.Info(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%+v", info)
		if info.Platform != "linux" {
			t.Fatal(info.Platform)
		}
		now := info.HomeDir
		if id != "" && id != now {
			t.Fatal(now)
		}
		id = now
		if out, err := h.Outdated(t.Context()); out || err != nil {
			t.Fatal(out, err)
		}
		h.Close()
	}
}
