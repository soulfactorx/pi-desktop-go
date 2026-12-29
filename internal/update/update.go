// Package update has a program replace itself with its newest release on
// GitHub. The conversations are the daemon's and go on meanwhile.
package update

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
)

// Version is the release this program is of, set by cmd/build -version.
var Version = "dev"

const (
	// Server and Window are the programs that can update themselves.
	Server = "pi-desktop-server"
	Window = "pi-desktop"

	from    = "https://github.com/soulfactorx/pi-desktop-go/releases"
	fromEnv = "PI_DESKTOP_GO_RELEASES" // another place, for tests

	// UpdatedEnv is set for a program that was started in the place of an
	// older one, which has already opened a browser.
	UpdatedEnv = "PI_DESKTOP_GO_UPDATED"

	checkEvery = time.Hour
	maxSize    = 200 << 20
)

// Manifest is <asset>.json of a release, next to the program in <asset>.gz.
type Manifest struct {
	Version string `json:"version"`
	SHA256  string `json:"sha256"` // of the program, not of the .gz
}

// Updater fetches newer releases and starts them.
type Updater struct {
	name   string
	base   string
	exe    string
	client *http.Client
	start  func(exe string) error
	// tells: it only says that there is a newer one. macOS lets no program
	// be replaced that Apple doesn't know.
	tells bool
	// Quit ends the program, where a new one can't run in its process.
	Quit func()

	checking sync.Mutex // one Check at a time: they write the same file

	mu       sync.Mutex
	ready    string
	newer    string
	fetching string
}

// Releases is the address the releases are under.
func Releases() string {
	if other := os.Getenv(fromEnv); other != "" {
		return other
	}
	return from
}

// New returns the updater of the program called name, or nil for one that is
// no release, or that can't tell where it is: Termux from Google Play starts
// programs through Android's linker. For Windows and macOS there are no releases of
// the server.
func New(name string) *Updater {
	exe, err := os.Executable()
	if err == nil {
		exe, err = filepath.EvalSymlinks(exe)
	}
	if err != nil || Version == "dev" || (runtime.GOOS == "windows" || runtime.GOOS == "darwin") && name == Server || !strings.HasPrefix(filepath.Base(exe), name) {
		return nil
	}
	u := &Updater{name: name, base: Releases(), exe: exe, client: outbound.Client(15 * time.Minute), tells: runtime.GOOS == "darwin", Quit: func() { os.Exit(0) }}
	u.start = u.replace
	return u
}

// Run looks for releases until ctx ends, and starts a new one as soon as may
// says so.
func (u *Updater) Run(ctx context.Context, may func() bool) {
	next := time.Now()
	wait := 3 * time.Second
	for ; ; wait = 30 * time.Second {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		if !time.Now().Before(next) {
			if err := u.Check(ctx); err != nil {
				log.Print("업데이트를 확인하지 못했습니다: ", err)
				next = time.Now().Add(checkEvery / 6) // no internet, perhaps
			} else {
				next = time.Now().Add(checkEvery)
			}
		}
		if u.Ready() != "" && may() {
			if err := u.Apply(); err != nil {
				log.Print("업데이트하지 못했습니다: ", err)
			}
		}
	}
}

// Ready is the version that was fetched and can be started, if any.
func (u *Updater) Ready() string {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.ready
}

// Newer is the version that the user can fetch, if any, where the program
// only tells of it.
func (u *Updater) Newer() string {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.newer
}

// Fetching is the version that is being fetched now, if any.
func (u *Updater) Fetching() string {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.fetching
}

func (u *Updater) setFetching(version string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.fetching = version
}

func (u *Updater) setReady(version string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.ready = version
}

func (u *Updater) file() string {
	if runtime.GOOS == "windows" { // which runs only what is named so
		return u.exe + ".new.exe"
	}
	return u.exe + ".new"
}

// Check fetches the newest release if it is newer than this program, and
// has it try itself out. While another Check runs it waits for that one.
func (u *Updater) Check(ctx context.Context) error {
	u.checking.Lock()
	defer u.checking.Unlock()
	asset := fmt.Sprintf("%s-%s-%s", u.name, runtime.GOOS, runtime.GOARCH)
	if u.tells {
		asset = u.name + "-macos" // for all its processors
	}
	r, err := u.get(ctx, "/latest/download/"+asset+".json")
	if err != nil {
		return err
	}
	var m Manifest
	err = json.NewDecoder(io.LimitReader(r, 64<<10)).Decode(&m)
	r.Close()
	if err != nil {
		return err
	}
	if !newer(m.Version, Version) || m.Version == u.Ready() {
		return nil
	}
	if u.tells {
		u.mu.Lock()
		u.newer = m.Version
		u.mu.Unlock()
		return nil
	}
	u.setFetching(m.Version)
	defer u.setFetching("")
	// By its own name: "latest" may be another one by now.
	r, err = u.get(ctx, "/download/v"+m.Version+"/"+asset+".gz")
	if err != nil {
		return err
	}
	defer r.Close()
	u.setReady("")
	if err := u.fetch(r, m.SHA256); err != nil {
		_ = os.Remove(u.file())
		return err
	}
	// It runs here, and has all it needs inside.
	c, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	out, err := exec.CommandContext(c, u.file(), "-check").CombinedOutput()
	if err != nil || strings.TrimSpace(string(out)) != m.Version {
		_ = os.Remove(u.file())
		return fmt.Errorf("새 버전 %s이 여기서 돌지 않습니다: %v %s", m.Version, err, out)
	}
	u.setReady(m.Version)
	return nil
}

func (u *Updater) get(ctx context.Context, path string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.base+path, nil)
	if err != nil {
		return nil, err
	}
	r, err := u.client.Do(req)
	if err != nil {
		return nil, err
	}
	if r.StatusCode != http.StatusOK {
		r.Body.Close()
		return nil, fmt.Errorf("%s: %s", path, r.Status)
	}
	return r.Body, nil
}

// fetch writes the program in r, whose digest is want, next to this one.
func (u *Updater) fetch(r io.Reader, want string) error {
	z, err := gzip.NewReader(r)
	if err != nil {
		return err
	}
	_ = os.Remove(u.file()) // the one of an older try
	f, err := os.OpenFile(u.file(), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o700)
	if err != nil {
		return err
	}
	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, sum), io.LimitReader(z, maxSize))
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		return err
	}
	if got := hex.EncodeToString(sum.Sum(nil)); got != want {
		return errors.New("받은 파일이 릴리스와 다릅니다")
	}
	return nil
}

// Apply puts the fetched version in this one's place, which stays beside it
// as <name>.old, and starts it a moment later: a page that asked for it is
// to get its answer.
func (u *Updater) Apply() error {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.ready == "" {
		return errors.New("받아 둔 새 버전이 없습니다")
	}
	old := u.exe + ".old"
	if err := os.Rename(u.exe, old); err != nil {
		return err
	}
	if err := os.Rename(u.file(), u.exe); err != nil {
		return errors.Join(err, os.Rename(old, u.exe))
	}
	u.ready = ""
	time.AfterFunc(300*time.Millisecond, func() {
		if err := u.start(u.exe); err != nil {
			log.Print("새 버전을 시작하지 못했습니다. 다시 켜면 새 버전입니다: ", err)
		}
	})
	return nil
}

// newer compares versions such as 0.1.12.
func newer(a, b string) bool {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	if len(x) != len(y) {
		return false
	}
	for i := range x {
		n, err := strconv.Atoi(x[i])
		m, err2 := strconv.Atoi(y[i])
		if err != nil || err2 != nil {
			return false
		}
		if n != m {
			return n > m
		}
	}
	return false
}
