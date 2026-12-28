package hostd

import (
	"io/fs"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Who writes an extension may have the conversation load it whenever it is
// saved. The page asks what changed since it asked last; we look at times
// and sizes, which works on every disk.

const (
	watchFiles = 2000
	watchStays = 5 * time.Minute
)

type watched struct {
	files map[string]string
	asked time.Time
}

type watches struct {
	mu  sync.Mutex
	all map[string]*watched
}

// look gives the files under roots that changed, came or went since the
// last look with that id. The first look only remembers.
func (w *watches) look(p protocol.WatchLook) (any, error) {
	now := filesUnder(p.Roots)
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.all == nil {
		w.all = map[string]*watched{}
	}
	for id, v := range w.all {
		if time.Since(v.asked) > watchStays {
			delete(w.all, id)
		}
	}
	changed := []string{}
	if before := w.all[p.ID]; before != nil {
		for path, sign := range now {
			if before.files[path] != sign {
				changed = append(changed, path)
			}
		}
		for path := range before.files {
			if _, still := now[path]; !still {
				changed = append(changed, path)
			}
		}
		slices.Sort(changed)
	}
	w.all[p.ID] = &watched{now, time.Now()}
	return changed, nil
}

func filesUnder(roots []string) map[string]string {
	found := map[string]string{}
	for _, root := range roots {
		_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			switch {
			case err != nil:
				return nil // not there yet, say
			case len(found) >= watchFiles:
				return filepath.SkipAll
			case d.IsDir() && path != root && (d.Name() == "node_modules" || d.Name() == ".git"):
				return filepath.SkipDir
			case !d.Type().IsRegular():
				return nil
			}
			if info, err := d.Info(); err == nil {
				found[path] = strconv.FormatInt(info.ModTime().UnixNano(), 36) + ":" + strconv.FormatInt(info.Size(), 36)
			}
			return nil
		})
	}
	return found
}
