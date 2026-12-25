//go:build !linux

package desktop

// HasTray tells whether tray icons are shown here.
func HasTray() bool { return true }
