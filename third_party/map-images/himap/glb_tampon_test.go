package himap

import (
	"bytes"
	"encoding/binary"
	"runtime"
	"testing"
)

// TestTamponGLB : des écritures qui chevauchent les blocs rendent, à la relecture, exactement la
// suite des octets écrits, et Len suit l'offset.
func TestTamponGLB(t *testing.T) {
	var tp tamponGLB
	var attendu bytes.Buffer
	gros := make([]byte, tailleBlocGLB+123)
	for i := range gros {
		gros[i] = byte(i * 7)
	}
	for _, p := range [][]byte{{1, 2, 3}, gros, {}, gros[:tailleBlocGLB-5], {9}} {
		if _, err := tp.Write(p); err != nil {
			t.Fatal(err)
		}
		attendu.Write(p)
		if tp.Len() != attendu.Len() {
			t.Fatalf("Len %d, attendu %d", tp.Len(), attendu.Len())
		}
	}
	if err := tp.WriteByte(42); err != nil {
		t.Fatal(err)
	}
	attendu.WriteByte(42)
	var lu bytes.Buffer
	n, err := tp.WriteTo(&lu)
	if err != nil || n != int64(attendu.Len()) || !bytes.Equal(lu.Bytes(), attendu.Bytes()) {
		t.Fatalf("relecture : %d octets, err %v, identique %v", n, err, bytes.Equal(lu.Bytes(), attendu.Bytes()))
	}
	for i, b := range tp.blocs {
		if cap(b) != tailleBlocGLB {
			t.Errorf("bloc %d : capacité %d, un bloc a été réalloué", i, cap(b))
		}
	}
}

// TestTamponRemplit (LOCAL-CHANGE (infinite-theater-3d)): vertices, values and indices written side by
// side are the bytes binary.Write gives one after another, across a block's border too.
func TestTamponRemplit(t *testing.T) {
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(8))
	valeurs := make([]float32, 3*(2*lotGLB+77))
	indices := make([]uint32, lotGLB+5)
	for i := range valeurs {
		valeurs[i] = float32(i%9973) - 4000.25
	}
	for i := range indices {
		indices[i] = uint32(i) * 2654435761
	}
	var tp tamponGLB
	debut := tailleBlocGLB - 12*lotGLB - 6 // the second lot of vertices straddles the first block's end
	tp.ajoute(make([]byte, debut))
	tp.ajouteAxes(valeurs)
	tp.ajouteF32(valeurs)
	tp.ajouteU32(indices)
	tp.ajouteF32(nil)

	var attendu bytes.Buffer
	for i := 0; i < len(valeurs); i += 3 {
		_ = binary.Write(&attendu, binary.LittleEndian, []float32{valeurs[i], valeurs[i+2], -valeurs[i+1]})
	}
	_ = binary.Write(&attendu, binary.LittleEndian, valeurs)
	_ = binary.Write(&attendu, binary.LittleEndian, indices)
	if tp.Len() != debut+attendu.Len() || !bytes.Equal(tp.aLecture(debut, attendu.Len()), attendu.Bytes()) {
		t.Fatalf("%d bytes, want %d, or other ones", tp.Len()-debut, attendu.Len())
	}
	if len(tp.blocs) != 2 || cap(tp.blocs[0]) != tailleBlocGLB {
		t.Fatalf("%d blocks, want 2 whole ones", len(tp.blocs))
	}
}
