// Command pi-desktop-host is the host daemon and the way to it. It runs on
// the machine Pi is on, beside the app or at the other end of an SSH
// connection.
package main

import (
	"fmt"
	"os"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
)

func main() {
	var err error
	switch arg := append(os.Args, "")[1]; arg {
	case "daemon":
		err = hostd.RunDaemon()
	case "connect":
		err = hostd.Connect(os.Stdin, os.Stdout)
	case "version":
		fmt.Println(hostd.Version, hostd.Build())
	default:
		err = fmt.Errorf("쓰는 법: pi-desktop-host daemon | connect | version")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
