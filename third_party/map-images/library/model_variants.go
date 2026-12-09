// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, the hlmt variant layout and readers of The
// Library's spartan.go (infinite-library 85a64c2), unchanged.
package library

import "fmt"

// Groups of the model chain (skeleton.go, graph.go).
const (
	GroupRenderModel    = "mode"
	GroupAnimationGraph = "jmad"
)

// Layout of the variants of a `hlmt`.
const (
	hlmtOffVariants       = 0xf4
	variantStride         = 364
	variantOffRegions     = 0x34
	regionVarStride       = 32
	regionVarOffPerms     = 0x8
	permVarStride         = 44
	permVarOffProbability = 0xc
)

// modelVariant: region name -> name of the permutation the variant draws there.
type modelVariant map[uint32]uint32

// readModelVariant reads the variant `name` of an already decompressed `hlmt` tag. ok is false
// when the tag does not carry that variant.
func readModelVariant(hlmt []byte, name uint32) (modelVariant, bool, error) {
	ti, err := bestTagInfo(hlmt)
	if err != nil {
		return nil, false, fmt.Errorf("library: hlmt header: %w", err)
	}
	offs, targets, err := ti.rootBlockRefs()
	if err != nil {
		return nil, false, err
	}
	for i, o := range offs {
		if o != hlmtOffVariants {
			continue
		}
		abs, size := ti.blockAbs(targets[i])
		for k := 0; abs >= 0 && (k+1)*variantStride <= size; k++ {
			if uint32(u32(ti.tag, abs+k*variantStride)) == name {
				return variantRegions(ti, targets[i], k), true, nil
			}
		}
	}
	return nil, false, nil
}

// variantRegions reads the regions of the variant of index k of block `block`.
func variantRegions(ti tagInfo, block, k int) modelVariant {
	out := modelVariant{}
	regions := ti.subBlockTarget(block, k*variantStride+variantOffRegions)
	if regions < 0 {
		return out
	}
	abs, size := ti.blockAbs(regions)
	for r := 0; abs >= 0 && (r+1)*regionVarStride <= size; r++ {
		regionName := uint32(u32(ti.tag, abs+r*regionVarStride))
		if perm, ok := chosenPermutation(ti, ti.subBlockTarget(regions, r*regionVarStride+regionVarOffPerms)); ok {
			out[regionName] = perm
		}
	}
	return out
}

// chosenPermutation returns the most probable permutation of the block (the first one on a tie).
func chosenPermutation(ti tagInfo, block int) (uint32, bool) {
	if block < 0 {
		return 0, false
	}
	abs, size := ti.blockAbs(block)
	var name uint32
	best, read := -1.0, false
	for p := 0; abs >= 0 && (p+1)*permVarStride <= size; p++ {
		o := abs + p*permVarStride
		if prob := f32(ti.tag, o+permVarOffProbability); prob > best {
			name, best, read = uint32(u32(ti.tag, o)), prob, true
		}
	}
	return name, read
}
