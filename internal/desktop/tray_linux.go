package desktop

import (
	"context"
	"time"

	"github.com/godbus/dbus/v5"
)

// HasTray tells whether anything shows tray icons here: GNOME without its
// extension doesn't, and a window hidden there could not be found again.
func HasTray() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	conn, err := dbus.ConnectSessionBus(dbus.WithContext(ctx))
	if err != nil {
		return false
	}
	defer conn.Close()
	var has bool
	err = conn.BusObject().CallWithContext(ctx, "org.freedesktop.DBus.NameHasOwner", 0, "org.kde.StatusNotifierWatcher").Store(&has)
	return err == nil && has
}
