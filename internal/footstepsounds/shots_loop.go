// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package footstepsounds

import (
	"github.com/llampwall/infinite-theater-3d/internal/announcer"
	"github.com/llampwall/infinite-theater-3d/internal/soundtags"
	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

// shots_loop.go reads an automatic weapon's looping fire sound (`lsnd`) by its own Wwise node
// tree instead of flattening it to one list of takes (the way eventTakes reads every other sound
// tag's event). Measured on the MA40 AR's three fire-mode lsnd variations (5a2b4a0e, 625034f9,
// 3fd85fcd, 2026-12-07, gamefiles tree dump via wwise.Bank.Children/NodeMedia): the Start event's
// one play target is a layer container (HircLayer) of three branches, one per shot layer (near,
// mid, far, the same shape the semi-automatic weapons' snd! shots have); each branch is itself a
// random-sequence container of exactly two children, one a large pool (27-29 members on the MA40)
// of short "first round" grain takes, the other a small pool (4-5 members) of long "tail" takes.
// Every grain media decodes under 150 ms, every tail media over 400 ms, on the MA40 and the
// Needler (CONFIRMED by decoding every member, the same decode build.go's extract already does
// to write the take); one of the MA5K Avenger's three branches has a grain take close in
// duration to its own tail pool. The split used is always the node tree's own (which child a
// media belongs to), never a sort by duration: duration only confirms it where it does, and a
// branch it does not confirm (the Avenger's) still uses the node's own split rather than being
// discarded. The MA5K Avenger and Needler share the MA40's three-branch, two-child shape (not yet
// checked on VK78 Commando or the Sentinel Beam at the time of writing; loopFireTakes falls back
// to the flat reading, soundTakes' eventTakes, for any shape it does not recognize, so an
// unrecognized automatic weapon still gets a sound rather than none).

// grainTailMinRatio is how much larger a branch's grain pool must be than its tail pool for the
// two to be told apart by member count alone (the MA40's smallest ratio measured was 27:4).
const grainTailMinRatio = 2.0

// loopFireTakes reads a looping fire sound tag's third-person Start event: the per-shot grain
// layers (played by the existing withGameShots path, one event per shot, same as any other
// weapon's shot) and, when its node tree splits cleanly, the once-per-burst tail layers (played
// by fireBurstSound.ts's burst-end marker, gameShotSound.ts's withGameShotTails). Falls back to
// the flat eventTakes reading (grain only, no tail) for a tag whose event does not have the
// three-branch, two-child shape, so a weapon this does not (yet) resolve still gets a sound.
func (b *builder) loopFireTakes(id uint32) (grain, tail Footstep, err error) {
	tag, err := b.tag(id)
	if err != nil {
		return Footstep{}, Footstep{}, nil //nolint:nilerr // caller already handled a missing tag
	}
	event, bankTag, ok := b.events(id, false)(tag)
	if !ok {
		return Footstep{}, Footstep{}, nil
	}
	bk, err := b.media.Bank(bankTag)
	if err != nil {
		return Footstep{}, Footstep{}, err
	}
	shape, ok := ReadLoopFireShape(tag, bk, event)
	if !ok {
		f, err := b.soundTakes(id)
		return f, Footstep{}, err
	}
	mix := b.media.EventMediaMix(bk, event)
	if shape.Held != nil {
		held := b.buildLayeredFootstep(bk, shape.Held, mix)
		if len(held.Layers) == 0 {
			f, err := b.soundTakes(id)
			return f, Footstep{}, err
		}
		held.Loop = true
		var heldTail Footstep
		if len(shape.HeldTail) > 0 {
			tailMix := mix
			if stopEvent, _, sok := soundtags.LoopStopEvent(tag); sok {
				tailMix = b.media.EventMediaMix(bk, stopEvent)
			}
			heldTail = b.buildLayeredFootstep(bk, shape.HeldTail, tailMix)
		}
		return held, heldTail, nil
	}
	grain, tail = b.buildGrainTailFootsteps(bk, shape, mix)
	if len(grain.Layers) == 0 {
		// Not the recognized shape: the flat reading, same as every other sound tag's event
		// (grain only, no tail -- better than silence, per the family's "cannot ship silent"
		// direction).
		f, err := b.soundTakes(id)
		return f, Footstep{}, err
	}
	return grain, tail, nil
}

// buildLayeredFootstep extracts each of layers' media into its own Footstep.Layers entry (used
// for both a held loop's own branches and its Stop event's tail branches).
func (b *builder) buildLayeredFootstep(bk *wwise.Bank, layers [][]uint32, mix map[uint32]wwise.MediaMix) Footstep {
	var f Footstep
	for _, media := range layers {
		layer := b.appendMediaLayer(&f, bk, media, mix)
		if len(layer) > 0 {
			f.Layers = append(f.Layers, layer)
		}
	}
	return f
}

// buildGrainTailFootsteps extracts a LoopFireShape's Grain/GrainTail media into their own
// Footsteps, same as splitLoopFire's own loop did before this was factored out into
// ReadLoopFireShape (the shape reading) and this (the extraction).
func (b *builder) buildGrainTailFootsteps(bk *wwise.Bank, shape LoopFireShape, mix map[uint32]wwise.MediaMix) (grain, tail Footstep) {
	for i, g := range shape.Grain {
		layer := b.appendMediaLayer(&grain, bk, g, mix)
		if len(layer) == 0 {
			continue
		}
		grain.Layers = append(grain.Layers, layer)
		t := shape.GrainTail[i]
		if len(t) == 0 {
			continue
		}
		// allShorter is evidence, not a gate: the node tree already told the two pools apart (the
		// smaller-member one is the tail), confirmed on the MA40 and the Needler where every
		// grain take decoded shorter than every tail take. A branch that does not confirm it
		// (close durations, measured on part of the MA5K Avenger) still uses the node's own split
		// -- which pool a media sits in is the game data; a near-duration outlier is not a reason
		// to discard it.
		tailLayer := b.appendMediaLayer(&tail, bk, t, mix)
		if len(tailLayer) > 0 {
			tail.Layers = append(tail.Layers, tailLayer)
		}
	}
	return grain, tail
}

// LoopFireShape is the node-tree shape read from a looping fire sound tag's Start event
// (soundtags.LoopEvent) by ReadLoopFireShape, exported so internal/vehiclesounds -- which does
// its own take extraction and mixing (extractGunShot, extractDestructionLoop), rather than
// sharing this package's builder and its own Result/Manifest shape -- can read the same shape
// without duplicating the decode logic.
//
// Held is set (one []uint32 of media per branch) for a TRUE HELD BEAM: every branch's own Wwise
// Loop Count (wwise.Bank.LoopCount) is 0, and HeldTail is the Stop event's own one-shot cue
// (soundtags.LoopStopEvent), one []uint32 per its own branch. Grain/GrainTail is the automatic
// rifles' per-shot grain/tail split (splitLoopFire's shape, GrainTail parallel to Grain, an empty
// entry where that branch has no size-separable tail): set only when Held is not. ok is false
// when nothing usable resolves at all (no play target, or every branch empty).
type LoopFireShape struct {
	Held      [][]uint32
	HeldTail  [][]uint32
	Grain     [][]uint32
	GrainTail [][]uint32
}

// ReadLoopFireShape classifies a looping fire sound tag's Start event by its own Wwise node tree
// (this file's own doc comment): first as a true held loop (heldLoopShape), else the automatic
// rifles' grain/tail split (grainTailShape). tag is needed only for the held case's Stop event.
func ReadLoopFireShape(tag *announcer.Tag, bk *wwise.Bank, event uint32) (LoopFireShape, bool) {
	branches := loopBranches(bk, bk.PlayTargets(event))
	if len(branches) == 0 {
		return LoopFireShape{}, false
	}
	if shape, ok := heldLoopShape(tag, bk, branches); ok {
		return shape, true
	}
	return grainTailShape(bk, branches)
}

// heldLoopShape reads branches (the Start event's own, already gathered by ReadLoopFireShape) as
// a TRUE HELD BEAM: every one a RandomSeq/Sequence container whose own Wwise Loop Count is 0 --
// infinite, re-triggered forever until a Stop action ends the voice -- unlike the automatic
// rifles' per-shot grain pools, which read Loop Count 1 (a single play, grainTailShape's shape).
// CONFIRMED on the Sentinel Beam's fire lsnd (3c7399ee, 2026-12-07, `libtool sound 3c7399ee -tree`
// cross-checked against `wwise.Bank.LoopCount`): every one of its Start event's four branches
// loops forever. ok is false unless every branch resolves and every one loops forever; a shape
// that mixes true loops and single-play branches is left to grainTailShape instead of guessed
// here.
func heldLoopShape(tag *announcer.Tag, bk *wwise.Bank, branches []uint32) (LoopFireShape, bool) {
	for _, br := range branches {
		n, ok := bk.LoopCount(br)
		if !ok || n != 0 {
			return LoopFireShape{}, false
		}
	}
	var shape LoopFireShape
	for _, br := range branches {
		if m := bk.NodeMedia(br); len(m) > 0 {
			shape.Held = append(shape.Held, m)
		}
	}
	if len(shape.Held) == 0 {
		return LoopFireShape{}, false
	}
	// held's own branches, so the Stop event's own branches can be filtered against them below:
	// LoopStopEvent shares LoopEvent's bank tag (soundtags.go), so bk already holds both events.
	heldBranches := make(map[uint32]bool, len(branches))
	for _, br := range branches {
		heldBranches[br] = true
	}
	if stopEvent, _, sok := soundtags.LoopStopEvent(tag); sok {
		for _, br := range loopBranches(bk, bk.PlayTargets(stopEvent)) {
			// Exclude a branch already read as a Start-event branch: the Stop event's own
			// Stop_E_O action (which ends the held branch, playing nothing itself) is
			// misclassified as a sound action by PlayTargets' isSoundAction heuristic --
			// CONFIRMED on the Sentinel Beam, 2026-12-07: its Stop_E_O action's own type word is
			// the same 0x01 isSoundAction treats as a Play variant (the one it is proven correct
			// for, the slide_outof movement sound's per-take containers), so without this filter
			// the held branch it points back at would fold into its own tail.
			if heldBranches[br] {
				continue
			}
			if m := bk.NodeMedia(br); len(m) > 0 {
				shape.HeldTail = append(shape.HeldTail, m)
			}
		}
	}
	return shape, true
}

// loopBranches flattens an event's play targets' children (the same gather grainTailShape's own
// allBranches loop does), deduped.
func loopBranches(bk *wwise.Bank, targets []uint32) []uint32 {
	var all []uint32
	for _, target := range targets {
		all = append(all, bk.Children(target)...)
	}
	return dedupeBranches(bk, all)
}

// grainTailShape reads branches (the Start event's own, already gathered by ReadLoopFireShape)
// by their own node tree: a grain layer per branch, and -- on a branch whose two children differ
// enough in size to tell apart -- a tail layer too. ok is false only when nothing usable came out
// at all (every branch empty); a weapon with no branch that splits cleanly into grain+tail still
// returns ok=true with a grain-only shape (the VK78 Commando: three branches, none with a
// size-separable second pool), since playing its grain per shot is strictly better than this
// family's fallback-to-flat reading or no sound at all.
func grainTailShape(bk *wwise.Bank, branches []uint32) (LoopFireShape, bool) {
	var shape LoopFireShape
	for _, branch := range branches {
		pools := bk.Children(branch)
		if len(pools) != 2 {
			// No split on this branch: its whole media is a grain-only layer.
			shape.Grain = append(shape.Grain, bk.NodeMedia(branch))
			shape.GrainTail = append(shape.GrainTail, nil)
			continue
		}
		mediaA, mediaB := bk.NodeMedia(pools[0]), bk.NodeMedia(pools[1])
		grainMedia, tailMedia := mediaA, mediaB
		if len(mediaB) > len(mediaA) {
			grainMedia, tailMedia = mediaB, mediaA
		}
		ratio := float64(len(grainMedia)) / float64(max1(len(tailMedia)))
		if len(grainMedia) == 0 || len(tailMedia) == 0 || ratio < grainTailMinRatio {
			// Can't tell the two pools apart by size: lump both into one grain-only layer rather
			// than guess which is the tail.
			shape.Grain = append(shape.Grain, append(append([]uint32{}, mediaA...), mediaB...))
			shape.GrainTail = append(shape.GrainTail, nil)
			continue
		}
		shape.Grain = append(shape.Grain, grainMedia)
		shape.GrainTail = append(shape.GrainTail, tailMedia)
	}
	if len(shape.Grain) == 0 {
		return LoopFireShape{}, false
	}
	return shape, true
}

// appendMediaLayer extracts medias into f.Takes (once each) and returns their indexes, in order.
// A media this install lacks is recorded (SkippedMediaMissing) and skipped, same as eventTakes.
func (b *builder) appendMediaLayer(f *Footstep, bk *wwise.Bank, medias []uint32, mix map[uint32]wwise.MediaMix) []int {
	var layer []int
	for _, media := range medias {
		t, ok, err := b.extract(bk, media)
		if err != nil {
			continue
		}
		if !ok {
			continue
		}
		layer = append(layer, len(f.Takes))
		f.Takes = append(f.Takes, b.mixed(bk, t, mix[media]))
	}
	return layer
}

// dedupeBranches drops a branch whose flattened media set is empty, or is already fully covered
// by (equal to, or a subset of) an earlier kept branch's set. The VK78 Commando's Start event
// reaches its three near/mid/far branches twice, through two different top play targets
// (0bc7a1bb and 3d4bd5b0, CONFIRMED by the Library's own `libtool sound 5749d94b` cross-checked
// against a direct wwise.Bank.Children/NodeMedia walk, 2026-12-07): one target's three branches
// each hold 6 media, the other's three hold the same 3 of those 6 again (a half-size overlap, not
// an exact duplicate), so the dedupe is by subset, not plain equality.
func dedupeBranches(bk *wwise.Bank, branches []uint32) []uint32 {
	var out []uint32
	var keptSets []map[uint32]bool
	for _, b := range branches {
		media := bk.NodeMedia(b)
		if len(media) == 0 {
			continue
		}
		set := make(map[uint32]bool, len(media))
		for _, m := range media {
			set[m] = true
		}
		covered := false
		replaced := -1
		for i, k := range keptSets {
			if isSubset(set, k) {
				covered = true
				break
			}
			if isSubset(k, set) {
				// This branch's set is a strict superset of an already-kept one (the half-size
				// branch was kept first, before the fuller one was seen): the fuller branch
				// replaces it, never both.
				replaced = i
				break
			}
		}
		if covered {
			continue
		}
		if replaced >= 0 {
			keptSets[replaced] = set
			out[replaced] = b
			continue
		}
		keptSets = append(keptSets, set)
		out = append(out, b)
	}
	return out
}

// isSubset reports whether every member of a is in b.
func isSubset(a, b map[uint32]bool) bool {
	for m := range a {
		if !b[m] {
			return false
		}
	}
	return true
}

// loopPerShotMedia is, for one layer group of a looping fire sound's FIRST-PERSON Start event
// (root: the group's node, wwise.Bank.EventLayerNodes), the media it plays per shot, or nil when
// nothing under it is excluded. Two kinds of node under the root are not part of the per-shot pool:
//   - a node another Play action of the same event targets directly (directs): it is its own
//     group already. The Needler's player Start (7474d8d8) plays sequence 14820946, whose second
//     step is switch 32ee0436 (the 3.8 s takes), and action 204a4929 plays 32ee0436 itself
//     (`libtool sound f759d503 -tree`); flattening 14820946 drew a 3.8 s take as a per-shot grain.
//   - a single-play container (Loop Count 1) beside a loop-forever one in the same parent: the
//     loop is the per-shot stream (re-triggered while the trigger is held), and the single-play
//     sibling is what the parent sequence plays after the Stop event breaks the loop (the
//     Needler's 247cb1be, 0.5 to 0.7 s, after the 0.13 s grain loop 0c11cf1a in 083002f2), not a
//     shot.
func loopPerShotMedia(bk *wwise.Bank, root uint32, directs map[uint32]bool) map[uint32]bool {
	keep := map[uint32]bool{}
	excluded := false
	var walk func(n uint32, depth int)
	walk = func(n uint32, depth int) {
		if depth > 16 {
			return
		}
		kids := bk.Children(n)
		if len(kids) == 0 {
			for _, m := range bk.NodeMedia(n) {
				keep[m] = true
			}
			return
		}
		looping := false
		for _, k := range kids {
			if c, ok := bk.LoopCount(k); ok && c == 0 {
				looping = true
			}
		}
		for _, k := range kids {
			if k != root && directs[k] {
				excluded = true
				continue
			}
			if c, ok := bk.LoopCount(k); looping && ok && c == 1 {
				excluded = true
				continue
			}
			walk(k, depth+1)
		}
	}
	walk(root, 0)
	if !excluded {
		return nil
	}
	return keep
}

func max1(n int) int {
	if n < 1 {
		return 1
	}
	return n
}
