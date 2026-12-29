// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

// shared.go is what the passes of one library build share through their context: the game's modules,
// opened once (each pass used to open its own, about 20 times a build, every one an index of the
// whole install), and the effect files (effect_files.go).

import (
	"context"
	"log/slog"
	"strings"
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/library"
)

// buildShared is one build's shared readers and files. Safe for concurrent use: an index, and the
// Library's readers over one, only read once they are open.
type buildShared struct {
	files   *effectFiles
	indexes parallel.Memo[string, *himap.ModuleIndex] // by module paths
	games   parallel.Memo[string, *library.Game]

	mu    sync.Mutex
	opens []func() error // what close closes
}

type sharedKey struct{}

// withShared gives the passes run under the returned context s.
func withShared(ctx context.Context, s *buildShared) context.Context {
	return context.WithValue(ctx, sharedKey{}, s)
}

// close waits for the last pictures and closes the modules, once the passes have returned.
func (s *buildShared) close(ctx context.Context) {
	_ = s.files.wait() // Build has already answered a failure
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.opens {
		if err := c(); err != nil {
			slog.WarnContext(ctx, "closing module index", "err", err)
		}
	}
	s.opens = nil
}

func (s *buildShared) opened(c func() error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.opens = append(s.opens, c)
}

// openIndex opens the index of the modules `paths`, the build's own when ctx carries one (withShared);
// done releases it.
func openIndex(ctx context.Context, paths ...string) (ix *himap.ModuleIndex, done func(), err error) {
	s, ok := ctx.Value(sharedKey{}).(*buildShared)
	if !ok {
		if ix, err = himap.NewModuleIndex(paths...); err != nil {
			return nil, nil, err
		}
		return ix, func() { closeModuleIndex(ctx, ix) }, nil
	}
	ix, _, err = s.indexes.Get(strings.Join(paths, "|"), func() (*himap.ModuleIndex, bool, error) {
		ix, err := himap.NewModuleIndex(paths...)
		if err != nil {
			return nil, false, err
		}
		s.opened(ix.Close)
		return ix, true, nil
	})
	return ix, func() {}, err
}

// openLibrary opens The Library's readers over the modules `paths`, the build's own when ctx carries
// them (withShared); done releases them.
func openLibrary(ctx context.Context, paths ...string) (gm *library.Game, done func(), err error) {
	s, ok := ctx.Value(sharedKey{}).(*buildShared)
	if !ok {
		if gm, err = library.OpenModules(paths...); err != nil {
			return nil, nil, err
		}
		return gm, func() { _ = gm.Close() }, nil
	}
	gm, _, err = s.games.Get(strings.Join(paths, "|"), func() (*library.Game, bool, error) {
		gm, err := library.OpenModules(paths...)
		if err != nil {
			return nil, false, err
		}
		s.opened(gm.Close)
		return gm, true, nil
	})
	return gm, func() {}, err
}

// newEffectWriter writes effect files into dir: among the build's own when ctx carries them
// (withShared), else each on disk when its call returns.
func newEffectWriter(ctx context.Context, a *himap.Arsenal, dir string) effectWriter {
	if s, ok := ctx.Value(sharedKey{}).(*buildShared); ok && s.files.dir == dir {
		return effectWriter{a: a, files: s.files}
	}
	return effectWriter{a: a, files: newEffectFiles(dir, 0)}
}
