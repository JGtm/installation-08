// LOCAL-CHANGE (onyx): ported from infinite-library f1205bde, unchanged.
package library

import (
	"math"
	"testing"
)

// TestReadLitParticleMaterial decodes a synthetic lit particle generator at f45bd0ca's $Globals bytes
// (the reflection of its programs, e.g. a104bd3b): integers, floats, a float3, a texture transform,
// a constant GPU property, the base and normal maps by register; then a shader of the template whose
// programs are not traced, and a shader that is not the template.
func TestReadLitParticleMaterial(t *testing.T) {
	at := map[string]int{
		"emitVelocity": 100, "emitterSpread": 92, "initialCount": 144, "particleLifetime": 176,
		"particleLifetimeVar": 180, "size": 224, "vecFieldScale": 352, "stoppedBehavior": 520,
		"basemap_texture_textureIndex": 676, "basemap_texture_transform": 688,
		"normalmap_texture_textureIndex": 780, "metallic": 848, "roughness": 852,
	}
	declared := map[uint32]int{}
	for name, off := range at {
		declared[ShaderConstantHash(name)] = off
	}
	regs := make([]BeamConstantRegister, 57)
	set := func(off int, v float32) { regs[off/16][off%16/4] = v }
	setInt := func(off int, v int32) { set(off, math.Float32frombits(uint32(v))) }
	for k, v := range []float32{1.5, 0, 0} {
		set(100+4*k, v)
	}
	set(92, 1.1345)
	setInt(144, 25)
	set(176, 1)
	set(180, 0.75)
	set(224, 0.03) // size: the constant 0.03
	set(228, float32(1<<21))
	setInt(520, 2)
	for k, v := range []float32{1, 1, 0, 0} {
		set(688+4*k, v)
	}
	set(848, 0.4589)
	set(852, 0.671)
	g := BeamGenerator{Name: 0xb1c25ead, Shader: 0xf45bd0ca, Constants: regs,
		Textures: []uint32{0x970aaab6, 0x5462c967}, TextureRegisters: []int{676, 780}}
	m, err := ReadLitParticleMaterial(g, declared)
	if err != nil {
		t.Fatal(err)
	}
	if m.Ints["initialCount"] != 25 || m.Ints["stoppedBehavior"] != 2 {
		t.Errorf("ints %v", m.Ints)
	}
	if f := m.Floats["emitVelocity"]; len(f) != 3 || f[0] != 1.5 {
		t.Errorf("emitVelocity %v", f)
	}
	if f := m.Floats["particleLifetimeVar"]; len(f) != 1 || f[0] != 0.75 {
		t.Errorf("particleLifetimeVar %v", f)
	}
	if f := m.Floats["basemap_texture_transform"]; len(f) != 4 || f[0] != 1 {
		t.Errorf("basemap_texture_transform %v", f)
	}
	if v := m.Properties["size"]; v.Constant == nil || *v.Constant != 0.03 {
		t.Errorf("size %+v", v)
	}
	if f := m.Floats["roughness"]; len(f) != 1 || f[0] != 0.671 {
		t.Errorf("roughness %v", f)
	}
	if m.Textures["baseMap"] != 0x970aaab6 || m.Textures["normalMap"] != 0x5462c967 {
		t.Errorf("textures %v", m.Textures)
	}
	if !IsLitParticleTemplate(declared) || IsParticleTemplate(declared) || IsContrailTemplate(declared) {
		t.Error("the lit particle key fields alone are declared")
	}
	g.Shader = 0x12345678
	if _, err := ReadLitParticleMaterial(g, declared); err == nil {
		t.Error("a lit particle shader without traced programs was read")
	}
	delete(declared, ShaderConstantHash("stoppedBehavior"))
	g.Shader = 0xf45bd0ca
	if _, err := ReadLitParticleMaterial(g, declared); err == nil {
		t.Error("a shader without the lit particle key fields was read")
	}
}
