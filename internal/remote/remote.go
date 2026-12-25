// Package remote reaches other machines, through ssh, and the Linux systems
// inside Windows, through wsl.exe. It puts the daemon's program there and
// joins it by its standard input and output: no port is opened.
package remote

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"strings"
	"sync"
	"time"
)

// Shell makes the command that runs a script of sh on the other machine.
type Shell func(ctx context.Context, script string) *exec.Cmd

// setUpWait covers sending the program over a slow line.
const setUpWait = 10 * time.Minute

// place is where the daemon's program is on the other machine.
type place struct{ path, build string }

// Connector gives what hosts.New takes: a command joined to the daemon of the
// machine shell leads to. The first time, and after a failure (afresh), it
// looks what machine that is and whether the program is there.
func Connector(shell Shell, explain func(string) string) func(afresh bool) (*exec.Cmd, string, error) {
	var mu sync.Mutex
	var known *place
	return func(afresh bool) (*exec.Cmd, string, error) {
		mu.Lock()
		defer mu.Unlock()
		if known == nil || afresh {
			ctx, cancel := context.WithTimeout(context.Background(), setUpWait)
			defer cancel()
			p, err := setUp(ctx, shell)
			if err != nil {
				return nil, "", errors.New(explain(err.Error()))
			}
			known = &p
		}
		return shell(context.Background(), "exec "+quote(known.path)+" connect"), known.build, nil
	}
}

// home is the folder of this app's data over there (hostd.Home).
const home = `d="${PI_DESKTOP_GO_HOME:-$HOME/.pi-desktop-go/pi}/bin"`

const probe = home + `
printf 'pi-desktop-system %s %s %s\n' "$(uname -s)" "$(uname -m)" "$(uname -o 2>/dev/null)"
printf 'pi-desktop-folder %s\n' "$d"
for f in "$d"/*/pi-desktop-host; do [ -x "$f" ] && printf 'pi-desktop-have %s\n' "$f"; done
:`

func setUp(ctx context.Context, shell Shell) (place, error) {
	out, err := run(ctx, shell, probe, nil)
	if err != nil {
		return place{}, err
	}
	system, folder, have := parse(out)
	if system == "" {
		return place{}, fmt.Errorf("Pi를 돌릴 수 있는 컴퓨터가 아닙니다. Linux, macOS, Android(Termux)만 됩니다 (%s)", strings.TrimSpace(out))
	}
	file, build, err := program(ctx, system)
	if err != nil {
		return place{}, err
	}
	p := place{path.Join(folder, build, "pi-desktop-host"), build}
	for _, h := range have {
		if h == p.path {
			return p, nil
		}
	}
	f, err := os.Open(file)
	if err != nil {
		return place{}, err
	}
	defer f.Close()
	// Whole or not at all, and only if it runs and is what was sent.
	script := fmt.Sprintf(`d=%s; mkdir -p "$d" && t="$d/new-$$" && cat >"$t" && chmod 700 "$t" && "$t" version && mv "$t" "$d/pi-desktop-host"`, quote(path.Dir(p.path)))
	out, err = run(ctx, shell, script, f)
	if err != nil {
		return place{}, fmt.Errorf("데몬 프로그램을 보내지 못했습니다: %w", err)
	}
	if !strings.Contains(out, build) {
		return place{}, errors.New("보낸 데몬 프로그램이 도중에 달라졌습니다")
	}
	return p, nil
}

// parse reads what probe says; a login may say things of its own around it.
func parse(out string) (system, folder string, have []string) {
	for line := range strings.Lines(out) {
		word, rest, _ := strings.Cut(strings.TrimSpace(line), " ")
		switch word {
		case "pi-desktop-system":
			system = systemOf(strings.Fields(rest))
		case "pi-desktop-folder":
			folder = rest
		case "pi-desktop-have":
			have = append(have, rest)
		}
	}
	return
}

// systemOf turns uname's words into Go's.
func systemOf(uname []string) string {
	if len(uname) < 2 {
		return ""
	}
	arch := map[string]string{"x86_64": "amd64", "amd64": "amd64", "aarch64": "arm64", "arm64": "arm64"}[uname[1]]
	system := map[string]string{"Linux": "linux", "Darwin": "darwin"}[uname[0]]
	if len(uname) > 2 && uname[2] == "Android" {
		system = "android"
	}
	if arch == "" || system == "" {
		return ""
	}
	return system + "-" + arch
}

func run(ctx context.Context, shell Shell, script string, in io.Reader) (string, error) {
	cmd := shell(ctx, script)
	var out, said bytes.Buffer
	cmd.Stdin, cmd.Stdout, cmd.Stderr = in, &out, &said
	cmd.WaitDelay = time.Second
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		if s := strings.TrimSpace(said.String()); s != "" {
			return "", errors.New(lastLines(s, 5))
		}
		return "", err
	}
	return out.String(), nil
}

func lastLines(s string, n int) string {
	l := strings.Split(s, "\n")
	return strings.Join(l[max(0, len(l)-n):], "\n")
}

// quote makes one word of sh of any text.
func quote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }
