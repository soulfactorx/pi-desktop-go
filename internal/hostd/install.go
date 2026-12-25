package hostd

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// installCommand installs Pi here, with Node where that is missing, in a
// terminal: the user sees what it does, and answers what it asks.
func installCommand(nodeOK bool) string {
	npm := "npm install -g --ignore-scripts " + piPackage
	switch runtime.GOOS {
	case "windows": // a new Node is not on the PATH of what already runs
		npm = strings.Replace(npm, "npm", "npm.cmd", 1)
		if nodeOK {
			return npm
		}
		return `winget install -e --id OpenJS.NodeJS.LTS; $env:Path = "$env:ProgramFiles\nodejs;$env:Path"; ` + npm
	case "android": // Pi's installer has no Node for Termux
		if nodeOK {
			return npm
		}
		return "pkg install -y nodejs-lts git && " + npm
	}
	if _, err := exec.LookPath("curl"); err != nil {
		return "wget -qO- https://pi.dev/install.sh | sh"
	}
	return "curl -fsSL https://pi.dev/install.sh | sh"
}

// latest remembers Pi's newest version, so that npm isn't asked again and again.
type latest struct {
	mu      sync.Mutex
	version string
	at      time.Time
}

const latestFor = time.Hour

func (l *latest) get() (any, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.version == "" || time.Since(l.at) > latestFor {
		v, err := newestPi()
		if err != nil {
			return nil, errors.New("Pi의 새 버전을 확인하지 못했습니다: " + err.Error())
		}
		l.version, l.at = v, time.Now()
	}
	return protocol.PiLatest{Version: l.version}, nil
}

func newestPi() (string, error) {
	registry := os.Getenv("npm_config_registry")
	if registry == "" {
		registry = "https://registry.npmjs.org"
	}
	r, err := outbound.Client(20 * time.Second).Get(strings.TrimRight(registry, "/") + "/" + url.PathEscape(piPackage) + "/latest")
	if err != nil {
		return "", err
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return "", errors.New(r.Status)
	}
	var p packageJSON
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		return "", err
	}
	if !digits.MatchString(p.Version) {
		return "", errors.New("버전이 없습니다")
	}
	return p.Version, nil
}
