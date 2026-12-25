package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/hosts"
	"github.com/soulfactorx/pi-desktop-go/internal/remote"
)

// HostEntry is a machine a page can choose.
type HostEntry struct {
	ID   string `json:"id"` // local, ssh:<name> or wsl:<name>
	Name string `json:"name"`
	// SSH is how it is reached, for one the user added.
	SSH *remote.SSH `json:"ssh,omitempty"`
}

// others are the hosts besides this machine. The added ones are in a file of
// the data folder; each is connected to when it is first asked something.
type others struct {
	mu   sync.Mutex
	open map[string]*hosts.Host

	file sync.Mutex // held while hosts.json is changed
}

type hostsFile struct {
	SSH []remote.SSH `json:"ssh"`
}

func hostsPath() string { return filepath.Join(hostd.Home(), "hosts.json") }

func readHosts() (hostsFile, error) {
	var f hostsFile
	b, err := os.ReadFile(hostsPath())
	if errors.Is(err, os.ErrNotExist) {
		return f, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &f)
	}
	if err != nil {
		return f, fmt.Errorf("컴퓨터 목록을 읽지 못했습니다 (%s): %w", hostsPath(), err)
	}
	// The file can be written by hand too.
	f.SSH = slices.DeleteFunc(f.SSH, func(s remote.SSH) bool { return s.Check() != nil })
	return f, nil
}

func (f hostsFile) write() error {
	b, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(hostd.Home(), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(hostsPath()+".new", b, 0o600); err != nil {
		return err
	}
	return os.Rename(hostsPath()+".new", hostsPath())
}

func named(name string) func(remote.SSH) bool {
	return func(s remote.SSH) bool { return s.Name == name }
}

func (o *others) get(id string) (*hosts.Host, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if h := o.open[id]; h != nil {
		return h, nil
	}
	var connector func(bool) (*exec.Cmd, string, error)
	kind, name, _ := strings.Cut(id, ":")
	switch kind {
	case "ssh":
		f, err := readHosts()
		if err != nil {
			return nil, err
		}
		i := slices.IndexFunc(f.SSH, named(name))
		if i < 0 {
			return nil, fmt.Errorf("없는 컴퓨터입니다: %s", name)
		}
		connector = remote.Connector(f.SSH[i].Shell, remote.ExplainSSH)
	case "wsl":
		if !slices.Contains(remote.WSLs(), name) {
			return nil, fmt.Errorf("없는 WSL 배포판입니다: %s", name)
		}
		connector = remote.Connector(remote.WSL(name).Shell, func(s string) string { return s })
	default:
		return nil, fmt.Errorf("모르는 호스트입니다: %s", id)
	}
	if o.open == nil {
		o.open = map[string]*hosts.Host{}
	}
	o.open[id] = hosts.NewFar(connector)
	return o.open[id], nil
}

// connected are the ids of those with a connection now.
func (o *others) connected() (ids []string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	for id, h := range o.open {
		if h.Connected() {
			ids = append(ids, id)
		}
	}
	return ids
}

// drop ends the connection to a host that is no more, or is another now.
func (o *others) drop(id string) {
	o.mu.Lock()
	h := o.open[id]
	delete(o.open, id)
	o.mu.Unlock()
	if h != nil {
		h.Close()
	}
}

func (o *others) close() {
	o.mu.Lock()
	defer o.mu.Unlock()
	for _, h := range o.open {
		h.Close()
	}
}

// Hosts lists this machine and the others.
func (a *App) Hosts() ([]HostEntry, error) {
	list := []HostEntry{{ID: "local", Name: "이 기기"}}
	for _, name := range remote.WSLs() {
		list = append(list, HostEntry{ID: "wsl:" + name, Name: "WSL: " + name})
	}
	f, err := readHosts()
	for _, s := range f.SSH {
		list = append(list, HostEntry{ID: "ssh:" + s.Name, Name: s.Name, SSH: &s})
	}
	return list, err
}

// SaveHost adds a machine, or changes the one that was called before.
func (a *App) SaveHost(before string, s remote.SSH) error {
	s.Name, s.Target = strings.TrimSpace(s.Name), strings.TrimSpace(s.Target)
	if err := s.Check(); err != nil {
		return err
	}
	a.others.file.Lock()
	defer a.others.file.Unlock()
	f, err := readHosts()
	if err != nil {
		return err
	}
	if s.Name != before && slices.ContainsFunc(f.SSH, named(s.Name)) {
		return fmt.Errorf("같은 이름의 컴퓨터가 있습니다: %s", s.Name)
	}
	if i := slices.IndexFunc(f.SSH, named(before)); before != "" && i >= 0 {
		f.SSH[i] = s
	} else {
		f.SSH = append(f.SSH, s)
	}
	if err := f.write(); err != nil {
		return err
	}
	a.others.drop("ssh:" + before)
	return nil
}

// RemoveHost forgets a machine. What runs there goes on.
func (a *App) RemoveHost(name string) error {
	a.others.file.Lock()
	defer a.others.file.Unlock()
	f, err := readHosts()
	if err != nil {
		return err
	}
	f.SSH = slices.DeleteFunc(f.SSH, named(name))
	if err := f.write(); err != nil {
		return err
	}
	a.others.drop("ssh:" + name)
	return nil
}

// Reconnect has a host that couldn't be reached be tried again now.
func (a *App) Reconnect(host string) error {
	h, err := a.host(host)
	if err != nil {
		return err
	}
	h.Hurry()
	_, err = h.Info(context.Background())
	return err
}
