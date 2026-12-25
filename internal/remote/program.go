package remote

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostbin"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
	"github.com/soulfactorx/pi-desktop-go/internal/update"
)

var others = hostbin.Others // another in tests

// program gives the daemon's program for a system such as linux-amd64, and
// its build. This system's own is inside the app. The others are files of the
// app's release; the app knows their digests from when it was built.
func program(ctx context.Context, system string) (file, build string, err error) {
	if system == runtime.GOOS+"-"+runtime.GOARCH {
		return hostbin.Path()
	}
	digest := others()[system]
	if digest == "" {
		return "", "", fmt.Errorf("이 빌드에는 %s용 데몬이 없습니다. 릴리스된 앱을 쓰세요", system)
	}
	build = digest[:12]
	file = filepath.Join(hostd.Home(), "hosts", system+"-"+build)
	if exists(file) {
		return file, build, nil
	}
	url := update.Releases() + "/download/v" + update.Version + "/pi-desktop-host-" + system + ".gz"
	if err := fetch(ctx, url, digest, file); err != nil {
		return "", "", fmt.Errorf("%s용 데몬을 받지 못했습니다: %w", system, err)
	}
	return file, build, nil
}

func fetch(ctx context.Context, url, digest, file string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	r, err := outbound.Client(10 * time.Minute).Do(req)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return errors.New(r.Status)
	}
	z, err := gzip.NewReader(r.Body)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), "new-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(tmp, sum), io.LimitReader(z, 200<<20))
	if err = errors.Join(err, tmp.Close()); err != nil {
		return err
	}
	if hex.EncodeToString(sum.Sum(nil)) != digest {
		return errors.New("받은 파일이 릴리스와 다릅니다")
	}
	return os.Rename(tmp.Name(), file)
}
