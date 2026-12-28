//go:build !windows

package update

import (
	"os"
	"syscall"
)

// replace runs exe in this process's place, in the same terminal.
func (u *Updater) replace(exe string) error {
	return syscall.Exec(exe, append([]string{exe}, os.Args[1:]...), append(os.Environ(), UpdatedEnv+"="+Version))
}

// AwaitOld is for Windows.
func AwaitOld() {}
