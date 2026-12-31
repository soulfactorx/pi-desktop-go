// Pi Desktop: a window for the Pi coding agent. Pi itself runs under the host
// daemon (cmd/pi-desktop-host), so conversations go on when the window, or
// the whole app, is closed.
package main

import (
	"cmp"
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/soulfactorx/pi-desktop-go/frontend"
	"github.com/soulfactorx/pi-desktop-go/internal/app"
	"github.com/soulfactorx/pi-desktop-go/internal/desktop"
	"github.com/soulfactorx/pi-desktop-go/internal/hostbin"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
	"github.com/soulfactorx/pi-desktop-go/internal/update"
	"github.com/soulfactorx/pi-desktop-go/internal/webserver"
)

// The icon and the manifest of the program for Windows, in rsrc_*.syso:
//go:generate go run github.com/tc-hib/go-winres@v0.3.3 simply --arch amd64,arm64 --icon build/icon.png --manifest gui --product-name "Pi Desktop" --file-description "Pi Desktop"

//go:embed build/icon.png
var icon []byte

//go:embed build/icon.svg
var drawing []byte

func main() {
	install := flag.Bool("install", false, "이 프로그램을 ~/.local/bin에 두고 메뉴에 넣는다 (Linux)")
	version := flag.Bool("version", false, "버전을 보인다")
	check := flag.Bool("check", false, "이 기기에서 돌 수 있는지 보고 버전을 보인다")
	hidden := flag.Bool("hidden", false, "창을 숨긴 채로 켠다")
	flag.Parse()
	err := error(nil)
	switch {
	case *version:
		fmt.Println(update.Version)
	case *check: // that it was started says that the system has its libraries
		if _, _, err = hostbin.Path(); err == nil {
			fmt.Println(update.Version)
		}
	case *install:
		err = installed()
	default:
		err = window(*hidden)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func installed() error {
	if runtime.GOOS != "linux" {
		return errors.New("-install은 Linux에서만 씁니다")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	data := os.Getenv("XDG_DATA_HOME")
	if !filepath.IsAbs(data) {
		data = filepath.Join(home, ".local", "share")
	}
	to, err := desktop.Install(exe, home, data, drawing)
	if err == nil {
		fmt.Printf("설치했습니다: %s\n메뉴에서 Pi Desktop을 찾아 여세요.\n", to)
	}
	return err
}

// starter starts this program when the user signs in, without a window.
func starter() (desktop.Autostart, error) {
	exe, err := os.Executable()
	if err != nil {
		return desktop.Autostart{}, err
	}
	home, err := os.UserHomeDir()
	return desktop.Autostart{Exe: exe, Args: []string{"-hidden"}, Home: home}, err
}

func window(hidden bool) error {
	update.AwaitOld()
	desktop.FixPath()
	a := app.New()
	if ui, err := fs.Sub(frontend.Dist, "dist"); err == nil {
		app.SetDoor(a, webserver.NewDoor(a, ui, hostd.Home()))
	}
	if s, err := starter(); err == nil {
		app.SetStarter(a, s)
	}
	d := &Desktop{tray: desktop.HasTray()}
	d.app = application.New(application.Options{
		Name:        "Pi Desktop",
		Description: "Pi 코딩 에이전트의 창",
		Icon:        icon,
		Services:    []application.Service{application.NewService(a), application.NewService(d)},
		Assets: application.AssetOptions{
			Handler:    application.BundledAssetFileServer(frontend.Dist),
			Middleware: webserver.Window,
		},
		// Closing the last window hides it when there is a tray, see NewWindow.
		Linux: application.LinuxOptions{ApplicationID: desktop.ID},
		Mac:   application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: !d.tray},
		// For e2e/windows.mjs, which works the page from outside.
		Windows: application.WindowsOptions{AdditionalBrowserArgs: strings.Fields(os.Getenv("PI_DESKTOP_GO_BROWSER_ARGS"))},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:               desktop.ID,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) { d.show() },
		},
		ShouldQuit: func() bool { d.quitting.Store(true); return true },
		OnShutdown: func() { app.Stop(a) },
	})
	d.app.HandleStream("session", func(c *application.StreamConn) {
		var r app.FollowRequest
		if c.ReceiveJSON(&r) != nil {
			return
		}
		_ = app.Follow(c.Context(), a, r, func(b hosts.Batch) error { return c.SendJSON(b) })
	})
	if d.tray {
		d.addTray()
	}
	d.open(hidden)
	d.app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) { go d.notify(a) })
	if u := update.New(update.Window); u != nil {
		u.Quit = func() { d.quitting.Store(true); d.app.Quit() }
		app.SetUpdater(a, u)
		// Only when the user says so: a window would close and open by itself.
		go u.Run(context.Background(), func() bool { return false })
	}
	_ = os.Unsetenv(update.UpdatedEnv) // not for what this starts
	return d.app.Run()
}

// Desktop is what a page can do in the window and not in a browser.
type Desktop struct {
	app  *application.App
	tray bool
	// quitting: a window being closed is not to be hidden now.
	quitting atomic.Bool

	mu     sync.Mutex
	opened int

	// notices shows the system's notices, once it can.
	notices atomic.Pointer[notifications.NotificationService]

	// unseen shows in the tray that something was told of, until a window is
	// looked at; nil without a tray.
	unseen func()
}

