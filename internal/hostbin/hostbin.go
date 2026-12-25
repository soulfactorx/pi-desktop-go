// Package hostbin carries pi-desktop-host, the daemon's program, inside the
// app. The daemon outlives the app and may be older than it, so it is a file
// of its own, in a folder named for its content.
package hostbin

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
)

//go:embed all:bin
var files embed.FS

// Env names another program to use, for development.
const Env = "PI_DESKTOP_GO_HOST_BIN"

// Path gives the program, put on the disk when it isn't there yet, and its
// build (see hostd.Build).
func Path() (path, build string, err error) {
	if p := os.Getenv(Env); p != "" {
		b, err := os.ReadFile(p)
		return p, digest(b), err
	}
	name := "pi-desktop-host"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	b, err := files.ReadFile("bin/" + name)
	if err != nil {
		return "", "", errors.New("이 빌드에는 pi-desktop-host가 들어 있지 않습니다. `go run ./cmd/build`로 빌드하거나 " + Env + "를 지정하세요")
	}
	build = digest(b)
	path = filepath.Join(hostd.Home(), "bin", build, name)
	if have, err := os.ReadFile(path); err == nil && digest(have) == build {
		return path, build, nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", "", err
	}
	// Whole or not at all: two windows may do this at once.
	tmp, err := os.CreateTemp(filepath.Dir(path), "new-*")
	if err != nil {
		return "", "", err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(b)
	if err = errors.Join(err, tmp.Chmod(0o700), tmp.Close()); err != nil {
		return "", "", err
	}
	return path, build, os.Rename(tmp.Name(), path)
}

// Others are the digests of the daemon's programs for other systems, by names
// such as linux-amd64, that were built with this app for its release.
func Others() map[string]string {
	var m map[string]string
	b, _ := files.ReadFile("bin/others.json")
	_ = json.Unmarshal(b, &m)
	return m
}

func digest(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])[:12]
}
