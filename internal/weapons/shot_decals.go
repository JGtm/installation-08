// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// shot_decals.go — the decal systems (`decs`) a shot effect's events create: the scorch a Frag
// leaves on the surface it detonates on (its surface detonation 61b3e97b, event 2: decs 49b21946,
// albedo bitm d0f6b117, radius 0.6 to 0.8, fade time 25 s).
//
// LAYOUT (cited from infinite-library decal_system.go, the community Z-15 decs.xml, measured there
// on all 432 live `decs` tags, 529 decals, 0 unknowns):
//
//	root (0x58 bytes)    +0x10 flags u32 (bit 0 random rotation, bit 1 force planar),
//	                     +0x14 material shader fade time f32, +0x34 decals (0x108-byte records)
//	decal (0x108 bytes)  +0x00 albedo bitmap reference, +0x78 material shader `shdv`,
//	                     +0xa8 the material's postprocess definitions (0xA0-byte records, their
//	                     material constants at +0x58, as a generator's: shield_hit.go),
//	                     +0xd0 alpha blend mode u8,
//	                     +0xdc radius bounds 2 x f32, +0xf0 clamp angle f32 (degrees),
//	                     +0xf4 cull angle f32 (degrees), +0xf8 depth bias f32,
//	                     +0xfc runtime bitmap aspect f32
//
// THE TINT (decal shader 9986ae8d, 49 of the 529 decals, among them both of the Plasma's ground
// decals d29b120e and 4a41cefe): its pixel program (shbc fd17a684) writes the G-buffer albedo as
// albedo_tint x the sampled albedo, at alpha albedo.a x alpha_multiplier x the lifetime fade;
// `$Globals` alpha_multiplier +32, albedo_tint +36 (DXIL reflection, `libtool shader 9986ae8d
// -stage pixel -head`). Both Plasma decals hold albedo_tint (0.00699541, 0.00699541, 0.02121901)
// and alpha_multiplier 1: a near-black blue stain, not the picture's own blue. The other decal
// shaders are not read (the Frag's 49180225 has no tint: decal_opacity and its color map).
package weapons

import (
	"context"
	"encoding/binary"
	"fmt"
	"log/slog"
	"math"

	"github.com/llampwall/infinite-theater-3d/internal/ekurport"
)

// Layout of a decal system (see the header).
const (
	decsRootSize       = 0x58
	decsOffFlags       = 0x10
	decsOffFadeTime    = 0x14
	decsOffDecals      = 0x34
	decsDecalSize      = 0x108
	decsDecalOffAlbedo = 0x00
	decsDecalOffShader = 0x78
	decsDecalOffPost   = 0xa8
	decsDecalOffBlend  = 0xd0
	decsDecalOffRadius = 0xdc
	decsDecalOffClamp  = 0xf0
	decsDecalOffCull   = 0xf4
	decsDecalOffBias   = 0xf8
	decsDecalOffAspect = 0xfc

	decsFlagRandomRotation = 1 << 0
	groupBitmap            = "bitm"
	groupShader            = "shdv"

	// The tinted decal shader and its $Globals byte offsets (header).
	decalShaderTinted     = 0x9986ae8d
	tintedOffAlphaMult    = 32
	tintedOffAlbedoTint   = 36
	tintedConstantsLength = tintedOffAlbedoTint + 12
)

// ShotDecal is one decal system part of a shot effect: when its event plays (Start, as ShotFlare's)
// and the decal system.
type ShotDecal struct {
	Start float32 `json:"start"`
	// FadeTime: the decal system's material shader fade time, seconds.
	FadeTime float32 `json:"fadeTime"`
	// RandomRotation: root flag bit 0, each stamp turned at random about the surface normal.
	RandomRotation bool         `json:"randomRotation,omitempty"`
	Decals         []DecalEntry `json:"decals"`
}

// DecalEntry is one decal of a decal system: its albedo picture, alpha blend mode, radius bounds
// (as the tag holds them; the view decides their unit) and projection limits.
type DecalEntry struct {
	Albedo     IdleTexture `json:"albedo"`
	Blend      int         `json:"blend"`
	Radius     [2]float32  `json:"radius"`
	ClampAngle float32     `json:"clampAngle"`
	CullAngle  float32     `json:"cullAngle"`
	DepthBias  float32     `json:"depthBias"`
	Aspect     float32     `json:"aspect"`
	// Tint: the material's albedo_tint (linear rgb) multiplying the picture's color, and
	// AlphaMultiplier its alpha_multiplier; both absent for a shader without them (header).
	Tint            []float32 `json:"tint,omitempty"`
	AlphaMultiplier *float32  `json:"alphaMultiplier,omitempty"`
}

// decalSystem is what a `decs` tag says (the fields the view draws by).
type decalSystem struct {
	flags    uint32
	fadeTime float32
	decals   []decalRecord
}

type decalRecord struct {
	albedo                    uint32
	blend                     int
	radius                    [2]float32
	clamp, cull, bias, aspect float32
	shader                    uint32
	tint                      []float32 // albedo_tint, for the tinted shader only
	alphaMult                 *float32
}

