package hostd

import (
	"io"
	"os"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Another program, Pi in a terminal say, may write to the file of a
// conversation that is open here. Our Pi doesn't notice, and would go on
// from where it was: the user is told, to choose.

const (
	outsideLook  = 2 * time.Second
	outsideGrace = 3 * time.Second // Pi writes to the file only when it does something
	outsideRead  = 4 << 20
)

// watchOutside looks at the file until Pi ends.
func (s *session) watchOutside() {
	var file string
	var size int64
	for {
		select {
		case <-s.pi.done:
			return
		case <-time.After(outsideLook):
		}
		s.mu.Lock()
		now, active, busy := s.file, s.active, s.busy
		s.mu.Unlock()
		st, err := os.Stat(now)
		if now == "" || err != nil {
			continue
		}
		if now != file || busy || st.Size() < size {
			file, size = now, st.Size()
			continue
		}
		if st.Size() == size {
			continue
		}
		from := size
		size = st.Size()
		if st.ModTime().Sub(active) < outsideGrace || !hasMessage(file, from, size) {
			continue
		}
		s.setOutside(true)
	}
}

func (s *session) setOutside(yes bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.outside = yes
}

// hasMessage tells whether that part of a file has something that was said:
// other entries may come without our Pi telling of them.
func hasMessage(path string, from, to int64) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	b, _ := io.ReadAll(io.NewSectionReader(f, from, min(to-from, outsideRead)))
	return strings.Contains(string(b), `"type":"message"`)
}

// exportPage has Pi write the conversation as a web page. The app takes it
// away as it does with a conversation that moves (move.go).
func (s *session) exportPage() (any, error) {
	id, err := newMove()
	if err != nil {
		return nil, err
	}
	file, _ := moveFile(id)
	get, err := s.pi.ask(command{"type": rawJSON("export_html"), "outputPath": rawJSON(file)}, moveStays, nil)
	if err == nil {
		var r *response
		if r, err = get(); err == nil && !r.Success {
			err = protocol.Errorf(protocol.CodeInvalidParams, "HTML로 저장하지 못했습니다: %s", r.problem())
		}
	}
	st, statErr := os.Stat(file)
	if err == nil {
		err = statErr
	}
	if err != nil {
		_ = os.Remove(file)
		return nil, err
	}
	return protocol.MovePacked{ID: id, Size: st.Size(), Name: pageName(s.summary().Title)}, nil
}

func pageName(title string) string {
	name := strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < ' ' || strings.ContainsRune(`/\:*?"<>|`, r) {
			return ' '
		}
		return r
	}, title))
	if r := []rune(name); len(r) > 60 {
		name = strings.TrimSpace(string(r[:60]))
	}
	if name = strings.Trim(name, "."); name == "" {
		name = "대화"
	}
	return name + ".html"
}
