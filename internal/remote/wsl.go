package remote

import (
	"bytes"
	"context"
	"encoding/binary"
	"os/exec"
	"runtime"
	"strings"
	"time"
	"unicode/utf16"
)

// WSL is the Linux system of that name inside this Windows.
type WSL string

func (w WSL) Shell(ctx context.Context, script string) *exec.Cmd {
	return exec.CommandContext(ctx, "wsl.exe", "-d", string(w), "--cd", "~", "--exec", "sh", "-c", script)
}

// WSLs lists those there are.
func WSLs() []string {
	if runtime.GOOS != "windows" {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "wsl.exe", "-l", "-q")
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	return names(out)
}

// names reads wsl.exe's list, which is in UTF-16 unless WSL_UTF8 is set.
// Docker's own systems hold no Pi.
func names(out []byte) (list []string) {
	text := string(out)
	if bytes.IndexByte(out, 0) >= 0 {
		units := make([]uint16, len(out)/2)
		for i := range units {
			units[i] = binary.LittleEndian.Uint16(out[2*i:])
		}
		text = string(utf16.Decode(units))
	}
	for line := range strings.Lines(strings.TrimPrefix(text, "\ufeff")) {
		if name := strings.TrimSpace(line); name != "" && !strings.HasPrefix(name, "docker-desktop") {
			list = append(list, name)
		}
	}
	return list
}
