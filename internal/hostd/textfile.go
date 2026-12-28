package hostd

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

const largestText = 1 << 20

// readText gives a text file, such as Pi's settings, with the mark of what
// it was: writeText wants it back.
func readText(path string) (protocol.TextFile, error) {
	path = expandHome(path)
	f := protocol.TextFile{Path: path}
	if !filepath.IsAbs(path) {
		return f, protocol.Errorf(protocol.CodeInvalidParams, "전체 경로가 필요합니다: %s", path)
	}
	st, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return f, nil
	}
	if err != nil {
		return f, err
	}
	if !st.Mode().IsRegular() {
		return f, errors.New("파일이 아닙니다: " + path)
	}
	if st.Size() > largestText {
		return f, errors.New("너무 커서 여기서 열 수 없습니다: " + path)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return f, err
	}
	if !utf8.Valid(b) || slices.Contains(b, 0) {
		return f, errors.New("글로 된 파일이 아닙니다: " + path)
	}
	f.Exists, f.Text, f.Mark = true, string(b), mark(b)
	return f, nil
}

func mark(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

// writeText replaces the file that was read with that mark, or makes the one
// that was not there. What it was stays beside it as .bak, unless NoBackup.
func writeText(p protocol.TextFile) (protocol.TextFile, error) {
	if len(p.Text) > largestText {
		return p, errors.New("너무 커서 저장할 수 없습니다")
	}
	unlock, err := lockFile(expandHome(p.Path))
	if err != nil {
		return p, err
	}
	defer unlock()
	now, err := readText(p.Path)
	if err != nil {
		return p, err
	}
	if now.Mark != p.Mark {
		return p, errors.New("그사이 파일이 바뀌었습니다. 다시 읽은 뒤 고치세요")
	}
	path, mode := realPath(now.Path), os.FileMode(0o600) // a link stays one
	if now.Exists {
		if st, err := os.Stat(path); err == nil {
			mode = st.Mode().Perm()
		}
		if !p.NoBackup {
			if err := replaceFile(path+".bak", []byte(now.Text), mode); err != nil {
				return p, err
			}
		}
	}
	if err := replaceFile(path, []byte(p.Text), mode); err != nil {
		return p, err
	}
	return readText(p.Path)
}

// replaceFile leaves the old file or the whole new one, never a part.
func replaceFile(path string, b []byte, mode os.FileMode) error {
	next := path + "." + random(4) + ".tmp"
	if err := os.WriteFile(next, b, mode); err != nil {
		return err
	}
	if err := os.Rename(next, path); err != nil {
		_ = os.Remove(next)
		return err
	}
	return nil
}

var variable = regexp.MustCompile(`^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$`)

// probeModels asks a server of the user's own which models it has.
func probeModels(p protocol.ModelProbe) (any, error) {
	key := p.Key
	if m := variable.FindStringSubmatch(key); m != nil {
		key = os.Getenv(m[1])
	} else if strings.HasPrefix(key, "!") {
		key = "" // a command: Pi alone runs those
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	url := strings.TrimRight(p.URL, "/") + "/models"
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, errors.New("주소가 올바르지 않습니다")
	}
	if key != "" {
		r.Header.Set("Authorization", "Bearer "+key)
		r.Header.Set("x-api-key", key)
	}
	a, err := outbound.Client(15 * time.Second).Do(r)
	if err != nil {
		return nil, errors.New("연결하지 못했습니다: " + err.Error())
	}
	defer a.Body.Close()
	if a.StatusCode != http.StatusOK {
		return nil, errors.New("서버가 거절했습니다: " + a.Status)
	}
	var list struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(a.Body).Decode(&list); err != nil {
		return nil, errors.New("모델 목록이 아닌 답이 왔습니다")
	}
	ids := []string{}
	for _, m := range list.Data {
		if m.ID != "" {
			ids = append(ids, m.ID)
		}
	}
	return ids, nil
}
