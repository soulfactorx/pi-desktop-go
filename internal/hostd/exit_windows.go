package hostd

import "os"

// exitOf is how a process ended.
func exitOf(st *os.ProcessState) (*int, *string) {
	c := st.ExitCode()
	return &c, nil
}
