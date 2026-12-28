package app

import (
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// The user's files on a machine, and what there is to know of a folder.

const filesWait = 30 * time.Minute // copying a large folder takes its time

func (a *App) Files(host, path string) (protocol.FileList, error) {
	return ask[protocol.FileList](a, host, protocol.FilesList, protocol.ListDirParams{Path: path}, quick)
}

func (a *App) ChangeFiles(host string, p protocol.FileChange) error {
	_, err := ask[any](a, host, protocol.FilesChange, p, filesWait)
	return err
}

// ReadFile gives a piece of a file; one shorter than the last is the end.
func (a *App) ReadFile(host, path string, offset int64) (protocol.MovePiece, error) {
	return ask[protocol.MovePiece](a, host, protocol.FilesRead, protocol.FilePiece{Path: path, Offset: offset}, time.Minute)
}

func (a *App) FileUsage(host, path string) (protocol.FileUsage, error) {
	return ask[protocol.FileUsage](a, host, protocol.FilesUsage, protocol.ListDirParams{Path: path}, 2*time.Minute)
}

func (a *App) Folder(host, cwd string) (protocol.Folder, error) {
	return ask[protocol.Folder](a, host, protocol.FolderAbout, protocol.FolderRef{Cwd: cwd}, time.Minute)
}

func (a *App) FolderDiff(host, cwd, path string) (string, error) {
	return ask[string](a, host, protocol.FolderDiff, protocol.FolderRef{Cwd: cwd, Path: path}, quick)
}

// FolderOwn has a folder take nothing from those above it, or have it again.
func (a *App) FolderOwn(host, cwd string, own bool) error {
	_, err := ask[any](a, host, protocol.FolderInherit, protocol.FolderRef{Cwd: cwd, Own: own}, quick)
	return err
}

// NextPrompt guesses what the user will write next.
func (a *App) NextPrompt(host string, p protocol.NextPrompt) (string, error) {
	return ask[string](a, host, protocol.PromptNext, p, time.Minute)
}

// LookAgain gives the files under some folders that changed since it was
// asked last with the same id.
func (a *App) LookAgain(host string, p protocol.WatchLook) ([]string, error) {
	return ask[[]string](a, host, protocol.WatchLookMethod, p, quick)
}
