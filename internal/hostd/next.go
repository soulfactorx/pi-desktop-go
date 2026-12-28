package hostd

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// A guess at what the user will write next, for who turned that on. Another
// Pi makes it, with nothing loaded and nothing kept: the conversation's own
// knows nothing of it.

const (
	nextWait    = 40 * time.Second
	nextRead    = 8000 // fits Windows' longest command line well
	nextLongest = 300
	nextSystem  = "You predict the next message a user will type to their coding agent. " +
		"You are given the recent conversation between the user and the agent. " +
		"Reply with only that next user message: one short line, in the user's language and tone, the way they would type it " +
		"(for example a natural follow-up request, the next step of the work, or a short confirmation). " +
		"Do not answer it, do not explain, do not add quotes or labels. " +
		"If you cannot predict it with reasonable confidence, reply with exactly NONE."
)

func guessNext(p protocol.NextPrompt) (any, error) {
	talk := []rune(p.Talk)
	talk = talk[max(0, len(talk)-nextRead):]
	pi, err := locatePi("")
	if err != nil {
		return nil, err
	}
	node, err := findNode(pi)
	if err != nil {
		return nil, err
	}
	args := append(caArgs(node.version), pi.CliPath, "-p", "--no-session", "--no-tools", "--no-extensions", "--no-mcp", "--no-skills",
		"--no-prompt-templates", "--no-themes", "--no-context-files", "--no-approve", "--offline", "--thinking", "off")
	if p.Model != "" {
		args = append(args, "--model", p.Model)
	}
	args = append(args, "--system-prompt", nextSystem, "--", "Recent conversation:\n\n"+string(talk)+"\n\nThe user's next message:")
	ctx, cancel := context.WithTimeout(context.Background(), nextWait)
	defer cancel()
	cmd := exec.CommandContext(ctx, node.path, args...)
	cmd.Dir, cmd.Env = userHome(), piEnv(pi, node, nil)
	hideWindow(cmd)
	cmd.WaitDelay = time.Second
	var wrong bytes.Buffer
	cmd.Stderr = &wrong
	b, err := cmd.Output()
	if err != nil {
		lines := strings.Split(strings.TrimSpace(wrong.String()), "\n")
		return nil, errors.New("다음 말을 짐작하지 못했습니다: " + lines[len(lines)-1])
	}
	return cleanNext(string(b)), nil
}

var (
	fence   = regexp.MustCompile("```[a-z]*\n?")
	label   = regexp.MustCompile(`(?i)^(?:(?:the )?user(?:'s next message)?|next message|사용자|다음 입력)\s*[:：]\s*`)
	nothing = regexp.MustCompile(`(?i)^none\.?$`)
)

// cleanNext takes the one line out of what the model said.
func cleanNext(said string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(fence.ReplaceAllString(said, "")), "\n")
	line = strings.Trim(label.ReplaceAllString(strings.TrimSpace(line), ""), "\"'“”‘’「」『』 ")
	if nothing.MatchString(line) {
		return ""
	}
	if r := []rune(line); len(r) > nextLongest {
		return string(r[:nextLongest-1]) + "…"
	}
	return line
}
