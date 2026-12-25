package hostd

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// piPackage is Pi's npm package. Its older name stopped at 0.73.1 and is
// not looked for.
const piPackage = "@earendil-works/pi-coding-agent"

func piDirIn(nodeModules string) string {
	return filepath.Join(nodeModules, filepath.FromSlash(piPackage))
}

type packageJSON struct {
	Name    string          `json:"name"`
	Version string          `json:"version"`
	Bin     json.RawMessage `json:"bin"`
	Engines struct {
		Node string `json:"node"`
	} `json:"engines"`
}

func readPackage(dir string) *packageJSON {
	b, err := os.ReadFile(filepath.Join(dir, "package.json"))
	if err != nil {
		return nil
	}
	var p packageJSON
	if json.Unmarshal(b, &p) != nil {
		return nil
	}
	return &p
}

func isFile(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

// locatePi finds the installed Pi: the path asked for, PI_DESKTOP_PI_CLI,
// Pi's own installer, `pi` on the PATH, and npm's global folder. It gives
// the script Node runs, not the pi command: that is a .cmd on Windows.
func locatePi(asked string) (*protocol.PiLocation, error) {
	var tried []string
	for _, c := range []struct{ path, source string }{{asked, "param"}, {os.Getenv("PI_DESKTOP_PI_CLI"), "env"}} {
		if c.path == "" {
			continue
		}
		path, _ := filepath.Abs(c.path)
		tried = append(tried, path)
		if isFile(path) {
			if l := aroundCli(path, c.source); l != nil {
				return l, nil
			}
			// Asked for by its path: taken even without its package.
			return &protocol.PiLocation{CliPath: path, PackageDir: filepath.Dir(path), Version: "unknown", Source: c.source}, nil
		}
	}

	tried = append(tried, filepath.Join(agentDir(), "install"))
	if l := managedPi(); l != nil {
		return l, nil
	}
	if p, err := exec.LookPath("pi"); err == nil {
		if real, err := filepath.EvalSymlinks(p); err == nil {
			if l := aroundCli(real, "path"); l != nil {
				return packagePi(l.PackageDir, "path"), nil
			}
		}
	}
	for _, root := range globalModules() {
		tried = append(tried, piDirIn(root))
		if l := packagePi(piDirIn(root), "npm-global"); l != nil {
			return l, nil
		}
	}
	return nil, &protocol.Error{Code: protocol.CodePiNotFound, Message: "설치된 Pi를 찾지 못했습니다", Data: map[string]any{"tried": tried}}
}

// aroundCli finds the package a file of Pi's belongs to.
func aroundCli(cli, source string) *protocol.PiLocation {
	for dir, i := filepath.Dir(cli), 0; i < 5; i++ {
		if p := readPackage(dir); p != nil && p.Name == piPackage {
			return &protocol.PiLocation{CliPath: cli, PackageDir: dir, Version: p.Version, Source: source}
		}
		up := filepath.Dir(dir)
		if up == dir {
			break
		}
		dir = up
	}
	return nil
}

func packagePi(dir, source string) *protocol.PiLocation {
	p := readPackage(dir)
	if p == nil || p.Name != piPackage {
		return nil
	}
	bin := text(p.Bin)
	if bin == "" {
		var m map[string]string
		_ = json.Unmarshal(p.Bin, &m)
		bin = m["pi"]
	}
	cli := filepath.Join(dir, filepath.FromSlash(bin))
	if bin == "" || !isFile(cli) {
		return nil
	}
	return &protocol.PiLocation{CliPath: cli, PackageDir: dir, Version: p.Version, Source: source}
}

var managedVersion = regexp.MustCompile(`^[0-9A-Za-z._+-]+$`)

// managedPi is the Pi of https://pi.dev/install.sh (macOS, Linux). What its
// launcher does is done here too: `pi update` is told where the install is,
// and the Node it brought runs it.
func managedPi() *protocol.PiLocation {
	root := filepath.Join(agentDir(), "install")
	b, err := os.ReadFile(filepath.Join(root, "current-version"))
	v := strings.TrimSpace(string(b))
	if err != nil || !managedVersion.MatchString(v) || v == "." || v == ".." {
		return nil
	}
	l := packagePi(piDirIn(filepath.Join(root, "releases", v, "node_modules")), "managed")
	if l == nil {
		return nil
	}
	l.Env = map[string]string{"PI_MANAGED_INSTALL_ROOT": root}
	data := os.Getenv("XDG_DATA_HOME")
	if data == "" {
		data = filepath.Join(userHome(), ".local", "share")
	}
	if node := filepath.Join(data, "pi-node", "current", "bin", "node"); isFile(node) {
		l.NodePath = node
	}
	return l
}

// globalModules are the folders npm may have put global packages in. Asking
// npm itself takes a second or more, so it comes last, and only when Pi is
// in none of the usual ones.
func globalModules() []string {
	var roots []string
	add := func(dir string) {
		if dir != "" && !slices.Contains(roots, dir) {
			roots = append(roots, dir)
		}
	}
	if runtime.GOOS == "windows" {
		for _, d := range filepath.SplitList(os.Getenv("PATH")) {
			if isFile(filepath.Join(d, "pi.cmd")) {
				add(filepath.Join(d, "node_modules"))
			}
		}
		if d := os.Getenv("APPDATA"); d != "" {
			add(filepath.Join(d, "npm", "node_modules"))
		}
	}
	for _, n := range nodeCandidates() {
		if runtime.GOOS == "windows" {
			add(filepath.Join(filepath.Dir(n), "node_modules"))
		} else {
			add(filepath.Join(filepath.Dir(filepath.Dir(n)), "lib", "node_modules"))
		}
	}
	for _, r := range roots {
		if packagePi(piDirIn(r), "") != nil {
			return roots
		}
	}
	if npm, err := exec.LookPath("npm"); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, npm, "root", "-g")
		hideWindow(cmd)
		cmd.WaitDelay = time.Second
		if out, err := cmd.Output(); err == nil {
			add(strings.TrimSpace(string(out)))
		}
	}
	return roots
}

