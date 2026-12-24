package hostd

import (
	"crypto/sha256"
	"encoding/hex"
	"net"
	"os/exec"
	"os/user"
	"strings"
	"syscall"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

// socketPath is a named pipe: named for the user and the home, which a path
// can't be part of.
func socketPath() string {
	sum := sha256.Sum256([]byte(strings.ToLower(Home())))
	name := "user"
	if u, err := user.Current(); err == nil {
		name = strings.Map(func(r rune) rune {
			if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune("_.-", r) {
				return r
			}
			return '_'
		}, u.Username)
	}
	return `\\.\pipe\pi-desktop-go-agentd-` + name + "-" + hex.EncodeToString(sum[:])[:12]
}

func dial() (net.Conn, error) {
	wait := 2 * time.Second
	return winio.DialPipe(socketPath(), &wait)
}

// listen makes the pipe, open to this user alone. Only one process can be
// the first to make a pipe of a name: the second gets "access denied".
func listen() (net.Listener, error) {
	u, err := user.Current()
	if err != nil {
		return nil, err
	}
	l, err := winio.ListenPipe(socketPath(), &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;" + u.Uid + ")"})
	if err != nil {
		if c, derr := dial(); derr == nil {
			c.Close()
			return nil, errRunning
		}
		return nil, err
	}
	return l, nil
}

// detach makes cmd live on when whoever started it ends. Go hands a child no
// handles but its standard ones, so the daemon holds nothing of the app's
// (pi-desktop had to go through WMI for that).
func detach(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true,
		CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
}

// hideWindow keeps a console program from opening a console window.
func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}
