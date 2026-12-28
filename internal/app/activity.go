package app

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// What was installed, removed, copied and set through this app is written
// down here, so that the user can look up what happened. Neither keys nor
// what is in files are.

type Activity struct {
	At     int64  `json:"at"`
	Host   string `json:"host"`
	What   string `json:"what"`
	On     string `json:"on,omitempty"` // which file, package or folder
	Failed string `json:"failed,omitempty"`
}

const (
	activityBytes = 512 << 10 // the older half goes when the file is larger
	activityShown = 500
)

var (
	activityFile sync.Mutex
	account      = regexp.MustCompile(`(//)[^@/\s]+@`) // in the address of a git repository
)

func activityPath() string { return filepath.Join(hostd.Home(), "activity.jsonl") }

// Activities are the latest ones, the newest first.
func (a *App) Activities() ([]Activity, error) {
	activityFile.Lock()
	defer activityFile.Unlock()
	list := []Activity{}
	b, err := os.ReadFile(activityPath())
	if errors.Is(err, os.ErrNotExist) {
		return list, nil
	}
	for s := bufio.NewScanner(bytes.NewReader(b)); s.Scan(); {
		var v Activity
		if json.Unmarshal(s.Bytes(), &v) == nil {
			list = append(list, v)
		}
	}
	slices.Reverse(list)
	return list[:min(len(list), activityShown)], err
}

// note writes one down. That it can't is no reason to fail what was done.
func note(host, what, on string, failed error) {
	v := Activity{At: time.Now().UnixMilli(), Host: host, What: what, On: account.ReplaceAllString(on, "$1")}
	if failed != nil {
		v.Failed = failed.Error()
	}
	line, err := json.Marshal(v)
	if err != nil {
		return
	}
	activityFile.Lock()
	defer activityFile.Unlock()
	_ = os.MkdirAll(hostd.Home(), 0o700)
	if st, err := os.Stat(activityPath()); err == nil && st.Size() > activityBytes {
		if b, err := os.ReadFile(activityPath()); err == nil {
			_, b, _ = bytes.Cut(b[len(b)/2:], []byte("\n"))
			_ = os.WriteFile(activityPath(), b, 0o600)
		}
	}
	f, err := os.OpenFile(activityPath(), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	_, _ = f.Write(append(line, '\n'))
	f.Close()
}

// worthNoting tells what to write down of a question to a daemon, and of
// what; nothing for one that only reads.
func worthNoting(method string, params any) (what, on string) {
	switch p := params.(type) {
	case protocol.TerminalOpen:
		switch p.Kind {
		case "install":
			if first(p.Args) == "remove" {
				return "Pi 제거", ""
			}
			return "Pi 설치", first(p.Args)
		case "update":
			return "Pi 업데이트", ""
		case "script":
			return "코드 실행", p.Cwd
		case "package":
			return map[string]string{"install": "패키지 설치", "remove": "패키지 제거", "update": "패키지 업데이트"}[first(p.Args)], strings.Join(p.Args[min(1, len(p.Args)):], " ")
		}
	case protocol.TextFile:
		if method == protocol.TextWrite {
			return "파일 저장", p.Path
		}
	case protocol.ResourceRef:
		switch {
		case method == protocol.ResourceRemove:
			return "확장·스킬 지우기", p.Path
		case method == protocol.ResourceSwitch:
			if p.On {
				return "확장·스킬 켜기", p.Path
			}
			return "확장·스킬 끄기", p.Path
		}
	case protocol.Bundle:
		return "확장·스킬 넣기", p.Root
	case protocol.TrustSetParams:
		if method == protocol.TrustSet {
			return "폴더 신뢰 변경", p.Cwd
		}
	case protocol.FolderRef:
		if method == protocol.FolderInherit {
			return "위 폴더 물려받기 변경", p.Cwd
		}
	case protocol.FileChange:
		names := map[string]string{"folder": "새 폴더", "file": "새 파일", "put": "파일 올리기", "name": "파일 이름 변경", "copy": "파일 복사", "move": "파일 옮기기", "erase": "파일 지우기"}
		if on = strings.Join(p.Paths, ", "); on == "" {
			on = p.To
		}
		return names[p.What], on
	case protocol.StoredChange:
		return map[string]string{"trash": "대화 버리기", "restore": "대화 되돌리기", "erase": "휴지통 비우기"}[p.What], p.Path
	case protocol.MoveUnpack:
		if method == protocol.MoveUnpackMethod {
			return "작업 가져오기", p.To
		}
	}
	switch method {
	case protocol.LoginStartMethod:
		return "로그인 시작", params.(protocol.LoginStart).Provider
	case protocol.DataBackupMethod:
		return "Pi 데이터 백업", ""
	case protocol.AuthLogout:
		return "로그아웃", params.(protocol.LoginStart).Provider
	}
	return "", ""
}

func first(list []string) string {
	if len(list) == 0 {
		return ""
	}
	return list[0]
}
