package hostd

import (
	"bytes"
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// A conversation goes to another computer as a file, with the state of its
// folder: this host packs and unpacks it, and the page carries it in pieces.
// The files are pi-desktop's own (.pisession), and so is the code for them.

//go:embed move-run.mjs
var moveRun []byte

const (
	moveMax   = 310 << 20 // a little over what is packed at most
	movePiece = 1 << 20
	moveStays = time.Hour
)

func moveDir() string { return filepath.Join(runDir(), "move") }

var moveID = regexp.MustCompile(`^[A-Z2-7]{20,}$`)

// moveFile is where a file that is on its way is kept.
func moveFile(id string) (string, error) {
	if !moveID.MatchString(id) {
		return "", protocol.Errorf(protocol.CodeInvalidParams, "옮기던 파일이 아닙니다")
	}
	return filepath.Join(moveDir(), id), nil
}

// newMove makes an empty one, and removes those that were left behind.
func newMove() (id string, err error) {
	if err := os.MkdirAll(moveDir(), 0o700); err != nil {
		return "", err
	}
	left, _ := os.ReadDir(moveDir())
	for _, f := range left {
		if st, err := f.Info(); err == nil && time.Since(st.ModTime()) > moveStays {
			_ = os.Remove(filepath.Join(moveDir(), f.Name()))
		}
	}
	id = rand.Text()
	return id, os.WriteFile(filepath.Join(moveDir(), id), nil, 0o600)
}

// runMove does one of the things in move-run.mjs.
func runMove(what string, params map[string]any) (json.RawMessage, error) {
	kit, err := agentKit()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	cmd, err := withPi(ctx, "move-run.mjs", moveRun, func(pi *protocol.PiLocation) ([]string, error) {
		return []string{pi.PackageDir, kit}, nil
	})
	if err != nil {
		return nil, err
	}
	params["what"] = what
	b, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	cmd.Stdin = bytes.NewReader(b)
	return answerOf(cmd)
}

func movePack(p protocol.MovePack) (any, error) {
	id, err := newMove()
	if err != nil {
		return nil, err
	}
	file, _ := moveFile(id)
	answer, err := runMove("pack", map[string]any{"file": file, "path": p.Path, "content": p.Content, "fullHistory": p.FullHistory, "password": p.Password})
	packed := protocol.MovePacked{ID: id}
	if err == nil {
		err = json.Unmarshal(answer, &packed)
	}
	if err != nil {
		_ = os.Remove(file)
		return nil, err
	}
	return packed, nil
}

func moveRead(p protocol.MovePiece) (any, error) {
	file, err := moveFile(p.ID)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(file)
	if err != nil {
		return nil, errors.New("옮기던 파일이 없습니다. 다시 해 주세요")
	}
	defer f.Close()
	b := make([]byte, movePiece)
	n, err := f.ReadAt(b, p.Offset)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, err
	}
	return protocol.MovePiece{ID: p.ID, Offset: p.Offset, Data: b[:n]}, nil
}

// moveWrite adds a piece at the end; one that came already is not added again.
func moveWrite(p protocol.MovePiece) (any, error) {
	file, err := moveFile(p.ID)
	if err != nil {
		return nil, err
	}
	f, err := os.OpenFile(file, os.O_WRONLY, 0)
	if err != nil {
		return nil, errors.New("옮기던 파일이 없습니다. 다시 해 주세요")
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if p.Offset < 0 || p.Offset > st.Size() || p.Offset+int64(len(p.Data)) > moveMax {
		return nil, errors.New("세션 파일이 너무 크거나 중간이 빠졌습니다")
	}
	_, err = f.WriteAt(p.Data, p.Offset)
	return nil, errors.Join(err, f.Close())
}

func moveLook(p protocol.MoveUnpack) (any, error) {
	file, err := moveFile(p.ID)
	if err != nil {
		return nil, err
	}
	return runMove("look", map[string]any{"file": file, "password": p.Password})
}

func moveUnpack(p protocol.MoveUnpack) (any, error) {
	file, err := moveFile(p.ID)
	if err != nil {
		return nil, err
	}
	if p.To == "" {
		return nil, protocol.Errorf(protocol.CodeInvalidParams, "받을 폴더를 적으세요")
	}
	sessions := sessionsDir("")
	if p.Space == agentSpace {
		sessions = filepath.Join(agentHome(), "sessions")
	}
	answer, err := runMove("unpack", map[string]any{"file": file, "password": p.Password, "to": expandHome(p.To), "agentDir": agentDir(), "sessionDir": sessions})
	if err == nil {
		_ = os.Remove(file)
	}
	return answer, err
}
