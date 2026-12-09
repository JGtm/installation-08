// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/reflection_volumes.go (infinite-library c84944d5, 2026-11-30).

// Package himap — reflection_volumes.go: the shape, fade and blend of a level's reflection probes.
//
// A level's reflection probe (`levl` root +0x650, 0x120-byte records, reflection_probes.go) is a
// `Cubemap Volumes` record. The game does not give a surface one nearest probe: its deferred
// reflection pass (compute program 28297e68) blends, per pixel, every local probe whose volume
// contains the pixel, each weighted by a fade toward its volume's boundary
// (The Library's docs/research/reflection-probe-volumes.md). This file reads each record's volume
// and reproduces that weight.
//
// TAG FIELDS (record offsets, Z-15 `levl.xml` names; every offset below is CONFIRMED by the
// game's own CPU fill `HaloInfinite.exe` 0x14048f84c, which reads the runtime copy of this record
// at exactly these offsets, see the research doc):
//
//	+0x20 Dumpling/outer points   block of float3; points 0 and 2 are opposite corners
//	+0x34 Dumpling/height         half-height of a prism (GPU extent z); radius of a sphere
//	+0x74 Enable Parallax Correction (u16, 1 = on)
//	+0x76 Cubemap Volume Priority (i16; nonzero = drawn over the blend, see BlendReflectionVolumes)
//	+0x78 Cubemap Origin          capture point, an offset from the volume center (GPU parallax origin)
//	+0x9c Active Volume           (u16, 1 = on; the runtime skips the record otherwise)
//	+0xe8 Blend Distance          world units of fade inside the boundary
//	+0xec Cubemap Volume Type     0 prism (box), 1 sphere
//	+0xf0 Orientation             degrees (a rotation applied to the volume's frame)
//	+0xf4 Cubemap Depth Bitmap    moments cube for the visibility test (null on most maps)
//	+0x110 Depth Blend Range      > 0 turns the visibility test on (its mip is 5x this value)
//	+0x114 Intensity Scale        multiplies the probe's color (not its weight)
//	+0x118 Tintable               (u16, 1 = color x runtime tint x Intensity Scale; 0 = Intensity Scale only)
package himap

import "math"

const (
	reflVolOffOuterPoints   = 0x20
	reflVolOffHeight        = 0x34
	reflVolOffParallax      = 0x74
	reflVolOffPriority      = 0x76
	reflVolOffCaptureOffset = 0x78
	reflVolOffActive        = 0x9c
	reflVolOffBlend         = 0xe8
	reflVolOffType          = 0xec
	reflVolOffOrientation   = 0xf0
	reflVolOffDepthBitmap   = 0xf4
	reflVolOffDepthBlend    = 0x110
	reflVolOffIntensity     = 0x114
	reflVolOffTintable      = 0x118
	reflVolPointStride      = 12
)

// ReflectionVolume is the region a reflection probe lights and how it fades, read from its
// `Cubemap Volumes` record (Halo world axes, world units).
type ReflectionVolume struct {
	// Valid is false when the record's outer points did not read (fewer than three): the volume
	// then has no extent and Weight is 0 everywhere.
	Valid bool
	// Sphere: true for a sphere volume (+0xec = 1), false for a prism (box).
	Sphere bool
	// Center is the midpoint of outer points 0 and 2 (z of point 0), the translation the game's fill
	// builds the volume's world-to-local matrix from.
	Center [3]float64
	// Extents are the box half-extents (|point0 - center| in x and y, Dumpling height in z), or the
	// sphere radius (Dumpling height) three times, as the GPU record stores them.
	Extents [3]float64
	// BlendDistance is the fade length inside the boundary, world units (+0xe8).
	BlendDistance float64
	// Orientation is the volume's rotation in degrees (+0xf0). The fill turns it into a rotation
	// about Z (deg to rad at 0x142250897; 0x1405dac98 returns a matrix whose third row is (0, 0, 1),
	// CONFIRMED); its sign is INFERRED.
	Orientation float64
	// CaptureOffset is where the cube was captured, relative to Center in the volume's frame
	// (+0x78): the GPU parallax origin.
	CaptureOffset [3]float64
	// Parallax: parallax correction on (+0x74 = 1).
	Parallax bool
	// Priority is +0x76. A nonzero priority volume is not summed with the others: it is laid over
	// their blend with its own weight as alpha (BlendReflectionVolumes).
	Priority int
	// Active is +0x9c = 1. The game never uploads an inactive volume.
	Active bool
	// IntensityScale multiplies the probe's color (+0x114), never its weight.
	IntensityScale float64
	// Tintable (+0x118 = 1): color = runtime global tint x IntensityScale; otherwise IntensityScale.
	Tintable bool
	// DepthBitmap is the GlobalID of the moments cube (+0xf4), 0 when the reference is null.
	DepthBitmap uint32
	// DepthBlendRange (+0x110) > 0 turns on the Chebyshev visibility test against DepthBitmap.
	DepthBlendRange float64
}

