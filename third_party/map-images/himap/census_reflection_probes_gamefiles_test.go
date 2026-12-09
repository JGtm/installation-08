//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library (85a64c2).

// census_reflection_probes_gamefiles_test.go — the census of the level's own reflection cube maps
// (docs/SOLVED.md "Rendering gaps" / "Reflection cube maps", 2026-11-21): every scenario's `levl`
// +0x650 block (reflection_probes.go), how many resolve to a readable cube bitmap (cube_faces.go),
// and how many map triangles a stage now carries one for (ReflexionProchaine, the first-pass
// single probe per level). Does not touch whether a material's own reflection/specular parameter
// is read (SOLVED's 99.6% figure is unchanged by this census; that is DXC research, tracked
// separately).
package himap

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// TestCensusReflectionProbes reads every installed native map's reflection probes: how many each
// level names, how many of their cube bitmaps decode to six faces through the PRODUCTION path
// (ReflectionProbesOf, the same cross-module search moduleindex.go already proved for geometry —
// 2026-11-21: every one of 205 decode failures was a bitm reference living outside the map's own
// module, same as 70-ish% of geometry refs; fixed by searching the same path), and whether the
// nearest-probe pick (ReflexionProchaine) around the map's first played structure succeeds.
func TestCensusReflectionProbes(t *testing.T) {
	dir, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	ents, err := os.ReadDir(dir)
	if err != nil {
		t.Skip(err)
	}
	var levels, withProbes, probesTotal, decodeOK, decodeFail, pickOK, pickFail int
	buckets := map[string]int{}
	for _, e := range ents {
		chemin := filepath.Join(dir, e.Name(), e.Name()+"-rtx-new.module")
		if _, err := os.Stat(chemin); err != nil {
			continue
		}
		levels++
		probes, _, failed, ok, err := ReflectionProbesOf(chemin, 0)
		if err != nil {
			t.Logf("%s: reflection probes: %v", e.Name(), err)
			continue
		}
		if !ok {
			continue
		}
		withProbes++
		probesTotal += len(probes) + failed
		decodeOK += len(probes)
		decodeFail += failed
		if failed > 0 {
			bucketFailures(t, chemin, &buckets)
		}
		if _, _, pickedOK, err := ReflexionProchaine(chemin, probes[0].Position); err != nil || !pickedOK {
			pickFail++
			t.Logf("%s: ReflexionProchaine: ok=%v err=%v", e.Name(), pickedOK, err)
		} else {
			pickOK++
		}
	}
	t.Logf("%d levels, %d with at least one reflection probe (%d probes total): %d cube bitmaps decoded to six faces, %d failed; nearest-probe pick ok on %d levels, failed on %d",
		levels, withProbes, probesTotal, decodeOK, decodeFail, pickOK, pickFail)
	keys := make([]string, 0, len(buckets))
	for k := range buckets {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return buckets[keys[i]] > buckets[keys[j]] })
	for _, k := range keys {
		t.Logf("decode failure bucket %q: %d", k, buckets[k])
	}
}

// bucketFailures re-reads chemin's probes directly (LitSondesReflexion/LitFacesCubeIdx, the same
// cross-module index ReflectionProbesOf itself builds) just to classify each failure's own error by
// decodeFailBucket: ReflectionProbesOf's own loop only counts failures, it does not keep their
// errors (it is the fast production path, not the census's bucketing tool).
func bucketFailures(t *testing.T, chemin string, buckets *map[string]int) {
	t.Helper()
	raw, err := LitSondesReflexion(chemin)
	if err != nil {
		return
	}
	idx, err := reflectionProbeIndex(chemin)
	if err != nil {
		return
	}
	defer func() { _ = idx.Close() }()
	for _, p := range raw {
		if _, err := LitFacesCubeIdx(idx, p.Bitmap); err != nil {
			(*buckets)[decodeFailBucket(err)]++
		}
	}
}

// decodeFailBucket classifies a LitFacesCube/LitFacesCubeIdx error by which check inside it failed
// (cube_faces.go), from the error's own wording (each check's fmt.Errorf has a distinct, stable
// phrase) — a cheap substring match over re-deriving a typed error for every check this late. See
// docs/SOLVED.md "Reflection cube maps" for what each bucket means and which are reachable to fix.
func decodeFailBucket(err error) string {
	if errors.Is(err, ErrFormatBitmap) {
		return "format not in bitmapdecode's table"
	}
	s := err.Error()
	switch {
	case strings.Contains(s, "absent from") || strings.Contains(s, "absent des") || strings.Contains(s, "absent du module"):
		return "bitm reference resolves nowhere in the search path"
	case strings.Contains(s, "pixels not inline"):
		return "pixels not inline (resource-backed, not read)"
	case strings.Contains(s, "bitmap records, expected 1"):
		return "more than one bitmaps record (not a lone cube)"
	case strings.Contains(s, "not cube"):
		return "bitmaps record not kind cube"
	case strings.Contains(s, "illisible"):
		return "cube bitmap header unreadable"
	case strings.Contains(s, "bytes of pixels, expected"):
		return "pixel blob size does not match 6x one face's chain"
	case strings.Contains(s, "face "):
		return "a face's own decode failed"
	default:
		return "other: " + s
	}
}
