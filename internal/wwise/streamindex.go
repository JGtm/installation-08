// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// streamindex.go indexes the streamed media of the game's Sound\win file packages (`.pck`, AKPK),
// one id to the package and entry that holds it, so a `snd!` event whose media is not embedded in
// a bank can still be read: the bytes at the entry's offset/size are a complete .wem, decoded or
// repacked exactly like an embedded one (CONFIRMED against the Library's own pick rule,
// mapextractor/internal/himap/sound_library.go:305-337,541-602). Every install keeps a folder per
// package kind under Sound\win: SFX (non-dialogue sounds — explosions, weapons, UI) and one per
// language (dialogue). A caller already prefers a bank's own Embedded copy when it has one; this
// index is consulted only when it does not.

// StreamFolderSFX and StreamFolderEnglish are the two package folder names the pick rule favors,
// in order, before falling back to whichever folder was found first.
const (
	StreamFolderSFX     = "SFX"
	StreamFolderEnglish = "English(US)"
)

// StreamEntry is one streamed media's location: the package that holds it and its entry.
type StreamEntry struct {
	Package *Package
	Entry   PackageEntry
}

// StreamIndex maps a streamed media id to where its bytes are, across every package under a
// Sound\win folder.
type StreamIndex struct {
	entries map[uint32]StreamEntry
}

// BuildStreamIndex walks soundWinDir (the game's Sound\win, announcer.SoundRoot's result) for
// every `.pck` package one folder down, and indexes its streamed media (the Streams table only —
// Banks are read elsewhere, Externals use a 64-bit id space this index does not carry) by id.
// When more than one package carries the same id, the SFX folder's copy wins, then
// StreamFolderEnglish's, then whichever folder os.ReadDir visited first (stable, alphabetical).
func BuildStreamIndex(soundWinDir string) (*StreamIndex, error) {
	folders, err := os.ReadDir(soundWinDir)
	if err != nil {
		return nil, fmt.Errorf("wwise: stream index: %w", err)
	}
	idx := &StreamIndex{entries: map[uint32]StreamEntry{}}
	rank := map[uint32]int{}
	for _, folder := range folders {
		if !folder.IsDir() {
			continue
		}
		priority := folderPriority(folder.Name())
		dir := filepath.Join(soundWinDir, folder.Name())
		packs, err := os.ReadDir(dir)
		if err != nil {
			return nil, fmt.Errorf("wwise: stream index: %w", err)
		}
		for _, f := range packs {
			if f.IsDir() || !strings.EqualFold(filepath.Ext(f.Name()), ".pck") {
				continue
			}
			p, err := ReadPackageFile(filepath.Join(dir, f.Name()))
			if err != nil {
				return nil, err
			}
			for _, e := range p.Entries {
				// Banks are read elsewhere (loadBanks); Streams and Externals are both fair
				// game here, the same two tables internal/ambience's own streams.open() takes
				// (pe.Table != wwise.TableBanks). Externals carry a 64-bit id space; one outside
				// uint32 range cannot be a bank's own 32-bit media id anyway.
				if e.Table == TableBanks || e.ID > 0xFFFFFFFF {
					continue
				}
				id := uint32(e.ID)
				if cur, ok := rank[id]; ok && cur <= priority {
					continue
				}
				idx.entries[id] = StreamEntry{Package: p, Entry: e}
				rank[id] = priority
			}
		}
	}
	return idx, nil
}

// folderPriority ranks a package folder for the pick rule: SFX first, then English(US), then
// everything else tied (first found wins among those, by the caller's own insert-if-lower check).
func folderPriority(name string) int {
	switch {
	case strings.EqualFold(name, StreamFolderSFX):
		return 0
	case strings.EqualFold(name, StreamFolderEnglish):
		return 1
	default:
		return 2
	}
}

// Read returns a streamed media's bytes, and whether the index carries that id at all.
func (idx *StreamIndex) Read(id uint32) ([]byte, bool, error) {
	if idx == nil {
		return nil, false, nil
	}
	e, ok := idx.entries[id]
	if !ok {
		return nil, false, nil
	}
	raw, err := e.Package.ReadEntry(e.Entry)
	if err != nil {
		return nil, true, err
	}
	return raw, true, nil
}
