//go:build !windows

package hostd

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

func socketPath() string { return filepath.Join(runDir(), "agentd.sock") }

func dial() (net.Conn, error) { return net.Dial("unix", socketPath()) }

// listen opens the daemon's socket. errRunning means another daemon has it.
// A lock on a file, held as long as the process lives, decides which daemon
// is the one: two started at once can't both take a dead one's socket.
func listen() (net.Listener, error) {
	if err := os.Chmod(runDir(), 0o700); err != nil {
		return nil, err
	}
	lock, err := os.OpenFile(filepath.Join(runDir(), "agentd.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, errRunning
		}
		return nil, err
	}
	held = lock
	_ = os.Remove(socketPath())
	return net.Listen("unix", socketPath())
}

// held keeps the lock's file from being collected, which would close it.
var held *os.File

// detach makes cmd live on when whoever started it ends.
func detach(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

func hideWindow(*exec.Cmd) {}
