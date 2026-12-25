package hostd

import (
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"time"
)

const startWait = 10 * time.Second

// connect joins the daemon, starting it when there is none, and makes sure
// that it is the one that wrote the token.
func connect() (net.Conn, error) {
	c, err := dial()
	if err != nil {
		if c, err = startDaemon(); err != nil {
			return nil, err
		}
	}
	if err := clientHandshake(c, readToken); err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

func startDaemon() (net.Conn, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(exe, "daemon")
	// Not in a project's folder: Windows doesn't let a folder be removed
	// that a process is in.
	cmd.Dir = userHome()
	detach(cmd)
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("데몬을 띄우지 못했습니다: %w", err)
	}
	ended := make(chan error, 1)
	go func() { ended <- cmd.Wait() }()
	for wait, end := 20*time.Millisecond, time.Now().Add(startWait); time.Now().Before(end); wait = min(wait*2, 300*time.Millisecond) {
		select {
		case err := <-ended:
			if err != nil {
				return nil, fmt.Errorf("데몬이 바로 끝났습니다: %w", err)
			}
			ended = nil // another one was first
		case <-time.After(wait):
		}
		if c, err := dial(); err == nil {
			return c, nil
		}
	}
	return nil, fmt.Errorf("데몬에 연결하지 못했습니다: %s", socketPath())
}

// Connect passes in and out between the daemon and the caller, as they are,
// until either ends.
func Connect(in io.Reader, out io.Writer) error {
	c, err := connect()
	if err != nil {
		return err
	}
	defer c.Close()
	done := make(chan struct{}, 2)
	go func() { _, _ = io.Copy(c, in); done <- struct{}{} }()
	go func() { _, _ = io.Copy(out, c); done <- struct{}{} }()
	<-done
	return nil
}
