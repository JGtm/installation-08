// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's objects_test.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"bytes"
	"encoding/binary"
	"path/filepath"
	"testing"
)

// TestParseObjectTypeWords: the run starts at none (value -1, not kept), skips the NUL padding
// between names, writes underscores as spaces and stops at the first name without the prefix.
func TestParseObjectTypeWords(t *testing.T) {
	b := []byte("_object_type_none\x00\x00\x00_object_type_biped\x00_object_type_effect_scenery\x00\x00ObjectChange\x00_object_type_late\x00")
	got := parseObjectTypeWords(b)
	if len(got) != 2 || got[0] != "biped" || got[1] != "effect scenery" {
		t.Errorf("words %v", got)
	}
	if got := parseObjectTypeWords([]byte("nothing here")); len(got) != 0 {
		t.Errorf("words of a run without the prefix: %v", got)
	}
}

// TestFindInFile finds a pattern that straddles two chunks.
func TestFindInFile(t *testing.T) {
	pat := []byte(objectTypeFirst + "\x00")
	data := make([]byte, scanChunk+64)
	at := scanChunk - 5
	copy(data[at:], pat)
	if got := findInFile(bytes.NewReader(data), pat); got != int64(at) {
		t.Errorf("found at %d, expected %d", got, at)
	}
	if got := findInFile(bytes.NewReader(data[:at]), pat); got != -1 {
		t.Errorf("found at %d in data without it", got)
	}
}

// TestObjectRoot reads the type and the model reference of an object root record, and refuses a
// record whose reference at +0x78 names another group.
func TestObjectRoot(t *testing.T) {
	root := make([]byte, 0x100)
	binary.LittleEndian.PutUint16(root[objOffType:], 10)
	binary.LittleEndian.PutUint32(root[objOffModel+tagRefOffID:], 0x0000b246)
	binary.LittleEndian.PutUint32(root[objOffModel+tagRefOffGroup:], 0x686c6d74) // 'hlmt'
	typ, model, ok := objectRoot(root)
	if !ok || typ != 10 || model != 0xb246 {
		t.Errorf("objectRoot = %d %08x %v", typ, model, ok)
	}
	binary.LittleEndian.PutUint32(root[objOffModel+tagRefOffID:], tagRefNone)
	binary.LittleEndian.PutUint32(root[objOffModel+tagRefOffGroup:], 0)
	if _, model, ok := objectRoot(root); !ok || model != 0 {
		t.Errorf("empty reference: %08x %v", model, ok)
	}
	binary.LittleEndian.PutUint32(root[objOffModel+tagRefOffID:], 0x1234)
	binary.LittleEndian.PutUint32(root[objOffModel+tagRefOffGroup:], 0x6d6f6465) // 'mode'
	if _, _, ok := objectRoot(root); ok {
		t.Error("a reference to a render model at +0x78 is not an object's")
	}
	if _, _, ok := objectRoot(root[:objRootMinSize-1]); ok {
		t.Error("a short record is not an object's")
	}
}

// TestDeployRootOf finds the deploy folder above a module path.
func TestDeployRootOf(t *testing.T) {
	root := filepath.Join("C:", "Games", "Halo Infinite", "deploy")
	p := filepath.Join(root, "pc", "globals", "forge", "forge_objects-rtx-new.module")
	if got := deployRootOf([]string{p}); got != root {
		t.Errorf("deployRootOf = %q, expected %q", got, root)
	}
	if got := deployRootOf([]string{filepath.Join("C:", "x", "a.module")}); got != "" {
		t.Errorf("deployRootOf without deploy = %q", got)
	}
}
