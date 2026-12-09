// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. Exposes the raw postprocess block (textures,
// $Globals constants, animated function parameters) of a material tag whose shader this fork does
// not decode semantically (no known color layer, emission or decal role) — the Shroud Screen's own
// bespoke shader (shdv 5137930f, mat c3214bb8), decoded by hand in
// P:\software\infinite-library\docs\research\shroud-screen.md and ported by
// internal/weapons/shroud.go. LitMateriau (materiaux.go) already reads this same postprocess block
// but keeps it private and returns nil for every semantic field on an unrecognized shader; this
// file is the minimal exported door onto the same machinery (tagCandidates, rootBlockRefs,
// (tagInfo).postprocess) for a caller that wants the raw block itself.
package himap

import "fmt"

// MaterialRaw is a material tag's shader reference and raw postprocess block: its textures by
// $Globals register (byte offset), their static UV transform registers, the $Globals constants
// bytes, and the animated function parameters (emissif_fonctions.go), in routing order.
type MaterialRaw struct {
	Shader uint32
	// Textures: $Globals byte offset (the register the shader samples the bound bitmap's bindless
	// index from) -> bitm GlobalID.
	Textures map[int]uint32
	// TransformReg: the same keys -> the texture's UV transform register (-1: none). Multiply by
	// 16 for its byte offset into Constants (four floats: scale.x, scale.y, offset.x, offset.y).
	TransformReg map[int]int
	// Constants: the material's $Globals, raw little-endian bytes.
	Constants []byte
	// Animated: the postprocess block's animated function parameters, in routing order.
	Animated []ParametreAnime
}

// LitMateriauBrut decodes a material tag's postprocess block without resolving its shader's
// semantic role (materiaux.go's couches/emissif/decoupe/surface families): the caller already
// knows what the shader's parameters mean (from a DXIL trace) and reads them itself by name and
// register. An error means the tag did not parse as a `mat ` tag at all.
func LitMateriauBrut(id uint32, tag []byte) (MaterialRaw, error) {
	for _, ti := range tagCandidates(tag) {
		offs, targets, err := ti.rootBlockRefs()
		if err != nil {
			continue
		}
		rb, err := ti.rootBlockIndex()
		if err != nil {
			continue
		}
		rAbs, rSize := ti.blockAbs(rb)
		if rAbs < 0 || matOffShader+refOffGlobalID+4 > rSize || rAbs+rSize > len(tag) {
			continue
		}
		out := MaterialRaw{Shader: uint32(u32(tag, rAbs+matOffShader+refOffGlobalID))}
		for i, o := range offs {
			if o == matOffPostprocess {
				pp := ti.postprocess(targets[i])
				out.Textures = pp.textures
				out.TransformReg = pp.transfos
				out.Constants = pp.constantes
				out.Animated = pp.animes
			}
		}
		return out, nil
	}
	return MaterialRaw{}, fmt.Errorf("himap: unreadable tag %s %#x", GroupeMateriau, id)
}