// readReflectionVolume reads the volume of the record at abs (record index i of the block whose
// data-block index is cible). subs maps the block's nested TagBlocks by their offset in the block
// (tagInfo.sousBlocsParOffset).
func readReflectionVolume(ti tagInfo, abs, i int, subs map[int]int) ReflectionVolume {
	b := ti.tag
	v := ReflectionVolume{
		Sphere:          u32(b, abs+reflVolOffType) == 1,
		BlendDistance:   f32(b, abs+reflVolOffBlend),
		Orientation:     f32(b, abs+reflVolOffOrientation),
		Parallax:        u16(b, abs+reflVolOffParallax) == 1,
		Priority:        int(int16(u16(b, abs+reflVolOffPriority))),
		Active:          u16(b, abs+reflVolOffActive) == 1,
		IntensityScale:  f32(b, abs+reflVolOffIntensity),
		Tintable:        u16(b, abs+reflVolOffTintable) == 1,
		DepthBlendRange: f32(b, abs+reflVolOffDepthBlend),
	}
	for k := 0; k < 3; k++ {
		v.CaptureOffset[k] = f32(b, abs+reflVolOffCaptureOffset+4*k)
	}
	if r := readTagRef(b, abs+reflVolOffDepthBitmap); r.ID != nullGlobalID && r.Group == GroupeBitmap {
		v.DepthBitmap = r.ID
	}
	n := u32(b, abs+reflVolOffOuterPoints+compteTagBlock)
	blk, ok := subs[i*reflectionProbeStride+reflVolOffOuterPoints]
	if !ok || n < 3 {
		return v
	}
	pabs, ptaille := ti.blockAbs(blk)
	if ptaille < n*reflVolPointStride || pabs+ptaille > len(b) {
		return v
	}
	p0 := [3]float64{f32(b, pabs), f32(b, pabs+4), f32(b, pabs+8)}
	p2 := [3]float64{f32(b, pabs+24), f32(b, pabs+28), f32(b, pabs+32)}
	return volumeFromCorners(v, p0, p2, f32(b, abs+reflVolOffHeight))
}

