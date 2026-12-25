package app

import (
	"path/filepath"
	"testing"
)

func TestCreateNew(t *testing.T) {
	dir := t.TempDir()
	for _, c := range [][2]string{{"a.pisession", "a.pisession"}, {"a.pisession", "a (2).pisession"}, {"../a.pisession", "a (3).pisession"}, {`..\b.pisession`, "b.pisession"}} {
		f, err := createNew(dir, c[0])
		if err != nil {
			t.Fatal(err)
		}
		f.Close()
		if f.Name() != filepath.Join(dir, c[1]) {
			t.Errorf("%s: %s", c[0], f.Name())
		}
	}
}
