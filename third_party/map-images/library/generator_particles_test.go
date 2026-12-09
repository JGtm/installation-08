package library

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library 795d7b6.

import (
	"math"
	"testing"
)

// TestReadParticleGenerator decodes a synthetic particle generator: its fields at the bytes its
// shader declares (an integer, floats, a constant property, a function property blended with a
// second one, the color property), a texture transform found after its frame count, its texture
// by register, and its function records and color table.
func TestReadParticleGenerator(t *testing.T) {
	declared := map[uint32]int{}
	at := map[string]int{
		"emitterShape": 0, "billboardType": 4, "lifetime": 8, "max_count": 12,
		"colorProperty": 16, "alphaProperty": 32, "emissionRadius": 48,
		"baseMap_texture_textureIndex": 64, "baseMap_texture_frameCount": 72, // transform at 80
		"initialVelocity": 96,
	}
	for name, off := range at {
		declared[ShaderConstantHash(name)] = off
	}
	regs := make([]BeamConstantRegister, 7)
	set := func(off int, v float32) { regs[off/16][off%16/4] = v }
	setInt := func(off int, v int32) { set(off, math.Float32frombits(uint32(v))) }
	setInt(0, 3)
	setInt(4, 1)
	set(8, 2.5)
	setInt(12, 64)
	// colorProperty: a function of input 2 (w = 2 << 17 | entries 1 to 3), record 0.
	set(16, 0)
	set(20, 0)
	set(24, 0)
	set(28, float32(2<<17|3<<3|1))
	// alphaProperty: the constant 0.75.
	set(32, 0.75)
	set(36, float32(1<<21))
	// emissionRadius: record 3 of input 0, blended with record 1 (y & 31) by input 4 ((y >> 5) & 31).
	set(52, float32(4<<5|1))
	set(56, float32(3<<17))
	set(60, 0)
	setInt(64, 7)
	setInt(72, 4)
	for k, v := range []float32{2, 3, 0.5, 0.25} {
		set(80+4*k, v)
	}
	for k, v := range []float32{1, 2, 3} {
		set(96+4*k, v)
	}
	alt := []BeamConstantRegister{{math.Float32frombits(4)}, {2, 1, 0, 1}, {8, 0, 0, 0}, {1, 0, 0, 0}, {0, 0, 0, 0}, {1, 0, 0}, {0, 1, 0}}
	g := BeamGenerator{Name: 0x11, Shader: 0x22, Constants: regs, AlternateConsts: alt,
		Textures: []uint32{0xaaaa, 0xbbbb}, TextureRegisters: []int{12, 64}}
	pg, err := ReadParticleGenerator(g, declared)
	if err != nil {
		t.Fatal(err)
	}
	if pg.Ints["emitterShape"] != 3 || pg.Ints["billboardType"] != 1 || pg.Ints["max_count"] != 64 {
		t.Errorf("ints %v", pg.Ints)
	}
	if f := pg.Floats["lifetime"]; len(f) != 1 || f[0] != 2.5 {
		t.Errorf("lifetime %v", f)
	}
	if f := pg.Floats["initialVelocity"]; len(f) != 3 || f[2] != 3 {
		t.Errorf("initialVelocity %v", f)
	}
	if f := pg.Floats["baseMap_texture_transform"]; len(f) != 4 || f[0] != 2 || f[3] != 0.25 {
		t.Errorf("baseMap_texture_transform %v", f)
	}
	if a := pg.Properties["alphaProperty"]; a.Constant == nil || *a.Constant != 0.75 {
		t.Errorf("alphaProperty %+v", a)
	}
	if r := pg.Properties["emissionRadius"]; r.Constant != nil || r.Function != 3 || r.Blend != 1 || r.BlendInput != 4 || r.Input != 0 {
		t.Errorf("emissionRadius %+v", r)
	}
	if c := pg.Color; c == nil || c.Input != 2 || c.From != 1 || c.To != 3 {
		t.Errorf("color %+v", c)
	}
	if pg.Textures["baseMap"] != 0xbbbb || len(pg.Textures) != 1 {
		t.Errorf("textures %v", pg.Textures)
	}
	if len(pg.Functions) != 1 || pg.Functions[0].Type != 2 || pg.Functions[0].Flags != 8 || len(pg.Colors) != 2 {
		t.Errorf("functions %+v colors %v", pg.Functions, pg.Colors)
	}
	if _, err := ReadParticleGenerator(g, map[uint32]int{}); err == nil {
		t.Error("a shader without the template's fields decoded")
	}
}
