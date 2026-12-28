package app

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

func TestParseRepo(t *testing.T) {
	for text, want := range map[string]GithubRepo{
		"a/b":                                {Owner: "a", Repo: "b"},
		" a/b@dev/x ":                        {Owner: "a", Repo: "b", Ref: "dev/x"},
		"https://github.com/a/b.git":         {Owner: "a", Repo: "b"},
		"github.com/a/b/tree/main":           {Owner: "a", Repo: "b", Ref: "main"},
		"https://github.com/a/b/issues?q=is": {Owner: "a", Repo: "b"},
	} {
		if got, err := parseRepo(text); err != nil || got != want {
			t.Errorf("%s: %+v %v", text, got, err)
		}
	}
	for _, text := range []string{"", "a", "a/..", "a/b@x y", "https://example.com/a/b"} {
		if _, err := parseRepo(text); err == nil {
			t.Errorf("%s was taken", text)
		}
	}
}

func TestGithub(t *testing.T) {
	sha := strings.Repeat("a", 40)
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/a/b/commits/HEAD":
			w.Write([]byte(`{"sha":"` + sha + `"}`))
		case "/repos/a/b/git/trees/" + sha:
			w.Write([]byte(`{"tree":[
				{"path":"skills","type":"tree"},
				{"path":"skills/one/SKILL.md","type":"blob","sha":"1","size":3,"mode":"100644"},
				{"path":"skills/one/run.sh","type":"blob","sha":"2","size":3,"mode":"100755"},
				{"path":"skills/one/out","type":"blob","sha":"3","size":3,"mode":"120000"},
				{"path":"skills/one/in/SKILL.md","type":"blob","sha":"4","size":3,"mode":"100644"},
				{"path":"skills/one/prompts/x.md","type":"blob","sha":"5","size":3,"mode":"100644"},
				{"path":"prompts/fix.md","type":"blob","sha":"6","size":3,"mode":"100644"},
				{"path":"README.md","type":"blob","sha":"7","size":3,"mode":"100644"}]}`))
		case "/a/b/" + sha + "/prompts/fix.md":
			w.Write([]byte("fix it"))
		default:
			w.Header().Set("X-RateLimit-Remaining", "0")
			w.WriteHeader(http.StatusForbidden)
		}
	}))
	defer s.Close()
	defer func(api, raw string) { githubAPI, githubRaw = api, raw }(githubAPI, githubRaw)
	githubAPI, githubRaw = s.URL, s.URL

	c, err := (*App)(nil).GithubBrowse("a/b")
	if err != nil || len(c.Items) != 3 {
		t.Fatalf("%+v %v", c, err)
	}
	in, one, fix := c.Items[0], c.Items[1], c.Items[2]
	if in.Name != "in" || len(in.Files) != 1 || one.Name != "one" || len(one.Files) != 3 || !one.Files[1].Runs || one.Files[2].Name != "prompts/x.md" {
		t.Errorf("%+v", c.Items)
	}
	if fix.Kind != "prompts" || fix.Name != "fix" || fix.Files[0].Name != "." {
		t.Errorf("%+v", fix)
	}
	if text, err := (*App)(nil).GithubText(c.GithubRepo, fix.Path); err != nil || text != "fix it" {
		t.Error(text, err)
	}
	if _, err := (*App)(nil).GithubText(c.GithubRepo, "../x"); err == nil {
		t.Error("it left the repository")
	}
	if _, err := (*App)(nil).GithubBrowse("a/c"); err == nil || !strings.Contains(err.Error(), "60번") {
		t.Error(err)
	}
}

func TestActivity(t *testing.T) {
	t.Setenv("PI_DESKTOP_GO_HOME", t.TempDir())
	what, on := worthNoting(protocol.TerminalOpenMethod, protocol.TerminalOpen{Kind: "package", Args: []string{"install", "git:https://me:key@x.test/a"}})
	note("local", what, on, errors.New("안 됨"))
	note("local", "두 번째", "", nil)
	list, err := (*App)(nil).Activities()
	if err != nil || len(list) != 2 || list[0].What != "두 번째" || list[1].On != "git:https://x.test/a" || list[1].Failed != "안 됨" {
		t.Fatalf("%+v %v", list, err)
	}
	if what, _ := worthNoting(protocol.TextRead, protocol.TextFile{Path: "/x"}); what != "" {
		t.Error("reading was noted")
	}
}
