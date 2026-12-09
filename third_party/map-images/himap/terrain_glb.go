package himap

import "encoding/binary"

func ajouteNormalesGLB(doc *gltfDoc, bin *tamponGLB, g *GroupeMaillage, attrs map[string]int) {
	if len(g.Normales) != len(g.Sommets) || len(g.Normales) == 0 {
		return
	}
	debut := bin.Len()
	for i := 0; i+2 < len(g.Normales); i += 3 {
		v := [3]float32{g.Normales[i], g.Normales[i+2], -g.Normales[i+1]}
		_ = binary.Write(bin, binary.LittleEndian, v)
	}
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: debut, ByteLength: bin.Len() - debut, Target: glArrayBuffer})
	attrs["NORMAL"] = len(doc.Accessors)
	doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1, ComponentType: glComponentF32, Count: len(g.Normales) / 3, Type: "VEC3"})
	ajouteTangentesGLB(doc, bin, g, attrs) // LOCAL-CHANGE (infinite-library 276b8a40)
}

// ajouteTangentesGLB (LOCAL-CHANGE, infinite-library 276b8a40) writes a group's tangents
// (x, y, z, w) as glTF TANGENT, in glTF axes, when it carries one per vertex alongside its normals.
// Halo (x, y, z) to glTF (x, z, -y) is a proper rotation, so w (the bitangent's side) is kept.
func ajouteTangentesGLB(doc *gltfDoc, bin *tamponGLB, g *GroupeMaillage, attrs map[string]int) {
	n := len(g.Sommets) / 3
	if n == 0 || len(g.Tangentes) != 4*n {
		return
	}
	debut := bin.Len()
	for i := 0; i+3 < len(g.Tangentes); i += 4 {
		v := [4]float32{g.Tangentes[i], g.Tangentes[i+2], -g.Tangentes[i+1], g.Tangentes[i+3]}
		_ = binary.Write(bin, binary.LittleEndian, v)
	}
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: debut, ByteLength: bin.Len() - debut, Target: glArrayBuffer})
	attrs["TANGENT"] = len(doc.Accessors)
	doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1, ComponentType: glComponentF32, Count: n, Type: "VEC4"})
}
