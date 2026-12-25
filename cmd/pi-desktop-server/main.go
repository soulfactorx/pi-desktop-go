// Command pi-desktop-server is Pi Desktop without a window: one program that
// serves the UI to a browser on the same machine, for where there is no
// desktop, such as Termux on an Android phone.
//
// It listens on 127.0.0.1 alone and lets in only the browser that opened the
// address it prints. Conversations go on in the host daemon when it ends.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"github.com/soulfactorx/pi-desktop-go/frontend"
	"github.com/soulfactorx/pi-desktop-go/internal/app"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/webserver"
)

func main() {
	port := flag.Int("port", 34118, "127.0.0.1의 포트")
	noOpen := flag.Bool("no-open", false, "브라우저를 열지 않는다")
	version := flag.Bool("version", false, "버전을 보인다")
	flag.Parse()
	if *version {
		fmt.Println(hostd.Version)
		return
	}
	if err := serve(*port, !*noOpen); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func serve(port int, open bool) error {
	ui, err := fs.Sub(frontend.Dist, "dist")
	if err != nil {
		return err
	}
	if _, err := fs.Stat(ui, "index.html"); err != nil {
		return errors.New("이 빌드에는 화면이 들어 있지 않습니다. `go run ./cmd/build -server`로 빌드하세요")
	}
	key, err := webserver.Key(filepath.Join(hostd.Home(), "run", "web.key"))
	if err != nil {
		return err
	}
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	l, err := net.Listen("tcp", addr)
	if errors.Is(err, syscall.EADDRINUSE) {
		return fmt.Errorf("%d번 포트를 이미 쓰고 있습니다. 전에 켠 pi-desktop-server를 끄거나 -port로 다른 번호를 주세요", port)
	}
	if err != nil {
		return err
	}
	a := app.New()
	defer app.Stop(a)
	address := "http://" + addr + webserver.KeyPath(key)
	fmt.Printf("Pi Desktop을 켰습니다. 브라우저에서 여세요 (이 주소는 남에게 주지 마세요):\n\n  %s\n\n끄려면 Ctrl+C. 진행 중인 대화는 꺼도 계속됩니다.\n", address)
	// Android stops programs whose app is not on the screen, unless Termux
	// holds this lock.
	try("termux-wake-lock")
	go func() {
		if !notifyTermux(a, "http://"+addr+"/") {
			app.Push(context.Background(), a)
		}
	}()
	if open {
		_ = try("termux-open-url", address) || try("xdg-open", address)
	}
	return http.Serve(l, webserver.Locked(key, webserver.Handler(a, ui)))
}

// notifyTermux shows notices as Termux's own, which takes neither a browser
// nor the internet, but the Termux:API app and its package. Where those
// aren't there it returns false.
func notifyTermux(a *app.App, address string) bool {
	run := func(name string, args ...string) error {
		// Without the app these commands wait for ever.
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, name, args...)
		cmd.WaitDelay = time.Second
		return cmd.Run()
	}
	if run("termux-notification-remove", "pi-desktop") != nil {
		return false
	}
	show := func(n app.Notice) error {
		return run("termux-notification", "--id", "pi-desktop-"+n.Session, "--title", n.Title, "--content", n.Text, "--action", "termux-open-url "+address)
	}
	app.SetNotifies(a, show)
	app.Watch(context.Background(), a, func() bool { return app.Looking(a) }, func(n app.Notice) { _ = show(n) })
	return true
}

// try runs a program if there is one of that name, without waiting for it.
func try(name string, args ...string) bool {
	path, err := exec.LookPath(name)
	if err != nil {
		return false
	}
	cmd := exec.Command(path, args...)
	if cmd.Start() != nil {
		return false
	}
	go func() { _ = cmd.Wait() }()
	return true
}
