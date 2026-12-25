package hostd

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const (
	bundleBytes = 5 << 20
	bundleFiles = 500
)

// isResource tells whether a path is one of a skill, a prompt, an extension
// or a theme: something in such a folder of the user's or of a project's.
// Nothing else is replaced or put away.
func isResource(path string) bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return false
	}
	parts := strings.Split(filepath.ToSlash(path), "/")
	own := strings.Split(filepath.ToSlash(filepath.Clean(agentDir())), "/")
	for i, name := range parts[:len(parts)-1] {
		if !slices.Contains([]string{"extensions", "skills", "prompts", "themes"}, name) {
			continue
		}
		if parts[i-1] == ".pi" || parts[i-1] == ".agents" || slices.Equal(parts[:i], own) {
			return true
		}
	}
	return false
}

// readBundle takes a file or a folder, such as a skill, as a whole. Links
// and what is fetched again are left out.
func readBundle(p protocol.BundleRead) (protocol.Bundle, error) {
	root := expandHome(p.Root)
	b := protocol.Bundle{Root: root, Files: []protocol.BundleFile{}}
	if !isResource(root) {
		return b, protocol.Errorf(protocol.CodeInvalidParams, "Pi의 확장이나 스킬이 아닙니다: %s", root)
	}
	if _, err := os.Stat(root); errors.Is(err, os.ErrNotExist) {
		return b, nil
	}
	sum, size := sha256.New(), 0
	real := realPath(root)
	err := filepath.WalkDir(real, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && path != real && (d.Name() == "node_modules" || d.Name() == ".git") {
			return filepath.SkipDir
		}
		if !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if size += int(info.Size()); size > bundleBytes || len(b.Files) >= bundleFiles {
			return errors.New("너무 커서 옮길 수 없습니다: " + root)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		name, _ := filepath.Rel(real, path) // "." for a file by itself
		f := protocol.BundleFile{Name: filepath.ToSlash(name), Runs: info.Mode()&0o100 != 0}
		own := sha256.Sum256(data)
		sum.Write([]byte(f.Name + "\x00"))
		sum.Write(own[:])
		if !p.Brief {
			f.Data = data
		}
		b.Files = append(b.Files, f)
		return nil
	})
	b.Exists, b.Mark = true, hex.EncodeToString(sum.Sum(nil)[:8])
	return b, err
}

// writeBundle puts a file or a folder in place of what is there, if that is
// still what Mark says. What was there goes to the trash folder.
func writeBundle(b protocol.Bundle) (any, error) {
	if len(b.Files) == 0 {
		return nil, errors.New("옮길 파일이 없습니다")
	}
	for _, f := range b.Files {
		if !filepath.IsLocal(filepath.FromSlash(f.Name)) || f.Name == "." && len(b.Files) > 1 {
			return nil, protocol.Errorf(protocol.CodeInvalidParams, "올바르지 않은 파일 이름입니다: %s", f.Name)
		}
	}
	now, err := readBundle(protocol.BundleRead{Root: b.Root, Brief: true})
	if err != nil {
		return nil, err
	}
	if now.Mark != b.Mark {
		return nil, errors.New("그사이 받을 쪽이 바뀌었습니다. 다시 비교한 뒤 옮기세요")
	}
	if err := os.MkdirAll(filepath.Dir(now.Root), 0o755); err != nil {
		return nil, err
	}
	// Written beside it first, so that a part of it is never in its place.
	part, err := os.MkdirTemp(filepath.Dir(now.Root), ".incoming-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(part)
	next := filepath.Join(part, "it")
	for _, f := range b.Files {
		path, mode := filepath.Join(next, filepath.FromSlash(f.Name)), os.FileMode(0o600)
		if f.Runs {
			mode = 0o700
		}
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, err
		}
		if err := os.WriteFile(path, f.Data, mode); err != nil {
			return nil, err
		}
	}
	if now.Exists {
		if err := putAway(now.Root); err != nil {
			return nil, err
		}
	}
	return nil, os.Rename(next, now.Root)
}

func trashDir() string { return filepath.Join(Home(), "trash") }

// putAway moves a resource to our trash folder, where the user finds it again.
func putAway(path string) error {
	path = expandHome(path)
	if !isResource(path) {
		return protocol.Errorf(protocol.CodeInvalidParams, "Pi의 확장이나 스킬이 아닙니다: %s", path)
	}
	if err := os.MkdirAll(trashDir(), 0o700); err != nil {
		return err
	}
	return os.Rename(path, filepath.Join(trashDir(), time.Now().Format("20060102-150405-")+random(2)+"-"+filepath.Base(path)))
}
