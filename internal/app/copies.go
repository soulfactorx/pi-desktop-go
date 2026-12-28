package app

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
)

// Copy is a skill or the like that was copied from one machine to another,
// kept in copies.json: later the user sees where it came from, and whether
// either has changed since.
type Copy struct {
	Host     string `json:"host"`
	Root     string `json:"root"`
	From     string `json:"from"`
	FromRoot string `json:"fromRoot"`
	Mark     string `json:"mark"` // as both were then, see protocol.Bundle
	At       int64  `json:"at"`
}

var copiesFile sync.Mutex

func copiesPath() string { return filepath.Join(hostd.Home(), "copies.json") }

func readCopies() ([]Copy, error) {
	list := []Copy{}
	b, err := os.ReadFile(copiesPath())
	if errors.Is(err, os.ErrNotExist) {
		return list, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &list)
	}
	return list, err
}

// Copies are those that were copied to a machine.
func (a *App) Copies(host string) ([]Copy, error) {
	copiesFile.Lock()
	defer copiesFile.Unlock()
	list, err := readCopies()
	return slices.DeleteFunc(list, func(c Copy) bool { return c.Host != host }), err
}

// Copied writes one down, in place of what was copied there before.
func (a *App) Copied(c Copy) error {
	copiesFile.Lock()
	defer copiesFile.Unlock()
	list, err := readCopies()
	if err != nil {
		return err
	}
	c.At = time.Now().UnixMilli()
	list = append(slices.DeleteFunc(list, func(o Copy) bool { return o.Host == c.Host && o.Root == c.Root }), c)
	b, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	part := copiesPath() + ".part"
	if err := os.WriteFile(part, b, 0o600); err != nil {
		return err
	}
	return os.Rename(part, copiesPath())
}
