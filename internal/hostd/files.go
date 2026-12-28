package hostd

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// The user's files on this machine, for the file manager. It is as free as
// the terminal is, but never writes over a file and never takes the home
// folder away.

const (
	filesShown  = 5000
	usageWait   = 90 * time.Second
	largestKept = 20
)

func absolute(path string) string {
	path = expandHome(strings.TrimSpace(path))
	if path == "" {
		return userHome()
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(userHome(), path)
	}
	return filepath.Clean(path)
}

func listFiles(p protocol.ListDirParams) (any, error) {
	dir := absolute(p.Path)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("폴더를 읽지 못했습니다: %w", err)
	}
	r := protocol.FileList{Path: dir, Home: userHome(), Files: []protocol.FileEntry{}}
	if up := filepath.Dir(dir); up != dir {
		r.Parent = up
	}
	for _, e := range entries {
		f := protocol.FileEntry{Name: e.Name(), Path: filepath.Join(dir, e.Name()), Link: e.Type()&fs.ModeSymlink != 0}
		if st, err := os.Stat(f.Path); err == nil {
			f.Dir, f.Size, f.Modified = st.IsDir(), st.Size(), st.ModTime().UnixMilli()
		}
		r.Files = append(r.Files, f)
	}
	slices.SortFunc(r.Files, func(a, b protocol.FileEntry) int {
		if a.Dir != b.Dir {
			if a.Dir {
				return -1
			}
			return 1
		}
		return cmp.Or(strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)), strings.Compare(a.Name, b.Name))
	})
	if len(r.Files) > filesShown {
		r.Files, r.Truncated = r.Files[:filesShown], true
	}
	return r, nil
}

// changeFiles makes, names, copies, moves or removes files.
func changeFiles(p protocol.FileChange) (any, error) {
	switch p.What {
	case "folder", "file":
		to, err := named(absolute(p.To), p.Name)
		if err != nil {
			return nil, err
		}
		if p.What == "folder" {
			return nil, os.Mkdir(to, 0o777)
		}
		f, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o666)
		if err != nil {
			return nil, err
		}
		return nil, f.Close()
	case "put": // what came with move.write
		from, err := moveFile(p.Name)
		if err != nil {
			return nil, err
		}
		return nil, putFile(from, absolute(p.To))
	}
	if len(p.Paths) == 0 {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "파일을 고르세요")
	}
	for _, path := range p.Paths {
		path = absolute(path)
		if within(userHome(), path) {
			return nil, errors.New("홈 폴더는 옮기거나 지울 수 없습니다")
		}
		switch p.What {
		case "name":
			to, err := named(filepath.Dir(path), p.Name)
			if err != nil {
				return nil, err
			}
			// By the letters' case alone it is the same file.
			if now, err := os.Lstat(to); err == nil {
				if own, err := os.Lstat(path); err != nil || !os.SameFile(now, own) {
					return nil, taken(to)
				}
			}
			return nil, os.Rename(path, to)
		case "copy", "move":
			dir := absolute(p.To)
			if within(dir, path) {
				return nil, fmt.Errorf("폴더를 자기 안으로 옮길 수 없습니다: %s", filepath.Base(path))
			}
			to, err := named(dir, filepath.Base(path))
			if err != nil {
				return nil, err
			}
			if p.What == "move" && os.Rename(path, to) == nil {
				continue
			}
			if err := copyTree(path, to); err != nil {
				_ = os.RemoveAll(to)
				return nil, err
			}
			if p.What == "move" { // another disk, a phone's shared storage say
				if err := os.RemoveAll(path); err != nil {
					return nil, err
				}
			}
		case "erase":
			if err := os.RemoveAll(path); err != nil { // of a link only the link
				return nil, err
			}
		default:
			return nil, protocol.Errorf(protocol.CodeInvalidParams, "모르는 일입니다: %s", p.What)
		}
	}
	return nil, nil
}

func taken(path string) error {
	return fmt.Errorf("같은 이름이 이미 있습니다: %s", filepath.Base(path))
}

// named is a new name in a folder that nothing has yet.
func named(dir, name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\\x00") {
		return "", errors.New("이름에 /를 쓰거나 비워 둘 수 없습니다")
	}
	path := filepath.Join(dir, name)
	if _, err := os.Lstat(path); err == nil {
		return "", taken(path)
	}
	return path, nil
}

// within tells whether path is dir or in it.
func within(path, dir string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// putFile moves a file that was brought here to where it is wanted, by
// another name if that one is taken.
func putFile(from, to string) error {
	ext := filepath.Ext(to)
	free := to
	for n := 1; ; n++ {
		if _, err := os.Lstat(free); err != nil {
			break
		}
		free = strings.TrimSuffix(to, ext) + " (" + strconv.Itoa(n) + ")" + ext
	}
	return moveAcross(from, free)
}

func copyTree(from, to string) error {
	return filepath.WalkDir(from, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(from, path)
		if err != nil {
			return err
		}
		into := filepath.Join(to, rel)
		info, err := d.Info()
		if err != nil {
			return err
		}
		switch {
		case d.IsDir():
			return os.Mkdir(into, info.Mode().Perm()|0o700)
		case d.Type()&fs.ModeSymlink != 0:
			target, err := os.Readlink(path)
			if err != nil {
				return err
			}
			return os.Symlink(target, into)
		case !d.Type().IsRegular():
			return nil // a socket, say
		}
		return copyFile(path, into, info.Mode().Perm())
	})
}

func copyFile(from, to string, mode fs.FileMode) error {
	r, err := os.Open(from)
	if err != nil {
		return err
	}
	defer r.Close()
	w, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, err = io.Copy(w, r)
	return errors.Join(err, w.Close())
}

// readPiece reads a part of any file, as moveRead does of one that moves.
func readPiece(path string, offset int64) (any, error) {
	path = absolute(path)
	st, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, errors.New("파일만 내려받을 수 있습니다")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b := make([]byte, movePiece)
	n, err := f.ReadAt(b, offset)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, err
	}
	return protocol.MovePiece{Offset: offset, Data: b[:n]}, nil
}

// fileUsage tells what each thing in a folder takes of the disk, and the
// largest files in it.
func fileUsage(path string) (any, error) {
	dir := absolute(path)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), usageWait)
	defer cancel()
	u := protocol.FileUsage{Sizes: map[string]int64{}, Largest: []protocol.FileEntry{}}
	for _, e := range entries {
		_ = filepath.WalkDir(filepath.Join(dir, e.Name()), func(path string, d fs.DirEntry, err error) error {
			if ctx.Err() != nil {
				u.Partial = true
				return filepath.SkipAll
			}
			if err != nil || !d.Type().IsRegular() {
				return nil // what can't be read isn't counted
			}
			info, err := d.Info()
			if err != nil {
				return nil
			}
			u.Sizes[e.Name()] += info.Size()
			u.Total += info.Size()
			if len(u.Largest) < largestKept || info.Size() > u.Largest[len(u.Largest)-1].Size {
				u.Largest = append(u.Largest, protocol.FileEntry{Name: d.Name(), Path: path, Size: info.Size(), Modified: info.ModTime().UnixMilli()})
				slices.SortFunc(u.Largest, func(a, b protocol.FileEntry) int { return cmp.Compare(b.Size, a.Size) })
				u.Largest = u.Largest[:min(len(u.Largest), largestKept)]
			}
			return nil
		})
	}
	return u, nil
}
