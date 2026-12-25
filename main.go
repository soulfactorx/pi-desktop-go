// Pi Desktop: a window for the Pi coding agent. Pi itself runs under the host
// daemon (cmd/pi-desktop-host), so conversations go on when the window, or
// the whole app, is closed.
package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/url"
	"runtime"
	"slices"
	"sync"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/soulfactorx/pi-desktop-go/frontend"
	"github.com/soulfactorx/pi-desktop-go/internal/app"
	"github.com/soulfactorx/pi-desktop-go/internal/desktop"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
	"github.com/soulfactorx/pi-desktop-go/internal/webserver"
)

//go:embed build/icon.png
var icon []byte

func main() {
	desktop.FixPath()
	a := app.New()
	if ui, err := fs.Sub(frontend.Dist, "dist"); err == nil {
		app.SetDoor(a, webserver.NewDoor(a, ui, hostd.Home()))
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
		Mac: application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: !d.tray},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:               "io.github.soulfactorx.pi-desktop-go",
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
	d.NewWindow()
	d.app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) { go d.notify(a) })
	if err := d.app.Run(); err != nil {
		log.Fatal(err)
	}
}

// Desktop is what a page can do in the window and not in a browser.
type Desktop struct {
	app  *application.App
	tray bool
	// quitting: a window being closed is not to be hidden now.
	quitting atomic.Bool

	mu     sync.Mutex
	opened int
}

// NewWindow opens another window. Each shows what it likes; the
// conversations are shared.
func (d *Desktop) NewWindow() {
	d.mu.Lock()
	d.opened++
	name := fmt.Sprintf("w%d", d.opened)
	d.mu.Unlock()
	w := d.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name: name, Title: "Pi Desktop", Width: 1180, Height: 800, MinWidth: 520, MinHeight: 400,
		URL: "/?desktop=1",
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
	return d.app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(true).
		SetTitle("작업 폴더 고르기").PromptForSingleSelection()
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

// notify shows the system's notices when Pi is done or asks something and no
// window is looked at. Not one of Wails' services: it can't start in a macOS
// program without a bundle, and the app would end with it.
func (d *Desktop) notify(a *app.App) {
	n := notifications.New()
	if err := n.ServiceStartup(context.Background(), application.ServiceOptions{}); err != nil {
		log.Print("notifications: ", err)
		return
	}
	if ok, err := n.RequestNotificationAuthorization(); err != nil || !ok {
		return
	}
	n.OnNotificationResponse(func(notifications.NotificationResult) { d.show() })
	looking := func() bool {
		return slices.ContainsFunc(d.app.Window.GetAll(), func(w application.Window) bool { return w.IsFocused() })
	}
	app.Watch(context.Background(), a, looking, func(v app.Notice) {
		_ = n.SendNotification(notifications.NotificationOptions{ID: v.Session, Title: v.Title, Body: v.Text})
	})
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
}
