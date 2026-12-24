//go:build !windows

package desktop

import (
	"os/exec"
	"syscall"
)

// ownSession keeps an interactive shell from taking the terminal the app was
// started in, which would stop the app.
func ownSession(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
