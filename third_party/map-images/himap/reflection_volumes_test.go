// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/reflection_volumes_test.go (infinite-library c84944d5, 2026-11-30).

package himap

import (
	"bytes"
	"image"
	"image/color"
	"math"
	"testing"
)

func approx(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

// TestReflectionVolumeFromCorners: center is the midpoint of outer points 0 and 2, a prism's
// extents are |p0 - center| in x, y and the Dumpling height in z, a sphere's radius is the height.
// Values: Recharge record 0 (sgh_blueprint, outer points (15.140, 5.902) / (19.468, 12.621),
// height 1.343) and Live Fire sphere record 62.
func TestReflectionVolumeFromCorners(t *testing.T) {
	box := volumeFromCorners(ReflectionVolume{}, [3]float64{15.14, 5.9, 0.866}, [3]float64{19.46, 12.62, 0.866}, 1.343)
	if !box.Valid || !approx(box.Center[0], 17.3) || !approx(box.Center[1], 9.26) || !approx(box.Center[2], 0.866) {
		t.Fatalf("box center %v", box.Center)
	}
	if !approx(box.Extents[0], 2.16) || !approx(box.Extents[1], 3.36) || box.Extents[2] != 1.343 {
		t.Fatalf("box extents %v", box.Extents)
	}
	sph := volumeFromCorners(ReflectionVolume{Sphere: true}, [3]float64{0.22, 32.51, 1.38}, [3]float64{9.75, 42.04, 1.38}, 4.765)
	if sph.Extents != [3]float64{4.765, 4.765, 4.765} {
		t.Fatalf("sphere extents %v", sph.Extents)
	}
}

// TestReflectionVolumeFade: the box fade is 1 deep inside, a smoothstep across the blend distance
// at a face, 0 outside; the sphere fade is the same on the radius.
func TestReflectionVolumeFade(t *testing.T) {
	box := ReflectionVolume{Valid: true, Extents: [3]float64{2, 4, 1}, BlendDistance: 0.5}
	if w := box.Fade([3]float64{0, 0, 0}); w != 1 {
		t.Fatalf("box center %v", w)
	}
	// 0.25 inside the +x face: f = (1 - 1.75/2) / (0.5/2) = 0.5, smoothstep 0.5.
	if w := box.Fade([3]float64{1.75, 0, 0}); !approx(w, 0.5) {
		t.Fatalf("box near face %v", w)
	}
	if w := box.Fade([3]float64{2.01, 0, 0}); w != 0 {
		t.Fatalf("box outside %v", w)
	}
	// Corner: both axes inside their blend, the per-axis fades multiply before the smoothstep.
	f := 0.5 * 0.5
	if w := box.Fade([3]float64{1.75, 3.75, 0}); !approx(w, f*f*(3-2*f)) {
		t.Fatalf("box corner %v", w)
	}
	noBlend := ReflectionVolume{Valid: true, Extents: [3]float64{2, 4, 1}}
	if w := noBlend.Fade([3]float64{1.99, 0, 0}); w != 1 {
		t.Fatalf("blend 0 edge %v", w)
	}
	sph := ReflectionVolume{Valid: true, Sphere: true, Extents: [3]float64{2, 2, 2}, BlendDistance: 1}
	// r = 1.5 of 2: f = (1 - 0.75) / (1/2) = 0.5.
	if w := sph.Fade([3]float64{0, 1.5, 0}); !approx(w, 0.5) {
		t.Fatalf("sphere %v", w)
	}
	if w := sph.Fade([3]float64{0, 0, 2}); w != 0 {
		t.Fatalf("sphere boundary %v", w)
	}
}

// TestBlendReflectionVolumes: priority-0 weights sum and normalize above 1; a priority volume is
// laid over the sum with its weight as alpha; the global cube takes the remainder.
func TestBlendReflectionVolumes(t *testing.T) {
	big := ReflectionVolume{Valid: true, Active: true, Extents: [3]float64{10, 10, 10}}
	edge := ReflectionVolume{Valid: true, Active: true, Center: [3]float64{1.75, 0, 0}, Extents: [3]float64{2, 4, 1}, BlendDistance: 0.5}
	edge.Center = [3]float64{-1.75, 0, 0} // the origin sits 0.25 inside its +x face: weight 0.5
	shares, global := BlendReflectionVolumes([]ReflectionVolume{big, edge}, [3]float64{})
	if !approx(shares[0], 1/1.5) || !approx(shares[1], 0.5/1.5) || global != 0 {
		t.Fatalf("sum: %v global %v", shares, global)
	}
	shares, global = BlendReflectionVolumes([]ReflectionVolume{edge}, [3]float64{})
	if !approx(shares[0], 0.5) || !approx(global, 0.5) {
		t.Fatalf("lone edge: %v global %v", shares, global)
	}
	over := edge
	over.Priority = 1
	shares, global = BlendReflectionVolumes([]ReflectionVolume{big, over}, [3]float64{})
	// W = 1 from big; over (0.5) on top: big 1 x 0.5, over 0.5, total 1.
	if !approx(shares[0], 0.5) || !approx(shares[1], 0.5) || !approx(global, 0) {
		t.Fatalf("priority: %v global %v", shares, global)
	}
	off := big
	off.Active = false
	shares, global = BlendReflectionVolumes([]ReflectionVolume{off}, [3]float64{})
	if shares[0] != 0 || global != 1 {
		t.Fatalf("inactive: %v global %v", shares, global)
	}
}

// TestEcritGLBReflexionVolume: a probe whose volume read carries it as the entry's `volume` extra.
func TestEcritGLBReflexionVolume(t *testing.T) {
	var faces [CubeFaceCount]*image.NRGBA
	for i := range faces {
		faces[i] = solidFace(2, color.NRGBA{uint8(i * 10), 0, 0, 255})
	}
	vol := ReflectionVolume{Valid: true, Active: true, Center: [3]float64{1, 2, 3}, Extents: [3]float64{4, 5, 6},
		BlendDistance: 0.5, CaptureOffset: [3]float64{0, 1.5, 1.25}, Parallax: true, Priority: 1, IntensityScale: 2, Tintable: true}
	m := &MaillageMonde{
		Structure:  GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{7: {0, 1, 2}}},
		Reflexions: []ProbeReflexion{{Position: [3]float64{1, 2, 3}, Faces: faces, Volume: vol}, {Position: [3]float64{9, 9, 9}, Faces: faces}},
	}
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Scenes []struct {
			Extras struct {
				Reflections []struct {
					Volume *struct {
						Shape          string     `json:"shape"`
						Center         [3]float64 `json:"center"`
						Extents        [3]float64 `json:"extents"`
						BlendDistance  float64    `json:"blendDistance"`
						CaptureOffset  [3]float64 `json:"captureOffset"`
						Parallax       bool       `json:"parallax"`
						Priority       int        `json:"priority"`
						IntensityScale float64    `json:"intensityScale"`
					} `json:"volume"`
				} `json:"levelupReflections"`
			} `json:"extras"`
		} `json:"scenes"`
	}
	gltfBin(t, buf.Bytes(), &doc)
	refs := doc.Scenes[0].Extras.Reflections
	if len(refs) != 2 || refs[0].Volume == nil || refs[1].Volume != nil {
		t.Fatalf("volumes: %+v", refs)
	}
	v := refs[0].Volume
	if v.Shape != "box" || v.Center != vol.Center || v.Extents != vol.Extents || v.BlendDistance != 0.5 ||
		v.CaptureOffset != vol.CaptureOffset || !v.Parallax || v.Priority != 1 || v.IntensityScale != 2 {
		t.Fatalf("volume extra %+v", *v)
	}
}
