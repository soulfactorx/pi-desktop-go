package app

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const moveWait = 20 * time.Minute

// MovePlan tells what of a conversation and its folder can go to another
// computer. This and the other answers are those of agentkit's session-transfer.ts.
func (a *App) MovePlan(host, path string) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.MovePlanMethod, protocol.MovePack{Path: path}, moveWait)
}

// MovePack makes the file. MoveRead gives it in pieces, and MoveDrop forgets it.
func (a *App) MovePack(host string, p protocol.MovePack) (protocol.MovePacked, error) {
	return ask[protocol.MovePacked](a, host, protocol.MovePackMethod, p, moveWait)
}

func (a *App) MoveRead(host, id string, offset int64) (protocol.MovePiece, error) {
	return ask[protocol.MovePiece](a, host, protocol.MoveReadMethod, protocol.MovePiece{ID: id, Offset: offset}, time.Minute)
}

func (a *App) MoveDrop(host, id string) error {
	_, err := ask[json.RawMessage](a, host, protocol.MoveDropMethod, protocol.MovePiece{ID: id}, time.Minute)
	return err
}

// MoveSave puts the file among this computer's downloads and tells where: the
// desktop's window can't download as a browser does.
func (a *App) MoveSave(host, id, name string) (path string, err error) {
	return download(name, func(offset int64) (protocol.MovePiece, error) { return a.MoveRead(host, id, offset) })
}

// SaveFile brings any file of a machine to this one's Downloads folder.
func (a *App) SaveFile(host, path string) (string, error) {
	return download(path, func(offset int64) (protocol.MovePiece, error) { return a.ReadFile(host, path, offset) })
}

func download(name string, read func(int64) (protocol.MovePiece, error)) (path string, err error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(home, "Downloads")
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		dir = home
	}
	f, err := createNew(dir, name)
	if err != nil {
		return "", err
	}
	defer func() {
		if err = errors.Join(err, f.Close()); err != nil {
			_ = os.Remove(f.Name())
		}
	}()
	for offset := int64(0); ; {
		p, err := read(offset)
		if err != nil {
			return "", err
		}
		if len(p.Data) == 0 {
			return f.Name(), nil
		}
		if _, err := f.Write(p.Data); err != nil {
			return "", err
		}
		offset += int64(len(p.Data))
	}
}

// createNew makes a file of that name, or with a number when there is one.
func createNew(dir, name string) (*os.File, error) {
	name = filepath.Base(strings.ReplaceAll(name, `\`, "/"))
	ext := filepath.Ext(name)
	for n := 1; ; n++ {
		as := name
		if n > 1 {
			as = strings.TrimSuffix(name, ext) + " (" + strconv.Itoa(n) + ")" + ext
		}
		f, err := os.OpenFile(filepath.Join(dir, as), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if !errors.Is(err, fs.ErrExist) {
			return f, err
		}
	}
}

// MoveBegin takes in a file from another computer: MoveWrite brings it in
// pieces, MoveLook tells what is in it, and MoveUnpack puts it in a folder.
func (a *App) MoveBegin(host string) (string, error) {
	return ask[string](a, host, protocol.MoveBeginMethod, nil, time.Minute)
}

func (a *App) MoveWrite(host string, p protocol.MovePiece) error {
	_, err := ask[json.RawMessage](a, host, protocol.MoveWriteMethod, p, time.Minute)
	return err
}

func (a *App) MoveLook(host string, p protocol.MoveUnpack) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.MoveLookMethod, p, moveWait)
}

func (a *App) MoveUnpack(host string, p protocol.MoveUnpack) (json.RawMessage, error) {
	return ask[json.RawMessage](a, host, protocol.MoveUnpackMethod, p, moveWait)
}
