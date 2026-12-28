//go:build !windows

package desktop

func registered() (bool, error)   { return false, nil }
func register(string, bool) error { return nil }
