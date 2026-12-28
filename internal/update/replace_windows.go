package update

import (
	"os"
	"os/exec"
	"strconv"

	"golang.org/x/sys/windows"
)

// afterEnv is the process a new version waits for: there is one app at a time.
const afterEnv = "PI_DESKTOP_GO_AFTER"

// replace starts exe and ends this program. Windows can't do both in one step.
func (u *Updater) replace(exe string) error {
	cmd := exec.Command(exe, os.Args[1:]...)
	cmd.Env = append(os.Environ(), UpdatedEnv+"="+Version, afterEnv+"="+strconv.Itoa(os.Getpid()))
	if err := cmd.Start(); err != nil {
		return err
	}
	u.Quit()
	return nil
}

// AwaitOld waits until the version that started this one has ended.
func AwaitOld() {
	pid, err := strconv.ParseUint(os.Getenv(afterEnv), 10, 32)
	_ = os.Unsetenv(afterEnv)
	if err != nil {
		return
	}
	p, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return // it has ended
	}
	defer windows.CloseHandle(p)
	_, _ = windows.WaitForSingleObject(p, 20_000)
}
