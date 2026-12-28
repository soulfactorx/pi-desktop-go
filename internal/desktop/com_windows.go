package desktop

import (
	"runtime"

	"golang.org/x/sys/windows"
)

// InitCOM lets Windows' notices be used from any goroutine: as long as one
// thread is in COM's multithreaded apartment, all that chose none are.
func InitCOM() {
	ready := make(chan struct{})
	go func() {
		runtime.LockOSThread()
		_ = windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED)
		close(ready)
		select {}
	}()
	<-ready
}
