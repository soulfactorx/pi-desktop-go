// Command pi-desktop-server is Pi Desktop without a window: one program that
// serves the UI to a browser on the same machine, for where there is no
// desktop, such as Termux on an Android phone.
//
// It listens on 127.0.0.1 and lets in only the browser that opened the
// address it prints; to other devices it opens when the user turns that on,
// with a password (webserver.Door). Conversations go on in the host daemon when it ends.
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
	"runtime"
	"strconv"
	"syscall"
	"time"

	"github.com/soulfactorx/pi-desktop-go/frontend"
	"github.com/soulfactorx/pi-desktop-go/internal/app"
	"github.com/soulfactorx/pi-desktop-go/internal/desktop"
	"github.com/soulfactorx/pi-desktop-go/internal/hostbin"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/update"
	"github.com/soulfactorx/pi-desktop-go/internal/webserver"
)

func main() {
	port := flag.Int("port", 34118, "127.0.0.1의 포트")
	noOpen := flag.Bool("no-open", false, "브라우저를 열지 않는다")
	noUpdate := flag.Bool("no-update", false, "새 릴리스로 스스로 업데이트하지 않는다")
	version := flag.Bool("version", false, "버전을 보인다")
	check := flag.Bool("check", false, "이 기기에서 돌 수 있는지 보고 버전을 보인다")
	flag.Parse()
	err := error(nil)
	switch {
	case *version:
		fmt.Println(update.Version)
	case *check:
		if _, _, err = hostbin.Path(); err == nil {
			_, err = pages()
		}
		if err == nil {
			fmt.Println(update.Version)
		}
	default:
		err = serve(*port, !*noOpen && os.Getenv(update.UpdatedEnv) == "", !*noUpdate)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// pages is the UI inside this program.
func pages() (fs.FS, error) {
	ui, err := fs.Sub(frontend.Dist, "dist")
	if err != nil {
		return nil, err
	}
	if _, err := fs.Stat(ui, "index.html"); err != nil {
		return nil, errors.New("이 빌드에는 화면이 들어 있지 않습니다. `go run ./cmd/build -server`로 빌드하세요")
	}
	return ui, nil
}

func serve(port int, open, updates bool) error {
	ui, err := pages()
	if err != nil {
		return err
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
	app.SetDoor(a, webserver.NewDoor(a, ui, hostd.Home()))
	exe, err := os.Executable()
	if home, wrong := os.UserHomeDir(); err == nil && wrong == nil && runtime.GOOS == "android" {
		app.SetStarter(a, desktop.Autostart{Exe: exe, Args: []string{"-no-open"}, Home: home})
	}
	address := "http://" + addr + webserver.KeyPath(key)
	if was := os.Getenv(update.UpdatedEnv); was != "" {
		_ = os.Unsetenv(update.UpdatedEnv)
		fmt.Printf("\n업데이트했습니다: %s → %s\n", was, update.Version)
	}
	if u := update.New(update.Server); u != nil && updates {
		app.SetUpdater(a, u)
		go u.Run(context.Background(), func() bool { return app.Unattended(a) })
	}
	fmt.Printf("Pi Desktop을 켰습니다 (%s). 브라우저에서 여세요 (이 주소는 남에게 주지 마세요):\n\n  %s\n\n끄려면 Ctrl+C. 진행 중인 대화는 꺼도 계속됩니다.\n", update.Version, address)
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
	app.Watch(context.Background(), a, func() bool { return app.Looking(a) }, func(n app.Notice) {
		if a.NoticesOn() {
			_ = show(n)
		}
	})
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
