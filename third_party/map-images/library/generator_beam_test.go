// LOCAL-CHANGE: Ported from infinite-library b222e6b4.
package library

import (
	"math"
	"testing"
)

// TestReadBeamMaterial decodes a synthetic beam generator at the beam shaders' $Globals bytes (the
// reflection of db4e7b09's vertex program 4f5ef34e): integers, a float, the alpha map's transform
// found after its frame count, a constant GPU property, the two tint color properties, the three
// textures by register, and a field the shader does not declare.
func TestReadBeamMaterial(t *testing.T) {
	at := map[string]int{
		"beamShape": 12, "max_count": 28, "lifetime": 40, "segmentsPerWU": 44, "segmentWidth": 112,
		"baseMap_texture_textureIndex": 336, "paletteMap_texture_textureIndex": 404,
		"alphaMap_texture_textureIndex": 424, "alphaMap_texture_frameCount": 432, // transform at 448
		"tint1": 592, "tint2": 608,
	}
	declared := map[uint32]int{}
	for name, off := range at {
		declared[ShaderConstantHash(name)] = off
	}
	regs := make([]BeamConstantRegister, 43)
	set := func(off int, v float32) { regs[off/16][off%16/4] = v }
	setInt := func(off int, v int32) { set(off, math.Float32frombits(uint32(v))) }
	setInt(12, 2)
	setInt(28, 256)
	set(40, 0.2)
	set(44, 4)
	set(112, 0.075) // segmentWidth: the constant 0.075
	set(116, float32(1<<21))
	setInt(432, 1)
	for k, v := range []float32{1, 2, 0, 0.5} {
		set(448+4*k, v)
	}
	set(592, 0) // tint1: constant entry 1
	set(596, float32(1<<21))
	set(604, float32(1))
	set(620, float32(2<<17|2<<3|0)) // tint2: entries 0 to 2 by input 2
	alt := []BeamConstantRegister{{math.Float32frombits(0)}, {1, 1, 1}, {0.5, 0.5, 0.5}, {0, 0, 0}}
	g := BeamGenerator{Name: 0x11, Shader: 0x22, Constants: regs, AlternateConsts: alt,
		Textures: []uint32{0xa, 0xb, 0xc}, TextureRegisters: []int{404, 336, 424}}
	m, err := ReadBeamMaterial(g, declared)
	if err != nil {
		t.Fatal(err)
	}
	if m.Ints["beamShape"] != 2 || m.Ints["max_count"] != 256 {
		t.Errorf("ints %v", m.Ints)
	}
	if f := m.Floats["lifetime"]; len(f) != 1 || f[0] != 0.2 {
		t.Errorf("lifetime %v", f)
	}
	if f := m.Floats["alphaMap_texture_transform"]; len(f) != 4 || f[1] != 2 || f[3] != 0.5 {
		t.Errorf("alphaMap_texture_transform %v", f)
	}
	if w := m.Properties["segmentWidth"]; w.Constant == nil || *w.Constant != 0.075 {
		t.Errorf("segmentWidth %+v", w)
	}
	if c := m.ColorProps["tint1"]; c == nil || c.Constant == nil || c.From != 1 {
		t.Errorf("tint1 %+v", c)
	}
	if c := m.ColorProps["tint2"]; c == nil || c.Constant != nil || c.Input != 2 || c.To != 2 {
		t.Errorf("tint2 %+v", c)
	}
	if m.Textures["paletteMap"] != 0xa || m.Textures["baseMap"] != 0xb || m.Textures["alphaMap"] != 0xc {
		t.Errorf("textures %v", m.Textures)
	}
	if len(m.Colors) != 3 {
		t.Errorf("color table %v", m.Colors)
	}
	missing := false
	for _, n := range m.Missing {
		missing = missing || n == "headFade"
	}
	if !missing {
		t.Errorf("headFade not listed as missing: %v", m.Missing)
	}
}
