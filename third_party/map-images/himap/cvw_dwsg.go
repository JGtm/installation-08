// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — cvw_dwsg.go: a level's CVW Light Controls, read from the root block of its
// `dwsg`.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.
//
// SOURCE: infinite-library docs/research/probe-fill.md Round 5 section 4 (the exe's fill of
// cbCVWLightingControls at 0x1408e4c64 reads the block at root +0x17B0, field by field, in
// Z-15 dwsg.xml's "CVW Light Controls" order) and docs/research/indirect-scale.md Round 3 (the
// deferred indirect pass e3685f08 multiplies the probe bounce and the sky term of a pixel whose
// G-buffer CVW bits pass the mask; values read from the raw bytes on Live Fire, Recharge and
// Streets). Offsets are relative to the dwsg root block brouillard.go already locates:
//
//	+0x17B0 Flags (u32, override flags, not read)
//	+0x17B4 CVW Enabled (u32)          +0x17B8 CVW Enabled For First Person Objects (u32)
//	+0x17BC CVW Light Direction (3)     +0x17C8 CVW Light Color (3)
//	+0x17D4 Direct Light Intensity      +0x17D8 Direct Light Intensity First Person
//	+0x17DC/+0x17E0 Direct Near/Far Distance   +0x17E4/+0x17E8 Direct Near/Far Amount
//	+0x17EC Sky Scalar   +0x17F0 Bounce Scalar
//	+0x17F4/+0x17F8 Indirect Near/Far Distance   +0x17FC/+0x1800 Indirect Near/Far Amount
//	+0x1804 Indirect Bounce Shaping   +0x1808 Multiplayer Team Override (u16 flags)
//
// The two enable words and the team override go out as integers, the rest as stored floats; a
// non-finite float goes out as 0 (finiProfondeur), like the atmosphere blocks.
package himap

import "encoding/binary"

// champsCvw: the block's float fields, by export key (atmosphereChamp: key, offset, width).
var champsCvw = []atmosphereChamp{
	{"lightDirection", 0x17BC, 3}, {"lightColor", 0x17C8, 3},
	{"directIntensity", 0x17D4, 1}, {"directIntensityFirstPerson", 0x17D8, 1},
	{"directNear", 0x17DC, 1}, {"directFar", 0x17E0, 1},
	{"directNearAmount", 0x17E4, 1}, {"directFarAmount", 0x17E8, 1},
	{"skyScalar", 0x17EC, 1}, {"bounceScalar", 0x17F0, 1},
	{"indirectNear", 0x17F4, 1}, {"indirectFar", 0x17F8, 1},
	{"indirectNearAmount", 0x17FC, 1}, {"indirectFarAmount", 0x1800, 1},
	{"bounceShaping", 0x1804, 1},
}

const (
	cvwOffEnabled      = 0x17B4
	cvwOffFirstPerson  = 0x17B8
	cvwOffTeamOverride = 0x1808
	// cvwFinBloc: the end of the team override (u16), relative to the root.
	cvwFinBloc = 0x180A
)

// litCvwDwsg reads the CVW Light Controls from the dwsg root block at offset a of raw; ok=false
// when the block is too short to hold them.
func litCvwDwsg(raw []byte, a int) (map[string]any, bool) {
	if a < 0 || a+cvwFinBloc > len(raw) {
		return nil, false
	}
	out := litChamps(raw, a, champsCvw)
	out["enabled"] = u32(raw, a+cvwOffEnabled)
	out["firstPerson"] = u32(raw, a+cvwOffFirstPerson)
	out["teamOverride"] = int(binary.LittleEndian.Uint16(raw[a+cvwOffTeamOverride:]))
	return out, true
}
