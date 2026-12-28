package hostd

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestChangeFiles(t *testing.T) {
	// A home folder of the test's own: nothing real is at stake.
	dir, home := t.TempDir(), t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	if userHome() != home {
		t.Fatal("not the test's home folder")
	}
	at := func(name string) string { return filepath.Join(dir, filepath.FromSlash(name)) }
	do := func(ok bool, p protocol.FileChange) {
		t.Helper()
		if _, err := changeFiles(p); (err == nil) != ok {
			t.Fatalf("%+v: %v", p, err)
		}
	}
	do(true, protocol.FileChange{What: "folder", To: dir, Name: "a"})
	do(true, protocol.FileChange{What: "file", To: at("a"), Name: "x.txt"})
	do(false, protocol.FileChange{What: "file", To: at("a"), Name: "x.txt"})
	do(false, protocol.FileChange{What: "file", To: at("a"), Name: "../y"})
	do(true, protocol.FileChange{What: "name", Paths: []string{at("a/x.txt")}, Name: "y.txt"})
	do(true, protocol.FileChange{What: "folder", To: dir, Name: "b"})
	do(true, protocol.FileChange{What: "copy", Paths: []string{at("a")}, To: at("b")})
	do(false, protocol.FileChange{What: "copy", Paths: []string{at("a")}, To: at("b")})
	do(false, protocol.FileChange{What: "move", Paths: []string{at("a")}, To: at("a")})
	do(true, protocol.FileChange{What: "move", Paths: []string{at("a/y.txt")}, To: at("b")})
	do(false, protocol.FileChange{What: "move", Paths: []string{home}, To: dir})
	do(true, protocol.FileChange{What: "erase", Paths: []string{at("a")}})

	r, err := listFiles(protocol.ListDirParams{Path: at("b")})
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range r.(protocol.FileList).Files {
		names = append(names, f.Name)
	}
	if !slices.Equal(names, []string{"a", "y.txt"}) || !isFile(at("b/a/y.txt")) {
		t.Fatal(names)
	}
	write(t, at("b/a/big"), "12345")
	u, err := fileUsage(at("b"))
	if u := u.(protocol.FileUsage); err != nil || u.Total != 5 || u.Sizes["a"] != 5 || u.Largest[0].Name != "big" {
		t.Fatalf("%+v %v", u, err)
	}
}

func TestGit(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	dir := t.TempDir()
	if gitAbout(dir) != nil {
		t.Fatal("a repository where there is none")
	}
	run := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"}, args...)...)
		cmd.Dir = dir
		if b, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s", b)
		}
	}
	run("init", "-q", "-b", "main")
	write(t, filepath.Join(dir, "가.txt"), "하나\n")
	run("add", ".")
	run("commit", "-qm", "처음")
	run("remote", "add", "origin", "https://me:key@x.test/a.git")
	write(t, filepath.Join(dir, "가.txt"), "둘둘\n")
	write(t, filepath.Join(dir, "new.txt"), "새것")
	i := gitAbout(dir)
	if i == nil || i.Branch != "main" || i.Subject != "처음" || i.Remote != "https://x.test/a.git" || i.Changed != 2 || i.Changes[0].Path != "가.txt" {
		t.Fatalf("%+v", i)
	}
	if d, err := gitDiff(dir, "new.txt"); err != nil || d != "+새것" {
		t.Fatal(d, err)
	}
}

func TestGitChanges(t *testing.T) {
	list, n := gitChanges(" M a\x00R  new\x00old\x00?? b c\x00")
	want := []protocol.GitChange{{State: " M", Path: "a"}, {State: "R ", Path: "new"}, {State: "??", Path: "b c"}}
	if n != 3 || !slices.Equal(list, want) {
		t.Fatal(list)
	}
}

func TestFoldersAbove(t *testing.T) {
	t.Setenv("PI_DESKTOP_GO_HOME", t.TempDir())
	t.Setenv("PI_CODING_AGENT_DIR", t.TempDir())
	top := t.TempDir()
	in := filepath.Join(top, "mid", "in")
	write(t, filepath.Join(top, ".pi", "skills", "s", "SKILL.md"), "x")
	write(t, filepath.Join(top, "mid", ".pi", "prompts", "p.md"), "x")
	write(t, filepath.Join(in, "x"), "x")
	dirs := func() (list []string) {
		for _, s := range foldersAbove(in).Sources {
			if s.Trusted {
				t.Error("trusted without a word")
			}
			list = append(list, s.Dir)
		}
		return list
	}
	if got := dirs(); !slices.Equal(got, []string{filepath.Join(top, "mid"), top}) {
		t.Fatal(got)
	}
	if err := setOwnOnly(filepath.Join(top, "mid"), true); err != nil {
		t.Fatal(err)
	}
	if got := dirs(); !slices.Equal(got, []string{filepath.Join(top, "mid")}) {
		t.Fatal(got)
	}
	if err := setOwnOnly(in, true); err != nil {
		t.Fatal(err)
	}
	if r := foldersAbove(in); !r.Own || len(r.Sources) != 0 {
		t.Fatalf("%+v", r)
	}
}

func TestCleanNext(t *testing.T) {
	for said, want := range map[string]string{
		"NONE":                    "",
		"\"테스트도 추가해줘\"":           "테스트도 추가해줘",
		"User: run it\nand then":  "run it",
		"```text\n커밋해줘\n```":      "커밋해줘",
		"none of the tests pass?": "none of the tests pass?",
	} {
		if got := cleanNext(said); got != want {
			t.Errorf("%q: %q", said, got)
		}
	}
}

func TestLook(t *testing.T) {
	dir, w := t.TempDir(), watches{}
	look := func() []string {
		v, _ := w.look(protocol.WatchLook{ID: "a", Roots: []string{dir, filepath.Join(dir, "none")}})
		return v.([]string)
	}
	write(t, filepath.Join(dir, "a.ts"), "1")
	if got := look(); len(got) != 0 {
		t.Fatal(got)
	}
	write(t, filepath.Join(dir, "a.ts"), "12")
	write(t, filepath.Join(dir, "node_modules", "b.ts"), "1")
	if got := look(); !slices.Equal(got, []string{filepath.Join(dir, "a.ts")}) {
		t.Fatal(got)
	}
	os.Remove(filepath.Join(dir, "a.ts"))
	if got := look(); len(got) != 1 {
		t.Fatal(got)
	}
}
