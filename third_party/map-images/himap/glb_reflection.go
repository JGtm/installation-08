// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/glb_reflection.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — glb_reflection.go: a level's own reflection cube maps, published in the GLB.
//
// `scenes[0].extras.levelupReflections`: `[{"position": [x, y, z], "texture": t, "volume": {...}}, ...]`,
// `volume` (volumeExtra) being the probe's region and fade, present when it read; one entry
// per decodable probe the level places (reflection_probes.go's ReflectionProbesOf — not just the
// one nearest the played structure, since 2026-11-22: see docs/SOLVED.md "Reflection cube maps").
// `position` is the probe's placement (Halo world axes, see reflection_probes.go's header for how
// confirmed it is); `texture` indexes `doc.textures` for a single PNG holding the probe's six faces
// stacked vertically, already reordered and rotated into three.js's own cube order (+X -X +Y -Y
// +Z -Z, cube_remap.go), each `size` pixels square, `size` the image height / 6. Each glTF material
// that resoutMateriaux/probe_assign.go assigned a probe to carries that probe's INDEX into this
// array in its own extras (`"reflectionProbe": i`, glb.go's ecrivainMateriaux.rang) — the viewer
// builds one PMREM per array entry, once, and reads a material's own index to pick which one lights
// it (material.userData.reflectionProbe, the same pattern as the decal/vitre/pochoir extras already
// use). A material with no probe assignment (an object layer, a decorator carpet — probe_assign.go's
// header) carries no such extra and keeps the generic room environment.
//
// HDR: the source is bc6h_uf16 (linear light, values can exceed 1). LitFacesCube's litFacesCubeBC6H
// (cube_faces.go) decodes all six faces to linear and tone maps them on one shared white point
// (bitmapdecode.LinearWhite/ToneMapShared) before this file ever sees them, so the PNG strip never
// clips a bright light (it compresses toward white) and is radiometrically consistent across its own
// seams — a dim corridor face and a face looking at a bright window end up on the same exposure.
// No extra scale is stored in this extra for it: STAGE_REFLECTION_INTENSITY (viewer3d.js) stays a
// named display-side default, not a compensating factor for a clip that does not happen.
package himap

import (
	"bytes"
	"image"
	"image/png"
)

// CleReflexionGLB is the `scenes[0].extras` key that carries the level's reflection cube maps.
const CleReflexionGLB = "levelupReflections"

// ProbeReflexion is one reflection cube map MaillageMonde publishes: its position and six faces
// already decoded (reflection_probes.go, cube_faces.go).
type ProbeReflexion struct {
	Position [3]float64
	Faces    [CubeFaceCount]*image.NRGBA
	// Lineaire: the same six faces in linear light, before the tone map (BC6H probes only; nil
	// otherwise). LOCAL-CHANGE (onyx, 2026-11-29): published as `hdr` (glb_reflection_hdr.go).
	Lineaire [CubeFaceCount]*FaceLineaire
	// Volume is the probe's region and fade (reflection_volumes.go), published as the entry's
	// `volume` extra when it read.
	Volume ReflectionVolume
}

// volumeExtra is a probe's `volume` extra: what a renderer needs to weight the probe per pixel the
// way the game's deferred reflection pass does (ReflectionVolume.Fade, BlendReflectionVolumes).
// Halo world axes and world units, like `position`.
func volumeExtra(v ReflectionVolume) map[string]any {
	shape := "box"
	if v.Sphere {
		shape = "sphere"
	}
	return map[string]any{
		"shape":          shape,
		"center":         v.Center,
		"extents":        v.Extents,
		"blendDistance":  v.BlendDistance,
		"orientation":    v.Orientation,
		"captureOffset":  v.CaptureOffset,
		"parallax":       v.Parallax,
		"priority":       v.Priority,
		"active":         v.Active,
		"intensityScale": v.IntensityScale,
		"tintable":       v.Tintable,
	}
}

// stackFaces draws the six faces as one image, each face's own size, stacked vertically in
// three.js's own cube order (+X -X +Y -Y +Z -Z; cube_remap.go's remapToThree reorders and rotates
// the raw faces into that order before this runs, so the strip written here is already what
// viewer3d.js's cubeFacesFromStrip hands straight to THREE.CubeTexture, no axis logic on the page).
// All six faces of a real probe share one size (measured on every probe seen so far); a mismatched
// face is skipped (left black), not an error: the viewer can still use the other five with a
// nearest-neighbour duplicate, better than no cube map at all.
func stackFaces(faces [CubeFaceCount]*image.NRGBA) *image.NRGBA {
	faces = remapToThree(faces)
	size := 0
	for _, f := range faces {
		if f != nil {
			size = max(size, f.Rect.Dx(), f.Rect.Dy())
		}
	}
	if size == 0 {
		return nil
	}
	out := image.NewNRGBA(image.Rect(0, 0, size, size*CubeFaceCount))
	for i, f := range faces {
		if f == nil || f.Rect.Dx() != size || f.Rect.Dy() != size {
			continue
		}
		for y := 0; y < size; y++ {
			copy(out.Pix[(i*size+y)*out.Stride:(i*size+y)*out.Stride+size*4], f.Pix[y*f.Stride:y*f.Stride+size*4])
		}
	}
	return out
}

// UsableReflectionProbes returns the probes of probes whose six faces stack into a usable image
// (stackFaces), in the same order. The caller uses this SAME slice both to assign each mesh
// primitive/material group a probe INDEX (probe_assign.go) and to write the GLB's
// levelupReflections array (extrasReflexions): an index computed against an unfiltered list would
// point at the wrong entry (or past the end) once extrasReflexions skipped an unstackable one.
func UsableReflectionProbes(probes []ProbeReflexion) []ProbeReflexion {
	out := make([]ProbeReflexion, 0, len(probes))
	for _, r := range probes {
		if stackFaces(r.Faces) != nil {
			out = append(out, r)
		}
	}
	return out
}

// extrasReflexions rend `[{"position": [...], "texture": t}, ...]`, un par sonde de probes (deja
// filtree par UsableReflectionProbes : chaque sonde ici s'empile avec succes) ; nil si la liste est
// vide.
func extrasReflexions(doc *gltfDoc, bin *tamponGLB, probes []ProbeReflexion) []any {
	if len(probes) == 0 {
		return nil
	}
	var out []any
	for _, r := range probes {
		stacked := stackFaces(r.Faces)
		if stacked == nil {
			continue // UsableReflectionProbes already excluded this case; defensive only.
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, stacked); err != nil {
			continue
		}
		tex := ajouteImage(doc, bin, buf.Bytes(), mimePNG)
		entry := map[string]any{"position": r.Position, "texture": tex}
		if r.Volume.Valid {
			entry["volume"] = volumeExtra(r.Volume)
		}
		// LOCAL-CHANGE (onyx): the probe's linear light, when its source was HDR (glb_reflection_hdr.go).
		if hdr := ajouteFacesLineaires(doc, bin, r.Lineaire); hdr != nil {
			entry["hdr"] = hdr
		}
		out = append(out, entry)
	}
	return out
}
