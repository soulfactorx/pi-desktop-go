package remote

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
)

// SSH is a machine the user named. How to sign in there is ssh's own matter,
// its keys and ~/.ssh/config: nothing of it is kept here.
type SSH struct {
	Name   string `json:"name"`
	Target string `json:"target"` // user@address, or a Host of ~/.ssh/config
	Port   int    `json:"port,omitempty"`
}

// target has nothing in it that ssh takes for an option or a shell for its own.
var target = regexp.MustCompile(`^[A-Za-z0-9_.\[][A-Za-z0-9_.@:%\[\]-]*$`)

// Check tells what is wrong with what the user wrote.
func (s SSH) Check() error {
	switch {
	case strings.TrimSpace(s.Name) == "" || strings.ContainsAny(s.Name, "\n\r"):
		return errors.New("이름을 입력하세요")
	case !target.MatchString(s.Target):
		return errors.New("접속할 곳을 user@192.168.0.10처럼 쓰거나 ~/.ssh/config의 Host 이름을 쓰세요")
	case s.Port < 0 || s.Port > 65535:
		return errors.New("포트는 1에서 65535 사이의 숫자입니다")
	}
	return nil
}

func ssh() string {
	if runtime.GOOS == "windows" {
		// Its own, before one that came with Git: that is where the keys are.
		if own := filepath.Join(os.Getenv("SystemRoot"), "System32", "OpenSSH", "ssh.exe"); exists(own) {
			return own
		}
	}
	return "ssh"
}

func exists(file string) bool {
	_, err := os.Stat(file)
	return err == nil
}

// Shell runs scripts there. ssh never asks anything here (BatchMode): the key
// of a machine seen for the first time is taken, another one than before is
// not. A line that went dead is noticed after 45 seconds.
func (s SSH) Shell(ctx context.Context, script string) *exec.Cmd {
	args := []string{"-T", "-C", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15",
		"-o", "ServerAliveCountMax=3", "-o", "StrictHostKeyChecking=accept-new"}
	if s.Port != 0 {
		args = append(args, "-p", strconv.Itoa(s.Port))
	}
	// The user's own shell there reads the command, whichever it is.
	return exec.CommandContext(ctx, ssh(), append(args, s.Target, "sh -c "+quote(script))...)
}

// ExplainSSH says what can be done about an error of ssh.
func ExplainSSH(said string) string {
	has := func(words ...string) bool {
		for _, w := range words {
			if strings.Contains(said, w) {
				return true
			}
		}
		return false
	}
	switch {
	case has("executable file not found"):
		return "이 기기에 ssh가 없습니다. Termux에서는 pkg install openssh 로 설치하세요"
	case has("REMOTE HOST IDENTIFICATION HAS CHANGED", "Host key verification failed"):
		return "서버의 호스트 키가 예전과 다릅니다. 서버가 바뀐 것이 맞으면 ~/.ssh/known_hosts에서 예전 키를 지우세요\n" + said
	case has("Permission denied"):
		return "키로 로그인할 수 없습니다. 이 기기의 키를 그 컴퓨터에 등록해야 합니다\n" + said
	case has("timed out", "refused", "No route to host", "Could not resolve", "unreachable"):
		return "컴퓨터에 닿지 못했습니다. 주소와 포트, 그 컴퓨터의 SSH 서버가 켜져 있는지 확인하세요\n" + said
	}
	return said
}
