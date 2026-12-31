package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
)

// Unseen is a notice that the user has not looked into yet. The pages show
// where it came from.
type Unseen struct {
	ID      string `json:"id"`
	Host    string `json:"host"`
	Space   string `json:"space"`   // as a session's
	Session string `json:"session"` // "" for what the agent and Mate do by themselves
	Title   string `json:"title"`
	Text    string `json:"text"`
	At      int64  `json:"at"` // in milliseconds

	Of string `json:"of"` // the conversation or the task: only the latest of each is kept
}

const unseenKept = 30

var unseenLock sync.Mutex

func unseenPath() string { return filepath.Join(hostd.Home(), "unseen.json") }

// readUnseen reads them each time, because the window and the web server can
// run side by side, and an update starts the program anew.
func readUnseen() ([]Unseen, error) {
	list := []Unseen{}
	b, err := os.ReadFile(unseenPath())
	if errors.Is(err, fs.ErrNotExist) {
		return list, nil
	}
	if err != nil {
		return nil, err
	}
	if json.Unmarshal(b, &list) != nil || list == nil {
		return []Unseen{}, nil // broken: the next one writes it anew
	}
	return list, nil
}

func changeUnseen(change func([]Unseen) []Unseen) error {
	unseenLock.Lock()
	defer unseenLock.Unlock()
	list, err := readUnseen()
	if err != nil {
		return err
	}
	b, err := json.Marshal(change(list))
	if err != nil {
		return err
	}
	if err := os.MkdirAll(hostd.Home(), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(unseenPath()+".new", b, 0o600); err != nil {
		return err
	}
	return os.Rename(unseenPath()+".new", unseenPath())
}

func addUnseen(n Notice, at time.Time) error {
	of := fmt.Sprintf("%s session %s", n.Host, n.Session)
	if n.Session == "" {
		of = fmt.Sprintf("%s task %s", n.Host, n.Task)
	}
	return changeUnseen(func(list []Unseen) []Unseen {
		list = slices.DeleteFunc(list, func(u Unseen) bool { return u.Of == of })
		list = append(list, Unseen{ID: fmt.Sprintf("%s %d", of, at.UnixNano()), Host: n.Host, Space: n.Space, Session: n.Session, Title: n.Title, Text: n.Text, At: at.UnixMilli(), Of: of})
		return list[max(0, len(list)-unseenKept):]
	})
}

// Unseen lists the notices not looked into yet, the oldest first.
func (a *App) Unseen() ([]Unseen, error) {
	unseenLock.Lock()
	defer unseenLock.Unlock()
	return readUnseen()
}

// Seen takes the notices with these IDs off that list. One that came since of
// the same conversation has another ID, and stays.
func (a *App) Seen(ids []string) error {
	return changeUnseen(func(list []Unseen) []Unseen {
		return slices.DeleteFunc(list, func(u Unseen) bool { return slices.Contains(ids, u.ID) })
	})
}