// nodeCandidates are the Node programs here: the PATH's first, then those
// of the version managers (newest first), which a daemon started from a
// window or over SSH doesn't have on its PATH.
func nodeCandidates() []string {
	name := "node"
	if runtime.GOOS == "windows" {
		name = "node.exe"
	}
	var found []string
	add := func(p string) {
		if isFile(p) && !slices.Contains(found, p) {
			found = append(found, p)
		}
	}
	for _, d := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.IsAbs(d) {
			add(filepath.Join(d, name))
		}
	}
	home := userHome()
	newest := func(pattern string) {
		m, _ := filepath.Glob(pattern)
		slices.SortFunc(m, func(a, b string) int { return slices.Compare(versionIn(b), versionIn(a)) })
		for _, p := range m {
			add(p)
		}
	}
	env := func(key, other string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		return other
	}
	if runtime.GOOS == "windows" {
		for _, k := range []string{"ProgramFiles", "LOCALAPPDATA"} {
			if d := os.Getenv(k); d != "" {
				add(filepath.Join(d, "nodejs", name))
			}
		}
		appData := env("APPDATA", filepath.Join(home, "AppData", "Roaming"))
		newest(filepath.Join(env("NVM_HOME", filepath.Join(appData, "nvm")), "v*", name))
		newest(filepath.Join(env("FNM_DIR", filepath.Join(appData, "fnm")), "node-versions", "v*", "installation", name))
		newest(filepath.Join(env("VOLTA_HOME", filepath.Join(home, "AppData", "Local", "Volta")), "tools", "image", "node", "*", name))
		return found
	}
	newest(filepath.Join(env("NVM_DIR", filepath.Join(home, ".nvm")), "versions", "node", "v*", "bin", name))
	for _, d := range []string{os.Getenv("FNM_DIR"), filepath.Join(home, ".local", "share", "fnm"), filepath.Join(home, "Library", "Application Support", "fnm"), filepath.Join(home, ".fnm")} {
		if d != "" {
			newest(filepath.Join(d, "node-versions", "v*", "installation", "bin", name))
		}
	}
	newest(filepath.Join(env("VOLTA_HOME", filepath.Join(home, ".volta")), "tools", "image", "node", "*", "bin", name))
	for _, d := range []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"} {
		add(filepath.Join(d, name))
	}
	return found
}

