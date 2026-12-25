package hostd

import "os"

// exitOf is how a process ended.
func exitOf(st *os.ProcessState) (*int, *string) {
	c := st.ExitCode()
	return &c, nil
}

// hangUp ends the terminal's shell; Windows has no softer way to say it.
func hangUp(p *os.Process) { _ = p.Kill() }