// volumeFromCorners sets v's center and extents from outer points 0 and 2 and the Dumpling
// height, the way the game's fill does (0x14048fc40..0x14048fcec): center = (p0 + p2) / 2 in x and
// y with p0's z; a prism's extents are |p0 - center| in x and y and height in z; a sphere's radius is
// the height on all three axes.
func volumeFromCorners(v ReflectionVolume, p0, p2 [3]float64, height float64) ReflectionVolume {
	v.Valid = true
	v.Center = [3]float64{(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2, (p0[2] + p2[2]) / 2}
	if v.Sphere {
		v.Extents = [3]float64{height, height, height}
		return v
	}
	v.Extents = [3]float64{math.Abs(p0[0] - v.Center[0]), math.Abs(p0[1] - v.Center[1]), height}
	return v
}

// local returns p in the volume's frame: relative to Center, turned by -Orientation about Z (axis
// CONFIRMED, sign INFERRED; exact for Orientation 0).
func (v ReflectionVolume) local(p [3]float64) [3]float64 {
	l := [3]float64{p[0] - v.Center[0], p[1] - v.Center[1], p[2] - v.Center[2]}
	if v.Orientation == 0 {
		return l
	}
	s, c := math.Sincos(-v.Orientation * math.Pi / 180)
	return [3]float64{c*l[0] - s*l[1], s*l[0] + c*l[1], l[2]}
}

// Fade is the volume's weight at world point p before visibility and the runtime relevance score
// (both 1 when the volume is fully active and has no depth bitmap): 28297e68's sphere fade
// (L1042-L1069) or box fade (L1336-L1378), then smoothstep (L1103-L1106, L1412-L1415).
//
//	sphere: q = local / extents; 0 when |q| >= 1; f = (1 - |q|) / (blend / extents.z), f = 1 when blend is 0
//	box:    q = local / extents; 0 when any |q_i| >= 1; f = product of min((1 - |q_i|) / (blend / extents_i), 1),
//	        f = 1 when blend is 0
//	weight = f^2 (3 - 2 f), f clamped to 1
func (v ReflectionVolume) Fade(p [3]float64) float64 {
	if !v.Valid || v.Extents[0] == 0 || v.Extents[1] == 0 || v.Extents[2] == 0 {
		return 0
	}
	l := v.local(p)
	q := [3]float64{l[0] / v.Extents[0], l[1] / v.Extents[1], l[2] / v.Extents[2]}
	var f float64
	if v.Sphere {
		d2 := q[0]*q[0] + q[1]*q[1] + q[2]*q[2]
		if d2 >= 1 {
			return 0
		}
		f = 1
		if b := v.BlendDistance / v.Extents[2]; b != 0 {
			f = (1 - math.Sqrt(d2)) / b
		}
	} else {
		for k := 0; k < 3; k++ {
			if math.Abs(q[k]) >= 1 {
				return 0
			}
		}
		f = 1
		if v.BlendDistance != 0 {
			for k := 0; k < 3; k++ {
				f *= math.Min((1-math.Abs(q[k]))/(v.BlendDistance/v.Extents[k]), 1)
			}
		}
	}
	f = math.Min(f, 1)
	return f * f * (3 - 2*f)
}

// BlendReflectionVolumes returns, for world point p, each volume's final share of the local
// reflection (same order as vols) and the share left to the global cube, the way 28297e68 combines
// them (L1209-L1220 sum, L2176-L2216 priority layer and normalization):
//
//   - priority-0 volumes are summed: C = sum(w_i c_i), W = sum(w_i);
//   - the LAST nonzero-weight volume with a nonzero priority (in GPU order) is laid over that sum with
//     its weight wo as alpha: color = C + wo (co - C), weight = W + wo (1 - W);
//   - when the weight is above 1 the color is divided by it and the weight set to 1;
//   - the global cube fills the remainder 1 - weight (times skyvis^2 and ccGlobalTint at runtime).
//
// Inactive or invalid volumes get 0. Not modeled: the Chebyshev visibility test (off when a volume
// has no depth bitmap or DepthBlendRange 0), the runtime relevance score (+0x5c = min(score / 0.2, 1),
// taken as 1), the 64-volume upload cap, and the camera-distance fade (ccCubemapTransitionNear/Far,
// which scales the local weights and so grows the global share far from the camera).
//
// GPU order puts spheres before prisms (the upload sorts by type, 0x140705168); within each the
// order follows a per-frame relevance sort, so which priority volume is "last" when two overlap is
// INFERRED here as the later record.
func BlendReflectionVolumes(vols []ReflectionVolume, p [3]float64) (shares []float64, global float64) {
	shares = make([]float64, len(vols))
	order := make([]int, 0, len(vols))
	for _, sphere := range []bool{true, false} {
		for i, v := range vols {
			if v.Sphere == sphere {
				order = append(order, i)
			}
		}
	}
	var w float64
	over, wo := -1, 0.0
	for _, i := range order {
		v := vols[i]
		if !v.Active {
			continue
		}
		f := v.Fade(p)
		if f == 0 {
			continue
		}
		if v.Priority != 0 {
			over, wo = i, f
			continue
		}
		shares[i] = f
		w += f
	}
	if over >= 0 && wo > 0 {
		if wo > 1 {
			for i := range shares {
				shares[i] = 0
			}
			shares[over], w = 1, 1
		} else {
			for i := range shares {
				shares[i] *= 1 - wo
			}
			shares[over] = wo
			w += wo * (1 - w)
		}
	}
	if w > 1 {
		for i := range shares {
			shares[i] /= w
		}
		w = 1
	}
	return shares, 1 - w
}
