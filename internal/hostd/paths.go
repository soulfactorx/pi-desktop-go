// Package hostd is the host daemon: it runs where Pi is installed, owns the
// Pi processes and keeps their events, so that the app can come and go.
package hostd

import (
	"os"
	"path/filepath"
)

// HomeEnv names another data home than ~/.pi-desktop-go/pi. It is not
// pi-desktop's PI_DESKTOP_HOME on purpose: that one is set for what Pi runs
// inside pi-desktop, and the two apps must not meet in one home.
const HomeEnv = "PI_DESKTOP_GO_HOME"

// Home is the folder this daemon keeps its things in.
func Home() string {
	if d := os.Getenv(HomeEnv); d != "" {
		return d
	}
	return filepath.Join(userHome(), ".pi-desktop-go", "pi")
}

func userHome() string {
	h, err := os.UserHomeDir()
	if err != nil {
		return "."
	}
	return h
}

func runDir() string    { return filepath.Join(Home(), "run") }
func tokenPath() string { return filepath.Join(runDir(), "agentd.token") }

// agentDir is Pi's own data folder.
func agentDir() string {
	if d := os.Getenv("PI_CODING_AGENT_DIR"); d != "" {
		return d
	}
	return filepath.Join(userHome(), ".pi", "agent")
}
