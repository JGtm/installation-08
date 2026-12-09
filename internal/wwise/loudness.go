// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

// loudness.go reads Wwise loudness normalization: the per-take gain the game multiplies into a
// voice when the voice's node chain has normalization on. The rule is the exe's voice gain
// (infinite-library docs/research/wwise-runtime-math.md section 2, CONFIRMED at 0x1419d47e0):
//
//	gain = 10^((A+B)/20) * akd[+4] * (normalize ? akd[+0] : 1)
//
// where akd is the `akd ` chunk of the take's RIFF (f32 normalization gain, f32 second gain,
// both linear, CONFIRMED layout at 0x141a1f0f0) and normalize the chain's bNormalizeLoudness
// (NormalizeOf, CONFIRMED at 0x14199aef0/0x141999a60; the only gate: streamed or in-memory media,
// positioning and loop or one-shot do not matter). EventMediaMix carries the flag
// (MediaMix.Normalize) and AKDs.NormalizeDB turns it and a media's chunk into the dB every sound
// family adds to its take's chain level.

import (
	"encoding/binary"
	"math"
)

// Second advanced-settings bit vector (AdvSettingsParams byte 5, wwiser's names; the infinite-
// library's docs/research/ambience-bed-level.md "AdvSettingsParams layout").
const (
	AdvOverrideHDR       = 1 << 0
	AdvOverrideAnalysis  = 1 << 1 // the node's loudness settings override its parent's
	AdvNormalizeLoudness = 1 << 2
	AdvEnableEnvelope    = 1 << 3
)

// NodeAdvSettings reads a node's six AdvSettingsParams bytes (byte 0 kill/virtual bits, 1 virtual
// queue behavior, 2-3 max instances, 4 below-threshold behavior, 5 the HDR/loudness bits above).
func NodeAdvSettings(o HircObject) (adv [6]byte, ok bool) {
	c, ok := nodeCursor(o)
	if !ok {
		return adv, false
	}
	if aux := c.nodeBaseToAux(); aux&(1<<3) != 0 {
		c.skip(16)
	}
	c.u32() // reflections aux bus
	s := c.take(6)
	if c.err != nil {
		return adv, false
	}
	copy(adv[:], s)
	return adv, true
}

// Normalize is a node chain's effective loudness normalization.
type Normalize struct {
	// On is the effective bNormalizeLoudness; Decider the node whose byte decides it.
	On      bool
	Decider uint32
}

// NormalizeOf decides whether a node's voices are loudness normalized: the nearest node of its
// chain, the node itself first, that sets AdvOverrideAnalysis decides with its
// AdvNormalizeLoudness bit; when none does, the root of the chain (the last node reached)
// decides. INFERRED rule (Wwise's override-parent pattern, the one GameAuxOf follows for the aux
// sends): the exe reads the voice context's flag (ctx+0x106 & 0x20), and the store that fills it
// was not found. The banks agree with it: on the 2026-12-07 sample (Bandit, S7, M41, Frag,
// footsteps, reloads, ambience beds) a take carries an `akd ` chunk exactly when this rule turns
// its chain on. ok is false when the node itself does not read.
func (bk *Bank) NormalizeOf(node uint32) (Normalize, bool) {
	read := false
	var last uint32
	var lastBits byte
	seen := map[uint32]bool{}
	for cur := node; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.object(cur)
		if !ok {
			break
		}
		parent, _, ok := nodeProps(o)
		if !ok {
			break
		}
		adv, ok := NodeAdvSettings(o)
		if !ok {
			break
		}
		read = true
		if adv[5]&AdvOverrideAnalysis != 0 {
			return Normalize{On: adv[5]&AdvNormalizeLoudness != 0, Decider: cur}, true
		}
		last, lastBits = cur, adv[5]
		cur = parent
	}
	if !read {
		return Normalize{}, false
	}
	return Normalize{On: lastBits&AdvNormalizeLoudness != 0, Decider: last}, true
}

// AKD reads a media's `akd ` chunk: the linear loudness normalization gain (+0) and the second
// gain the voice always takes (+4). Only the RIFF header is read, so a bank's prefetch stub of a
// streamed media serves. ok is false when the RIFF carries no such chunk (or it is cut short).
func AKD(b []byte) (normalize, always float32, ok bool) {
	if len(b) < 12 || string(b[:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return 0, 0, false
	}
	for off := 12; off+8 <= len(b); {
		size := int(binary.LittleEndian.Uint32(b[off+4:]))
		body := off + 8
		if string(b[off:off+4]) == "akd " {
			if size < 8 || body+8 > len(b) {
				return 0, 0, false
			}
			return math.Float32frombits(binary.LittleEndian.Uint32(b[body:])),
				math.Float32frombits(binary.LittleEndian.Uint32(b[body+4:])), true
		}
		off = body + size + size%2
	}
	return 0, 0, false
}

// LoudnessDB is the dB a take's `akd ` gains give its voice: 20 log10(always), plus
// 20 log10(normalize) when normalization is on; a gain that is not positive adds nothing. Rounded
// to 1e-4 dB.
func LoudnessDB(normalize, always float32, on bool) float64 {
	db := 0.0
	if always > 0 {
		db += 20 * math.Log10(float64(always))
	}
	if on && normalize > 0 {
		db += 20 * math.Log10(float64(normalize))
	}
	return math.Round(db*1e4) / 1e4
}

// AKDs holds the `akd ` gains (AKD: normalization, always) of the media a build has read, by
// media id; a media without a chunk is absent.
type AKDs map[uint32][2]float32

// Note records raw's `akd ` gains under the media id; nothing when raw carries no chunk.
func (a *AKDs) Note(id uint32, raw []byte) {
	g0, g4, ok := AKD(raw)
	if !ok {
		return
	}
	if *a == nil {
		*a = AKDs{}
	}
	(*a)[id] = [2]float32{g0, g4}
}

// NormalizeDB is the dB the game's loudness normalization gives a media played through m's node
// chain: LoudnessDB of its noted `akd ` gains under the chain's effective flag (m.Normalize). 0
// when the media carries no chunk (or was never noted).
func (a AKDs) NormalizeDB(m MediaMix, id uint32) float64 {
	g, ok := a[id]
	if !ok {
		return 0
	}
	return LoudnessDB(g[0], g[1], m.Normalize)
}

// LevelDB is a take's chain level with its loudness normalization folded in: m.GainDB plus
// normalizeDB, rounded to 1e-4 dB. The bus part (Path.TotalDB() - m.GainDB) stays as it is.
func (m MediaMix) LevelDB(normalizeDB float64) float64 {
	return math.Round((m.GainDB+normalizeDB)*1e4) / 1e4
}
