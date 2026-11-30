// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package theater

import "github.com/llampwall/infinite-theater-3d/internal/server"

// ErrBuilding is the refusal of RemoveMatch and RemoveMap while a build that reads the files to
// remove is running. Nothing was removed; ask again when the build is over.
var ErrBuilding = server.ErrBuilding

// Usage is the room Config.DataDir takes, in bytes, told apart by what holds it.
type Usage struct {
	// Libraries is the one-time libraries (weapons, first-person view, armor pieces, icons,
	// sounds, backdrop, the coatings export). They are never removed by this package.
	Libraries int64
	// Maps has one entry per map that has a built file or a registered match, sorted by key.
	Maps []MapUsage
	// Textures is the depot of images the map object layers share, each stored once. It is not
	// part of any MapUsage: a texture may serve layers of several maps.
	Textures int64
	// Other is everything else under the folder: definitions shared by every registration,
	// files no registered match or built map owns, temporary files.
	Other int64
}

// MapUsage is one map's share of the folder.
type MapUsage struct {
	// MapKey names the map in the scene's folder; RemoveMap takes it.
	MapKey string
	// Bytes is the whole share: the map's files, its registered matches' folders and the shared
	// cache copies of their layers.
	Bytes int64
	// MapBytes is the map's own files, every quality.
	MapBytes int64
	// LayerBytes is the map object layers of the map's matches, every quality, with their shared
	// cache copies. It is part of Bytes.
	LayerBytes int64
	// MatchIDs are the registered matches of the map, sorted.
	MatchIDs []string
}

// Usage measures Config.DataDir. It reads the folder and changes nothing.
func (h *Host) Usage() (Usage, error) {
	u, err := h.s.Usage()
	if err != nil {
		return Usage{}, err
	}
	out := Usage{Libraries: u.Libraries, Textures: u.Textures, Other: u.Other}
	for _, m := range u.Maps {
		out.Maps = append(out.Maps, MapUsage(m))
	}
	return out, nil
}

// RemoveMatch removes a registered match: its folder (the data Register stored and the layers
// built from it), the cache copies of its layers no other match of the map shares, and the
// shared textures no layer names any more. Its map stays. Afterwards the match reads
// StateAbsent until it is registered again. A match that is not there frees 0 and is no error.
// ErrBuilding when the match's layer or its map is being built, with nothing removed; the
// match's queued builds are taken out of the queue.
//
// A shared texture is deleted only when no layer file left on disk names it (the images of a
// layer are read from the layer's own header), and never while any layer is being built, since
// a build reuses a texture already in the depot without writing it again; those textures go with
// a later removal. A layer file that cannot be read keeps every texture.
func (h *Host) RemoveMatch(matchID string) (freed int64, err error) { return h.s.RemoveMatch(matchID) }

// RemoveMap removes a map's built files, every quality, and the layers built for its registered
// matches with their cache copies, then the shared textures no layer names any more (see
// RemoveMatch). The matches stay registered, so the map builds again when a match asks. A map
// that is not there frees 0 and is no error. ErrBuilding when the map or one of its matches'
// layers is being built, with nothing removed; their queued builds are taken out of the queue.
func (h *Host) RemoveMap(mapKey string) (freed int64, err error) { return h.s.RemoveMap(mapKey) }

// Cancel takes the match's queued builds at quality q out of the queue and cancels the one that
// runs, for its map and its map object layer. A map that other matches wait on stops for them
// too. A running build stops at its next checkpoint, so the state returned may still read
// StateBuilding until then. An unknown quality is StateFailed.
func (h *Host) Cancel(matchID string, q Quality) Status {
	quality, ok := parseQuality(q)
	if !ok {
		return unknownQuality(q)
	}
	return status(h.s.Cancel(matchID, quality))
}

// LibrariesStatus is the state of the libraries' first build, as the states of Status: absent
// until PrepareLibraries has queued them, building or queued while they build (Progress is the
// mean of the libraries), failed with the error of one that failed, ready when each is built,
// unavailable without a game.
func (h *Host) LibrariesStatus() Status { return status(h.s.LibrariesStatus()) }
