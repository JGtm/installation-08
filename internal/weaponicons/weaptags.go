// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// weaptags.go — THE UNIVERSAL KEY OF THE ICON: the `weap` tag, not a name, not a product
// key.
//
// THE TRUE KEY WAS ALREADY DOCUMENTED: the HIGH 32 BITS of a filmshell identifier are the
// `weap`'s global tag id. Verified on real data:
//
//	Mutilator        0xd7915565_42c9679f -> tag d7915565 -> index 37
//	Sandwich         0x880fe0bc_42c9679f -> tag 880fe0bc -> index 35
//	Mythic Sandwich  0xb7262ca1_c8fb11d0 -> tag b7262ca1 -> index 35
//	MA5K Avenger     0xf5c335df_e7232c0b -> tag f5c335df -> index 36
//
// It depends on no name, no registry, no product table: it covers the registered weapons,
// their variants, AND those that are not in the registry. Only the sentinels (weapon_id
// 0/1/2 = generic grenade / melee / vehicle) stay out of its reach — they are product
// concepts, not game tags.
//
// WHY ALL GROUPS. The `UI display info` block is not specific to `weap`: it is a shared
// structure of the tag system. So every group is scanned, the self-validation against the
// atlas serving as the filter — a block is kept only if its `sprite` field carries a known
// atlas. That scan is what surfaced the index 29 (claimed outside `weap`).

package weaponicons

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"sort"
	"sync"

	"github.com/llampwall/infinite-theater-3d/third_party/files-reader/mapvar"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
)

// maxAtlasIndex bounds the kept indices: beyond it, the value read is not an atlas index
// but a field of a block that passed the filter by chance.
const maxAtlasIndex = 128

// THE KILL FEED ATLAS IS KEYED BY NAME, NOT BY THAT INDEX (2026-12-01). The block's `sprite index`
// counts in its `sprite` / `alt sprite` bitmaps, the contour (bc17adf1) and silhouette (e39747c8)
// sheets; the kill feed atlas (0302cad3) has its own numbering. Its key is the block's `name`
// StringID: the kill feed naming table (bitd 8646f61a) names each sprite `killfeed_<name>`. Checked
// on the MA40 AR (name `assault_rifle`, contour index 0, kill feed index 2) and the Scrap Cannon
// (`gatling_mortar`, contour 19, kill feed 14). Before this the kill feed entries of index.json took
// the contour index's tags (kill feed 14 listed three Energy Swords).

// weapTagsByIndex returns, per contour/silhouette index, the tags that claim it, and per kill feed
// index the tags whose UI display `name` is that sprite's cracked name (kfNames) — both sorted,
// deduplicated. A kill feed sprite whose name is not cracked gets no tags. Every tag of the install
// that is not a bitmap is unpacked for it, on all cores.
func weapTagsByIndex(ctx context.Context, ix *tagIndex, kfNames map[int]string) (bySheet, byKillfeed map[int][]string, err error) {
	offSprite, offIndex, offName := uiBlockOffsets()
	kfByHash := make(map[uint32]int, len(kfNames))
	for idx, name := range kfNames {
		kfByHash[uint32(mapvar.LabelHash(name))] = idx
	}
	seen := map[uint32]bool{}
	var refs []tagRef
	for _, group := range slices.Sorted(maps.Keys(ix.byGroup)) {
		if group == "bitm" {
			continue // bitmaps carry no interface block
		}
		for _, r := range ix.byGroup[group] {
			if !seen[r.ID] {
				seen[r.ID] = true
				refs = append(refs, r)
			}
		}
	}
	var mu sync.Mutex
	byIndex := map[int]map[string]bool{}
	byKF := map[int]map[string]bool{}
	// A block of tags an item: most are a few hundred bytes. extract only reads the index, whose
	// archives buildIndex left open.
	const block = 256
	blocks := (len(refs) + block - 1) / block
	err = parallel.Run(ctx, parallel.Sequence(blocks), parallel.WorkersFor(ctx), meshjobs.Counted(ctx, "Game files", blocks), func(ctx context.Context, i int) error {
		for _, r := range refs[i*block : min((i+1)*block, len(refs))] {
			data, err := ix.extract(r)
			if err != nil {
				continue
			}
			wt, err := openWeapTag(data)
			if err != nil {
				continue
			}
			abs, _, _, found := findUIBlock(wt, data, offSprite)
			if !found {
				continue
			}
			tag := fmt.Sprintf("%08x", r.ID)
			kf, named := kfByHash[readU32LE(data, abs+offName)]
			idx := int(readU32LE(data, abs+offIndex))
			mu.Lock()
			if named {
				addTag(byKF, kf, tag)
			}
			if idx >= 0 && idx < maxAtlasIndex {
				addTag(byIndex, idx, tag)
			}
			mu.Unlock()
		}
		return ctx.Err()
	})
	if err != nil {
		return nil, nil, err
	}
	return sortedTags(byIndex), sortedTags(byKF), nil
}

func addTag(m map[int]map[string]bool, idx int, tag string) {
	if m[idx] == nil {
		m[idx] = map[string]bool{}
	}
	m[idx][tag] = true
}

func sortedTags(m map[int]map[string]bool) map[int][]string {
	out := make(map[int][]string, len(m))
	for idx, set := range m {
		tags := make([]string, 0, len(set))
		for t := range set {
			tags = append(tags, t)
		}
		sort.Strings(tags)
		out[idx] = tags
	}
	return out
}
