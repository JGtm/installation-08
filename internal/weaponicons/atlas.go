// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// atlas.go — the one exported extraction: the full-color images of one bitm atlas tag,
// for the builds outside this package that decode a game bitmap the same way the icon
// builds do (the rank badges). The pixels are decoded through the shared bitmap decoder,
// with the format the bitmap's own header declares.

package weaponicons

import (
	"fmt"
	"image"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/bitmapdecode"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// AtlasImages decodes images 0..n-1 of the bitm tag id from the game install at gameRoot
// (empty auto-detects it the way the other builds always do), full color, as the game
// ships them (the icon builds' white-mass simplification is not applied). One index of the
// install serves them all: the rank badges once made it again for each of their 31 images.
func AtlasImages(gameRoot string, id uint32, n int) ([]*image.NRGBA, error) {
	root := moduleRoot(gameRoot)
	if root == "" {
		return nil, fmt.Errorf("game install not found: pass --game or set %s", himap.DeployRootEnv)
	}
	ix := buildIndexAt(root, "")
	if _, ok := pickRef(ix.byID[id]); !ok {
		return nil, fmt.Errorf("tag %08x not found in the install", id)
	}
	images := make([]*image.NRGBA, n)
	for idx := range images {
		im, px, fm, ok := atlasImageInfo(ix, id, idx)
		if !ok {
			return nil, fmt.Errorf("atlas image %d of tag %08x not readable", idx, id)
		}
		var err error
		if images[idx], err = fm.Decode(px, im.W, im.H, bitmapdecode.Tight); err != nil {
			return nil, fmt.Errorf("atlas image %d of tag %08x: %w", idx, id, err)
		}
	}
	return images, nil
}