// colors are the terminal codes for them.
var colors = regexp.MustCompile(`\x1b\[[0-9;]*m`)

var digits = regexp.MustCompile(`v?(\d+)\.(\d+)(?:\.(\d+))?`)

// versionIn is the last version number written in s.
func versionIn(s string) []int {
	all := digits.FindAllStringSubmatch(s, -1)
	if len(all) == 0 {
		return []int{0, 0, 0}
	}
	v := make([]int, 3)
	for i, d := range all[len(all)-1][1:] {
		v[i], _ = strconv.Atoi(d)
	}
	return v
}

type nodeInfo struct {
	path     string
	version  string // v22.19.0
	required string // Pi's engines.node
}

// nodeVersions remembers what each Node said its version was, by the file's
// path and time.
var nodeVersions sync.Map

func nodeVersion(path string) string {
	st, err := os.Stat(path)
	if err != nil {
		return ""
	}
	key := path + st.ModTime().String()
	if v, ok := nodeVersions.Load(key); ok {
		return v.(string)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "--version")
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	v := strings.TrimSpace(string(out))
	nodeVersions.Store(key, v)
	return v
}

var errNoNode = errors.New("Node.js를 찾지 못했습니다. https://nodejs.org 에서 설치한 뒤 다시 여세요")

// findNode chooses the Node to run pi with: the one Pi's installer brought,
// PI_DESKTOP_NODE, else the first here that is new enough for Pi.
func findNode(pi *protocol.PiLocation) (nodeInfo, error) {
	required := "22.19.0"
	if pi != nil {
		if p := readPackage(pi.PackageDir); p != nil && p.Engines.Node != "" {
			required = p.Engines.Node
		}
		if pi.NodePath != "" {
			return nodeInfo{pi.NodePath, nodeVersion(pi.NodePath), required}, nil
		}
	}
	if p := os.Getenv("PI_DESKTOP_NODE"); p != "" {
		if v := nodeVersion(p); v != "" {
			return nodeInfo{p, v, required}, nil
		}
	}
	var old nodeInfo
	for _, p := range nodeCandidates() {
		v := nodeVersion(p)
		if v == "" {
			continue
		}
		n := nodeInfo{p, v, required}
		if newEnough(v, required) {
			return n, nil
		}
		if old.path == "" {
			old = n
		}
	}
	if old.path == "" {
		return nodeInfo{required: required}, errNoNode
	}
	return old, errors.New("Node.js " + old.version + "은 Pi에 맞지 않습니다 (" + required + " 필요). 새 버전을 설치한 뒤 다시 여세요")
}

// newEnough compares with the lowest version a range like ">=22.19.0" names.
func newEnough(version, required string) bool {
	m := digits.FindString(required)
	return slices.Compare(versionIn(version), versionIn(m)) >= 0
}

func piStatus() protocol.PiStatus {
	st := protocol.PiStatus{Platform: platform()}
	pi, err := locatePi("")
	if err != nil {
		st.PiError = err.Error()
	}
	st.Pi = pi
	n, err := findNode(pi)
	st.Node = protocol.NodeStatus{Path: n.path, Version: n.version, Required: n.required, OK: err == nil}
	if err != nil {
		st.Node.Error = err.Error()
	}
	if pi == nil || err != nil {
		st.Install = installCommand(err == nil)
	}
	st.Data.AgentDir = agentDir()
	if info, err := os.Stat(agentDir()); err == nil && info.IsDir() {
		st.Data.Exists = true
	}
	dir := os.Getenv("PI_CODING_AGENT_SESSION_DIR")
	if dir == "" {
		dir = filepath.Join(agentDir(), "sessions")
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*", "*.jsonl"))
	st.Data.Sessions.Count = len(files)
	return st
}

// platform and arch are named as Node names them.
func platform() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return runtime.GOOS
}

func arch() string {
	switch runtime.GOARCH {
	case "amd64":
		return "x64"
	case "386":
		return "ia32"
	}
	return runtime.GOARCH
}
