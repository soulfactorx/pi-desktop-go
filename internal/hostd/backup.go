package hostd

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// backUp puts all of Pi's own folder, the sign-ins in it too, in one file
// that only the user can read. Pi may go on writing meanwhile. Left out are
// the program itself, where Pi's installer put it there, and what npm
// fetches again.
func backUp() (protocol.DataBackup, error) {
	from := realPath(agentDir())
	if st, err := os.Stat(from); err != nil || !st.IsDir() {
		return protocol.DataBackup{}, errors.New("Pi의 데이터 폴더가 없습니다: " + from)
	}
	dir := filepath.Join(Home(), "backups")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return protocol.DataBackup{}, err
	}
	out, err := os.CreateTemp(dir, ".part-") // 0600
	if err != nil {
		return protocol.DataBackup{}, err
	}
	defer os.Remove(out.Name())
	defer out.Close()
	packed := gzip.NewWriter(out)
	all := tar.NewWriter(packed)
	err = filepath.WalkDir(from, func(path string, d fs.DirEntry, err error) error {
		if errors.Is(err, os.ErrNotExist) { // gone since it was listed
			return nil
		}
		if err != nil {
			return err
		}
		if d.IsDir() && (path == filepath.Join(from, "install") || d.Name() == "node_modules") {
			return filepath.SkipDir
		}
		return pack(all, from, path)
	})
	if err = errors.Join(err, all.Close(), packed.Close(), out.Close()); err != nil {
		return protocol.DataBackup{}, errors.New("백업하지 못했습니다: " + err.Error())
	}
	to := filepath.Join(dir, "pi-agent-"+time.Now().Format("20060102-150405")+".tar.gz")
	if err := os.Rename(out.Name(), to); err != nil {
		return protocol.DataBackup{}, err
	}
	st, err := os.Stat(to)
	if err != nil {
		return protocol.DataBackup{}, err
	}
	return protocol.DataBackup{Path: to, Bytes: st.Size()}, nil
}

// pack adds a file, a folder or a link to the archive, under the folder agent.
func pack(all *tar.Writer, from, path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	link := ""
	switch {
	case info.Mode()&os.ModeSymlink != 0:
		if link, err = os.Readlink(path); err != nil {
			return err
		}
	case !info.IsDir() && !info.Mode().IsRegular(): // such as a socket
		return nil
	}
	h, err := tar.FileInfoHeader(info, filepath.ToSlash(link))
	if err != nil {
		return err
	}
	name, _ := filepath.Rel(from, path)
	h.Name = filepath.ToSlash(filepath.Join("agent", name))
	if !info.Mode().IsRegular() {
		return all.WriteHeader(h)
	}
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	if err := all.WriteHeader(h); err != nil {
		return err
	}
	// As much as was said, though a conversation may have grown since.
	n, err := io.Copy(all, io.LimitReader(f, h.Size))
	if err == nil && n < h.Size { // or was written anew, shorter
		_, err = io.CopyN(all, zeros{}, h.Size-n)
	}
	return err
}

type zeros struct{}

func (zeros) Read(b []byte) (int, error) {
	clear(b)
	return len(b), nil
}
