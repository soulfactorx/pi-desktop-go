package hostd

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestBackUp(t *testing.T) {
	agent := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agent)
	t.Setenv("PI_DESKTOP_GO_HOME", t.TempDir())
	for name, text := range map[string]string{"auth.json": "{}", "sessions/a.jsonl": "하나\n", "install/big": "x", "skills/s/node_modules/m": "x"} {
		path := filepath.Join(agent, filepath.FromSlash(name))
		if err := errors.Join(os.MkdirAll(filepath.Dir(path), 0o700), os.WriteFile(path, []byte(text), 0o600)); err != nil {
			t.Fatal(err)
		}
	}
	made, err := backUp()
	if err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(made.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	z, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for r := tar.NewReader(z); ; {
		h, err := r.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if h.Typeflag == tar.TypeReg {
			b, _ := io.ReadAll(r)
			got[h.Name] = string(b)
		}
	}
	if len(got) != 2 || got["agent/auth.json"] != "{}" || got["agent/sessions/a.jsonl"] != "하나\n" {
		t.Fatalf("%v", got)
	}
}

func TestChangePi(t *testing.T) {
	for _, bad := range [][]string{{"1.2.3; rm x"}, {"latest"}, {"remove", "x"}, {""}} {
		if _, err := changePi(bad); err == nil {
			t.Error(bad)
		}
	}
}