// readDecalTint reads the tinted shader's alpha_multiplier and albedo_tint from decal `d`'s first
// postprocess definition (header); a decal of another shader, or with no constants, keeps none.
func readDecalTint(d ekurport.Struct, rec *decalRecord) error {
	if rec.shader != decalShaderTinted {
		return nil
	}
	posts, err := d.Block(decsDecalOffPost, postStride)
	if err != nil {
		return err
	}
	if posts.Len() < 1 {
		return nil
	}
	consts, err := posts.At(0).Block(postOffConstants, postConstantStride)
	if err != nil {
		return err
	}
	if consts.Len()*postConstantStride < tintedConstantsLength {
		return fmt.Errorf("%w: decal shader %08x with %d material constants", errLayout, rec.shader, consts.Len())
	}
	c, err := consts.At(0).Bytes(0, tintedConstantsLength)
	if err != nil {
		return err
	}
	f := func(off int) float32 { return math.Float32frombits(binary.LittleEndian.Uint32(c[off:])) }
	a := f(tintedOffAlphaMult)
	rec.alphaMult = &a
	rec.tint = []float32{f(tintedOffAlbedoTint), f(tintedOffAlbedoTint + 4), f(tintedOffAlbedoTint + 8)}
	return nil
}

// readDecalSystem reads the `decs` tag raw (see the header).
func readDecalSystem(raw []byte) (decalSystem, error) {
	root, err := rootOfSize(raw, decsRootSize)
	if err != nil {
		return decalSystem{}, err
	}
	var out decalSystem
	if out.flags, err = root.U32(decsOffFlags); err != nil {
		return decalSystem{}, err
	}
	if out.fadeTime, err = root.F32(decsOffFadeTime); err != nil {
		return decalSystem{}, err
	}
	block, err := root.Block(decsOffDecals, decsDecalSize)
	if err != nil {
		return decalSystem{}, err
	}
	for k := 0; k < block.Len(); k++ {
		d := block.At(k)
		var rec decalRecord
		if rec.albedo, err = refOf(d, decsDecalOffAlbedo, groupBitmap); err != nil {
			return decalSystem{}, err
		}
		if rec.shader, err = refOf(d, decsDecalOffShader, groupShader); err != nil {
			return decalSystem{}, err
		}
		if err := readDecalTint(d, &rec); err != nil {
			return decalSystem{}, err
		}
		blend, err := d.U8(decsDecalOffBlend)
		if err != nil {
			return decalSystem{}, err
		}
		rec.blend = int(blend)
		for _, f := range []struct {
			dst *float32
			off int
		}{
			{&rec.radius[0], decsDecalOffRadius}, {&rec.radius[1], decsDecalOffRadius + 4}, {&rec.clamp, decsDecalOffClamp},
			{&rec.cull, decsDecalOffCull}, {&rec.bias, decsDecalOffBias}, {&rec.aspect, decsDecalOffAspect},
		} {
			if *f.dst, err = d.F32(f.off); err != nil {
				return decalSystem{}, err
			}
		}
		out.decals = append(out.decals, rec)
	}
	return out, nil
}

// decals reads effect `id`'s decal system parts, their albedo pictures written (none when its
// events are unreadable; a decal system or picture that does not read is left out, logged).
func (r shotReader) decals(ctx context.Context, id uint32) []ShotDecal {
	events, _, parallel, err := r.w.a.EffectEventsOf(id)
	if err != nil {
		slog.DebugContext(ctx, "shot effect events unreadable", "effect", fmt.Sprintf("%08x", id), "err", err)
		return nil
	}
	var out []ShotDecal
	var at float32
	for _, ev := range events {
		start := ev.Delay[0]
		if !parallel {
			start += at
		}
		for _, part := range ev.Decals {
			if d, ok := r.decal(ctx, part.Type); ok {
				d.Start = start
				out = append(out, d)
			}
		}
		if parallel {
			at = max(at, start+ev.Duration[0])
		} else {
			at = start + ev.Duration[0]
		}
	}
	return out
}

// decal reads decal system `id` with its albedo pictures; ok is false when it reads no decal.
func (r shotReader) decal(ctx context.Context, id uint32) (ShotDecal, bool) {
	key := fmt.Sprintf("%08x", id)
	raw, err := r.ix.Extract(id)
	if err != nil {
		slog.WarnContext(ctx, "decal system unreadable", "decs", key, "err", err)
		return ShotDecal{}, false
	}
	ds, err := readDecalSystem(raw)
	if err != nil {
		slog.WarnContext(ctx, "decal system layout", "decs", key, "err", err)
		return ShotDecal{}, false
	}
	out := ShotDecal{FadeTime: ds.fadeTime, RandomRotation: ds.flags&decsFlagRandomRotation != 0}
	for _, d := range ds.decals {
		if d.albedo == 0 {
			continue
		}
		file, layers, mono, err := r.w.texture(d.albedo)
		if err != nil {
			slog.WarnContext(ctx, "decal albedo unreadable", "decs", key, "bitmap", fmt.Sprintf("%08x", d.albedo), "err", err)
			continue
		}
		srgb, signed, err := r.w.a.EspaceBitmap(d.albedo)
		if err != nil {
			slog.WarnContext(ctx, "decal albedo space unreadable", "decs", key, "bitmap", fmt.Sprintf("%08x", d.albedo), "err", err)
			continue
		}
		out.Decals = append(out.Decals, DecalEntry{
			Albedo: IdleTexture{Name: "albedo", File: file, Layers: layers, SRGB: srgb, Signed: signed, Mono: mono},
			Blend:  d.blend, Radius: d.radius, ClampAngle: d.clamp, CullAngle: d.cull, DepthBias: d.bias, Aspect: d.aspect,
			Tint: d.tint, AlphaMultiplier: d.alphaMult,
		})
	}
	return out, len(out.Decals) > 0
}
