// LOCAL-CHANGE (onyx): ported from infinite-library 97dfdc3f, unchanged.
package library

import (
	"math"
	"testing"
)

// TestReadContrailMaterial decodes a synthetic contrail generator at c521017d's $Globals bytes (the
// reflection of its update program 156955e1): integers, floats, a float2 and a float3, the base
// map's transform found after its frame count, a constant GPU property, the color property, the two
// textures by register; then a shader of the template whose programs are not traced, and a shader
// that is not the template.
func TestReadContrailMaterial(t *testing.T) {
	at := map[string]int{
		"lifetime": 8, "max_count": 12, "max_segment_length": 24,
		"system_center_offset": 32, "system_color": 96, "tail_fade_range": 144, "segment_width": 176,
		"baseMap_texture_textureIndex": 384, "baseMap_texture_frameCount": 392, // transform at 400
		"alphaMap_texture_textureIndex": 424, "intensity": 504, "basis_system_length": 516,
	}
	declared := map[uint32]int{}
	for name, off := range at {
		declared[ShaderConstantHash(name)] = off
	}
	regs := make([]BeamConstantRegister, 33)
	set := func(off int, v float32) { regs[off/16][off%16/4] = v }
	setInt := func(off int, v int32) { set(off, math.Float32frombits(uint32(v))) }
	set(8, 2)
	setInt(12, 250)
	set(24, 0.025)
	for k, v := range []float32{0, 0, -0.01} {
		set(32+4*k, v)
	}
	set(96, 0) // system_color: the constant entry 0
	set(100, float32(1<<21))
	set(144, 4)
	set(148, 1)
	set(176, 0.02) // segment_width: the constant 0.02
	set(180, float32(1<<21))
	setInt(392, 1)
	for k, v := range []float32{1, 1, 0.5, 0} {
		set(400+4*k, v)
	}
	set(504, 10)
	set(516, 1)
	alt := []BeamConstantRegister{{math.Float32frombits(0)}, {0.98, 0.51, 0.24}}
	g := BeamGenerator{Name: 0x613bb8a0, Shader: 0xc521017d, Constants: regs, AlternateConsts: alt,
		Textures: []uint32{0xc9a14052, 0xdefe40f1}, TextureRegisters: []int{384, 424}}
	m, err := ReadContrailMaterial(g, declared)
	if err != nil {
		t.Fatal(err)
	}
	if m.Ints["max_count"] != 250 {
		t.Errorf("ints %v", m.Ints)
	}
	if f := m.Floats["max_segment_length"]; len(f) != 1 || f[0] != 0.025 {
		t.Errorf("max_segment_length %v", f)
	}
	if f := m.Floats["system_center_offset"]; len(f) != 3 || f[2] != -0.01 {
		t.Errorf("system_center_offset %v", f)
	}
	if f := m.Floats["tail_fade_range"]; len(f) != 2 || f[0] != 4 || f[1] != 1 {
		t.Errorf("tail_fade_range %v", f)
	}
	if f := m.Floats["baseMap_texture_transform"]; len(f) != 4 || f[2] != 0.5 {
		t.Errorf("baseMap_texture_transform %v", f)
	}
	if v := m.Properties["segment_width"]; v.Constant == nil || *v.Constant != 0.02 {
		t.Errorf("segment_width %+v", v)
	}
	if c := m.ColorProps["system_color"]; c == nil || c.Constant == nil || c.From != 0 || c.To != 0 {
		t.Errorf("system_color %+v", c)
	}
	if len(m.Colors) != 1 || m.Colors[0][0] != 0.98 {
		t.Errorf("colors %v", m.Colors)
	}
	if m.Textures["baseMap"] != 0xc9a14052 || m.Textures["alphaMap"] != 0xdefe40f1 {
		t.Errorf("textures %v", m.Textures)
	}
	if !IsContrailTemplate(declared) {
		t.Error("the contrail key fields are declared")
	}
	g.Shader = 0x12345678
	if _, err := ReadContrailMaterial(g, declared); err == nil {
		t.Error("a contrail shader without traced programs was read")
	}
	delete(declared, ShaderConstantHash("basis_system_length"))
	g.Shader = 0xc521017d
	if _, err := ReadContrailMaterial(g, declared); err == nil {
		t.Error("a shader without the contrail key fields was read")
	}
}
