// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package library

// forge_mp_type.go (LOCAL-CHANGE (infinite-theater-3d, onyx)): an object definition's multiplayer
// object type, ported from infinite-library forge_folders.go (a633ac63, `libtool forgefx`). The
// object root's "multiplayer object" block (+0x2c0, records of 296 bytes) starts with its type
// byte; 32 is "fx", a decorative effect emitter (all 336 type-32 objects sit under the Forge FX
// folder, CONFIRMED there; Solitude's lift column bloc f6458046 is one).

const (
	objeOffMultiplayer     = 0x2c0
	objeMultiplayerSize    = 296
	objeMultiplayerOffType = 0x00
)

// MultiplayerObjectFX is the multiplayer object type of a decorative effect emitter ("fx").
const MultiplayerObjectFX = 32

// ReadMultiplayerObjectType reads the multiplayer object type of the decompressed object
// definition `tag` (any obje-based group); ok is false when it has no multiplayer object record.
func ReadMultiplayerObjectType(tag []byte) (int, bool, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return 0, false, err
	}
	root, err := n.root()
	if err != nil {
		return 0, false, err
	}
	recs, nr, err := n.records(root, objeOffMultiplayer, objeMultiplayerSize)
	if err != nil || nr == 0 {
		return 0, false, err
	}
	return int(recs[objeMultiplayerOffType]), true, nil
}