// NewWindow opens another window. Each shows what it likes; the
// conversations are shared.
func (d *Desktop) NewWindow() { d.open(false) }

func (d *Desktop) open(hidden bool) {
	d.mu.Lock()
	d.opened++
	name := fmt.Sprintf("w%d", d.opened)
	d.mu.Unlock()
	w := d.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name: name, Title: "Pi Desktop", Width: 1180, Height: 800, MinWidth: 520, MinHeight: 400,
		URL: "/?desktop=1", DevToolsEnabled: true, Hidden: hidden,
	})
	w.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if d.tray && !d.quitting.Load() && len(d.app.Window.GetAll()) == 1 {
			e.Cancel()
			w.Hide()
		}
	})
}

// PickFolder asks for a folder of this machine; "" is none.
func (d *Desktop) PickFolder() (string, error) {
	folder, err := d.app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(true).
		SetTitle("작업 폴더 고르기").PromptForSingleSelection()
	// Only on Windows is a cancelled dialog an error; Wails keeps its value internal.
	if err != nil && strings.Contains(err.Error(), "cancelled by user") {
		return "", nil
	}
	return folder, err
}

// Inspect opens the web view's own developer tools.
func (d *Desktop) Inspect() {
	if w := d.app.Window.Current(); w != nil {
		w.OpenDevTools()
	}
}

// OpenURL opens a web address in the user's browser.
func (d *Desktop) OpenURL(address string) error {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "https" && u.Scheme != "http" || u.Host == "" {
		return errors.New("웹 주소만 열 수 있습니다")
	}
	return d.app.Browser.OpenURL(u.String())
}

// show brings the app back to the front.
func (d *Desktop) show() {
	all := d.app.Window.GetAll()
	if len(all) == 0 {
		d.NewWindow()
		return
	}
	all[0].Show()
	all[0].Focus()
}

// notify tells when Pi is done or asks something and no window is looked at:
// with the system's notices, where they can be shown, and on the tray icon.
func (d *Desktop) notify(a *app.App) {
	desktop.InitCOM()
	n := notifier()
	if n != nil {
		n.OnNotificationResponse(func(notifications.NotificationResult) { d.show() })
		d.notices.Store(n)
	}
	app.Watch(context.Background(), a, d.looking, func(v app.Notice) {
		if !a.NoticesOn() {
			return
		}
		if d.unseen != nil {
			d.unseen()
		}
		if n == nil {
			return
		}
		// The agent's tasks are of no conversation, and without an ID nothing is shown.
		if err := n.SendNotification(notifications.NotificationOptions{ID: cmp.Or(v.Session, "task "+v.Title), Title: v.Title, Body: v.Text}); err != nil {
			log.Print("notifications: ", err)
		}
	})
}

// looking tells whether the user has a window before them. Windows can leave
// the focus with one that was minimized.
func (d *Desktop) looking() bool {
	return slices.ContainsFunc(d.app.Window.GetAll(), func(w application.Window) bool {
		return w.IsFocused() && !w.IsMinimised() && w.IsVisible()
	})
}

// notifier shows the system's notices; nil where it can't or may not. Not one
// of Wails' services: it can't start in a macOS program without a bundle, and
// the app would end with it.
func notifier() *notifications.NotificationService {
	n := notifications.New()
	if err := n.ServiceStartup(context.Background(), application.ServiceOptions{}); err != nil {
		log.Print("notifications: ", err)
		return nil
	}
	if ok, err := n.RequestNotificationAuthorization(); err != nil || !ok {
		return nil
	}
	return n
}

// TestNotice shows a notice the way the others come, also while the window is
// looked at.
func (d *Desktop) TestNotice() error {
	n := d.notices.Load()
	if n == nil {
		return errors.New("이 시스템에서 알림을 쓸 수 없습니다. 시스템의 알림 설정에서 Pi Desktop을 허용했는지 보고, 앱을 다시 켜세요")
	}
	return n.SendNotification(notifications.NotificationOptions{ID: "test", Title: "Pi Desktop", Body: "알림이 잘 옵니다"})
}

func (d *Desktop) addTray() {
	menu := d.app.NewMenu()
	menu.Add("Pi Desktop 열기").OnClick(func(*application.Context) { d.show() })
	menu.Add("새 창").OnClick(func(*application.Context) { d.NewWindow() })
	menu.AddSeparator()
	menu.Add("끝내기 (진행 중인 작업은 계속됩니다)").OnClick(func(*application.Context) {
		d.quitting.Store(true)
		d.app.Quit()
	})
	tray := d.app.SystemTray.New()
	tray.SetIcon(icon)
	tray.SetTooltip("Pi Desktop")
	tray.SetMenu(menu)
	if runtime.GOOS != "darwin" { // there a click opens the menu
		tray.OnClick(d.show)
	}
	badged, err := desktop.Badged(icon)
	if err != nil {
		log.Print("tray: ", err)
		return
	}
	var shown atomic.Bool
	d.unseen = func() {
		if !shown.CompareAndSwap(false, true) {
			return
		}
		go func() {
			tray.SetIcon(badged)
			tray.SetTooltip("Pi Desktop: 확인하지 않은 알림이 있습니다")
			for !d.looking() {
				time.Sleep(500 * time.Millisecond)
			}
			tray.SetIcon(icon)
			tray.SetTooltip("Pi Desktop")
			shown.Store(false)
		}()
	}
}
