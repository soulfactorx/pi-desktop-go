package hostd

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/agentkit"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// agentSpace is the workspace where Pi is an agent (agentkit). It shares
// Pi's sign-ins, models and settings; conversations, skills, MCP servers and
// instructions are its own.
const agentSpace = "agent"

// agentHome is where the agent's own things are kept: beside Home, or in it
// when that is another one than usual, as what is beside is not ours then.
func agentHome() string { return spaceHome("agent") }

func spaceHome(space string) string {
	if os.Getenv(HomeEnv) != "" {
		return filepath.Join(Home(), space+"-space")
	}
	return filepath.Join(filepath.Dir(Home()), space)
}

// agentKit writes the extensions out for Pi to load, once for each version
// of them: a Pi that is running goes on with those it began with.
var agentKit = sync.OnceValues(func() (string, error) {
	sum := sha256.New()
	files := map[string][]byte{}
	err := fs.WalkDir(agentkit.Files, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := agentkit.Files.ReadFile(path)
		files[path] = b
		sum.Write([]byte(path + "\x00"))
		sum.Write(b)
		return err
	})
	if err != nil {
		return "", err
	}
	dir := filepath.Join(Home(), "agentkit", hex.EncodeToString(sum.Sum(nil)[:6]))
	if _, err := os.Stat(dir); err == nil {
		return dir, nil
	}
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		return "", err
	}
	part, err := os.MkdirTemp(filepath.Dir(dir), ".part-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(part)
	for path, b := range files {
		to := filepath.Join(part, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
			return "", err
		}
		if err := os.WriteFile(to, b, 0o600); err != nil {
			return "", err
		}
	}
	return dir, os.Rename(part, dir)
})

//go:embed agent-call.mjs
var agentCall []byte

// callAgent runs one of the functions the agent's pages use.
func callAgent(p protocol.AgentCall) (any, error) {
	kit, err := agentKit()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	cmd, err := withPi(ctx, "agent-call.mjs", agentCall, func(pi *protocol.PiLocation) ([]string, error) {
		return []string{pi.PackageDir, kit, agentHome(), pi.CliPath, p.Name}, nil
	})
	if err != nil {
		return nil, err
	}
	cmd.Env = append(cmd.Env, "PI_DESKTOP_AGENT_HOME="+agentHome(), "PI_DESKTOP_SESSIONS="+cmp.Or(sessionsDir(""), filepath.Join(agentDir(), "sessions")))
	cmd.Stdin = bytes.NewReader(p.Args)
	return answerOf(cmd)
}

// inSpace adds what a conversation of a workspace is started with.
func inSpace(p protocol.OpenParams) (protocol.OpenParams, error) {
	switch p.Space {
	case "":
		return p, nil
	case agentSpace:
	default:
		return p, protocol.Errorf(protocol.CodeInvalidParams, "모르는 작업 공간입니다: %s", p.Space)
	}
	kit, err := agentKit()
	if err != nil {
		return p, err
	}
	var manifest struct {
		Pi struct {
			Extensions []string `json:"extensions"`
		} `json:"pi"`
	}
	b, err := os.ReadFile(filepath.Join(kit, "kit", "package.json"))
	if err == nil {
		err = json.Unmarshal(b, &manifest)
	}
	if err != nil {
		return p, err
	}
	home := agentHome()
	for _, dir := range []string{"sessions", "skills", "prompts"} {
		if err := os.MkdirAll(filepath.Join(home, dir), 0o700); err != nil {
			return p, err
		}
	}
	// Pi's own folders are left out, and the agent's put in their place.
	args := []string{"--session-dir", filepath.Join(home, "sessions"), "-ns", "--skill", filepath.Join(home, "skills"),
		"-np", "--prompt-template", filepath.Join(home, "prompts"), "-nc", "-ne"}
	for _, e := range manifest.Pi.Extensions {
		args = append(args, "-e", filepath.Join(kit, "kit", filepath.FromSlash(e)))
	}
	args = append(args, "-e", filepath.Join(kit, "isolation", "extensions", "mcp.ts"), "-e", filepath.Join(kit, "isolation", "extensions", "context.ts"),
		"-e", "builtin:codemode", "-e", "builtin:tool-search")
	p.PiArgs = append(args, p.PiArgs...)
	env := map[string]string{"PI_DESKTOP_AGENT_HOME": home, "PI_ISOLATION_HOME": home, "PI_RESOURCES_HOME": home, "PI_RESOURCES_CONFIRM": "0", "PI_RESOURCES_NO_SKILL": "1"}
	maps.Copy(env, p.Env)
	p.Env = env
	return p, nil
}
