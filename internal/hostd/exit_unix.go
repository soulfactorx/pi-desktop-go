//go:build !windows

package hostd

import (
	"os"
	"syscall"
)

// exitOf is how a process ended: its code, or the signal's name.
func exitOf(st *os.ProcessState) (*int, *string) {
	if ws, ok := st.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
		s := ws.Signal().String()
		return nil, &s
	}
	c := st.ExitCode()
	return &c, nil
}

// hangUp tells a terminal's programs that it is gone.
func hangUp(p *os.Process) { _ = syscall.Kill(-p.Pid, syscall.SIGHUP) }
