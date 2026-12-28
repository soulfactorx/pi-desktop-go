package hostd

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os/exec"
	"regexp"
	"runtime"
	"slices"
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
	r, err := outbound.Client(20 * time.Second).Get(outbound.Registry() + "/" + url.PathEscape(piPackage) + "/latest")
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

var exactVersion = regexp.MustCompile(`^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$`)

// changePi is the command that takes Pi away ("remove"), or puts another
// version of it in place. npm does either; the Pi of its own installer is
// only taken away, in the installer's menu.
func changePi(args []string) (string, error) {
	remove := len(args) == 1 && args[0] == "remove"
	if !remove && (len(args) != 1 || !exactVersion.MatchString(args[0])) {
		return "", protocol.Errorf(protocol.CodeInvalidParams, "버전을 1.2.3처럼 적으세요")
	}
	pi, err := locatePi("")
	if err != nil {
		return "", err
	}
	npm := "npm"
	if runtime.GOOS == "windows" {
		npm = "npm.cmd"
	}
	switch {
	case pi.Source == "managed" && remove:
		return `echo "메뉴에서 u를 누르면 제거합니다."; ` + installCommand(true), nil
	case pi.Source == "managed":
		return "", errors.New("Pi의 설치 프로그램으로 설치한 Pi는 버전을 고를 수 없습니다. 제거한 뒤 npm install -g " + piPackage + "@버전 으로 설치하세요")
	case !slices.ContainsFunc(globalModules(), func(root string) bool { return realPath(piDirIn(root)) == realPath(pi.PackageDir) }):
		return "", errors.New("npm으로 설치한 Pi가 아니어서 여기서 바꿀 수 없습니다: " + pi.PackageDir)
	case remove:
		return npm + " uninstall -g " + piPackage, nil
	}
	return npm + " install -g --ignore-scripts " + piPackage + "@" + args[0], nil
}
