// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, an instrument under guard. It walks a
// folder of stored match variants (every `map.mvar` below MAPVAR_CUBEMAP_CENSUS_DIR, read-only)
// and prints, per per-object bag field (#8.N), how many objects carry it, their type ids, and the
// first value's shape; with MAPVAR_CUBEMAP_CENSUS_FIELD=N it dumps every object carrying #8.N.
// This is how the Cubemap objects' bag (CubemapVolumeProperties) was located. Never runs in CI.

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

var censusDepth = func() int {
	if n, err := strconv.Atoi(os.Getenv("MAPVAR_CUBEMAP_CENSUS_DEPTH")); err == nil {
		return n
	}
	return 3
}()

func censusShape(v Value, depth int) string {
	switch {
	case v.Fields != nil:
		if depth > censusDepth {
			return "{..}"
		}
		ids := make([]int, 0, len(v.Fields))
		for id := range v.Fields {
			ids = append(ids, int(id))
		}
		sort.Ints(ids)
		parts := make([]string, 0, len(ids))
		for _, id := range ids {
			parts = append(parts, fmt.Sprintf("%d:%s", id, censusShape(v.Fields[uint16(id)], depth+1)))
		}
		return "{" + strings.Join(parts, " ") + "}"
	case v.Items != nil:
		if len(v.Items) == 0 {
			return "[]"
		}
		return fmt.Sprintf("[%d x %s]", len(v.Items), censusShape(v.Items[0], depth+1))
	default:
		return fmt.Sprintf("t%d(i%d u%d f%g)", v.Type, v.Int, v.Uint, v.Float)
	}
}

func TestCubemapBagCensus(t *testing.T) {
	dir := os.Getenv("MAPVAR_CUBEMAP_CENSUS_DIR")
	if dir == "" {
		t.Skip("MAPVAR_CUBEMAP_CENSUS_DIR not set")
	}
	want := -1
	if s := os.Getenv("MAPVAR_CUBEMAP_CENSUS_FIELD"); s != "" {
		want, _ = strconv.Atoi(s)
	}
	type stat struct {
		n     int
		types map[int32]int
		first string
	}
	stats := map[uint16]*stat{}
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.EqualFold(d.Name(), "map.mvar") {
			return nil
		}
		buf, err := os.ReadFile(p) //nolint:gosec // read-only instrument
		if err != nil {
			return nil
		}
		root, err := DecodeRoot(buf)
		if err != nil {
			return nil
		}
		objs, _ := root.Field(3)
		for i, o := range objs.Items {
			var typ int32
			if f, ok := o.Field(2); ok {
				if id, ok := f.Field(0); ok {
					typ = int32(id.Int)
				}
			}
			bag, hasBag := o.Field(8)
			if s := os.Getenv("MAPVAR_CUBEMAP_CENSUS_TYPE"); s != "" && s == strconv.Itoa(int(typ)) {
				pos := readVec(o, 3)
				t.Logf("%s obj %d type %d pos (%.3f %.3f %.3f) up %v fwd %v object %s", filepath.Base(filepath.Dir(p)), i, typ,
					pos.X, pos.Y, pos.Z, readVec(o, 4), readVec(o, 5), censusShape(o, 0))
			}
			if !hasBag {
				continue
			}
			for id, f := range bag.Fields {
				s := stats[id]
				if s == nil {
					s = &stat{types: map[int32]int{}, first: censusShape(f, 0)}
					stats[id] = s
				}
				s.n++
				s.types[typ]++
				if int(id) == want {
					pos := readVec(o, 3)
					t.Logf("%s obj %d type %d pos (%.3f %.3f %.3f) #8.%d = %s", filepath.Base(filepath.Dir(p)), i, typ,
						pos.X, pos.Y, pos.Z, id, censusShape(f, 0))
				}
			}
		}
		return nil
	})
	ids := make([]int, 0, len(stats))
	for id := range stats {
		ids = append(ids, int(id))
	}
	sort.Ints(ids)
	for _, id := range ids {
		s := stats[uint16(id)]
		types := make([]string, 0, len(s.types))
		for ty, n := range s.types {
			types = append(types, fmt.Sprintf("%d=%d", ty, n))
		}
		sort.Strings(types)
		if len(types) > 6 {
			types = append(types[:6], fmt.Sprintf("+%d", len(s.types)-6))
		}
		first := s.first
		if len(first) > 300 {
			first = first[:300] + "..."
		}
		t.Logf("#8.%d n=%d types %s first %s", id, s.n, strings.Join(types, " "), first)
	}
}
