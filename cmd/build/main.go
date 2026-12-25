// Command build makes the app: the host daemon's program, the UI, and the
// desktop program with both inside. A Go program, so that it is the same on
// Windows, macOS and Linux.
//
//	go run ./cmd/build                       # for this machine, into build/bin
//	go run ./cmd/build -host                 # only the daemon's program
//	go run ./cmd/build -os windows -arch amd64
//	go run ./cmd/build -server -os android -arch arm64   # the web server, for Termux
package main

import (
	"crypto/sha256"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// systems are those a release can set up over SSH or in WSL.
var systems = []string{"linux-amd64", "linux-arm64", "darwin-amd64", "darwin-arm64", "android-arm64"}

func main() {
	goos := flag.String("os", runtime.GOOS, "system to build for")
	goarch := flag.String("arch", runtime.GOARCH, "processor to build for")
	onlyHost := flag.Bool("host", false, "build only the daemon's program")
	server := flag.Bool("server", false, "build pi-desktop-server (for a browser) in place of the desktop program")
	version := flag.String("version", "", "the release this is; none: one that doesn't update itself")
	noUI := flag.Bool("no-ui", false, "take the UI already in frontend/dist")
	flag.Parse()
	if err := build(*goos, *goarch, *onlyHost, *server, *noUI, *version); err != nil {
		fmt.Fprintln(os.Stderr, "build:", err)
		os.Exit(1)
	}
}

func build(goos, goarch string, onlyHost, server, noUI bool, version string) error {
	exe := ""
	if goos == "windows" {
		exe = ".exe"
	}
	target := []string{"GOOS=" + goos, "GOARCH=" + goarch}

	// The daemon needs no C library: it has to run on any Linux, an SSH
	// host's too. Only the target's own goes into the app.
	bin := filepath.Join("internal", "hostbin", "bin")
	old, _ := filepath.Glob(filepath.Join(bin, "pi-desktop-host*"))
	for _, f := range old {
		_ = os.Remove(f)
	}
	// It is the same whenever its code is, whatever the commit or the
	// release: another daemon means conversations to start again.
	daemon := func(target []string, file string) error {
		return run(".", append(target, "CGO_ENABLED=0"), "go", "build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w", "-o", file, "./cmd/pi-desktop-host")
	}
	if err := daemon(target, filepath.Join(bin, "pi-desktop-host"+exe)); err != nil || onlyHost {
		return err
	}
	// A release goes to other systems too, over SSH (internal/remote): their
	// programs are files of the release, the app knows only their digests.
	if err := os.RemoveAll(filepath.Join("build", "hosts")); err != nil {
		return err
	}
	digests := map[string]string{}
	if version != "" {
		for _, system := range systems {
			file := filepath.Join("build", "hosts", "pi-desktop-host-"+system)
			other, arch, _ := strings.Cut(system, "-")
			if err := daemon([]string{"GOOS=" + other, "GOARCH=" + arch}, file); err != nil {
				return err
			}
			b, err := os.ReadFile(file)
			if err != nil {
				return err
			}
			digests[system] = fmt.Sprintf("%x", sha256.Sum256(b))
		}
	}
	list, err := json.Marshal(digests)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(bin, "others.json"), list, 0o600); err != nil {
		return err
	}
	if !noUI {
		if err := run("frontend", nil, "npm", "ci", "--no-audit", "--no-fund"); err != nil {
			return err
		}
		if err := run("frontend", nil, "npm", "run", "build"); err != nil {
			return err
		}
	}
	stamp := ""
	if version != "" {
		stamp = " -X github.com/soulfactorx/pi-desktop-go/internal/update.Version=" + version
	}
	if server {
		return run(".", append(target, "CGO_ENABLED=0"), "go", "build", "-trimpath", "-ldflags", "-s -w"+stamp,
			"-o", filepath.Join("build", "bin", "pi-desktop-server"+exe), "./cmd/pi-desktop-server")
	}
	flags := "-s -w" + stamp
	env := target
	if goos == "windows" {
		flags += " -H windowsgui"
		env = append(env, "CGO_ENABLED=0")
	} else {
		env = append(env, "CGO_ENABLED=1")
	}
	return run(".", env, "go", "build", "-tags", "production,devtools", "-trimpath", "-ldflags", flags,
		"-o", filepath.Join("build", "bin", "pi-desktop"+exe), ".")
}

func run(dir string, env []string, name string, args ...string) error {
	fmt.Println("+", name, args)
	path, err := exec.LookPath(name) // npm is npm.cmd on Windows
	if err != nil {
		return err
	}
	cmd := exec.Command(path, args...)
	cmd.Dir, cmd.Env = dir, append(os.Environ(), env...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	return cmd.Run()
}
