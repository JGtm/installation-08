package library

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library 795d7b6.

import (
	"encoding/binary"
	"strings"
	"testing"
)

// Synthetic `efge` tags for the beam reader: block 0 the root (0x50), block 1 one generator
// (0x148) with two material parameters (0xa0 each) and a postprocess definition (0x9c) in block
// 3 with two textures (0x38 each), one material constant register and two alternate registers.

// synthBeam builds the synthetic tag; countParams sets the material parameter block's count.
func synthBeam(countParams int) []byte {
	root := make([]byte, beamRootSize)
	binary.LittleEndian.PutUint32(root[beamOffFlags:], 0x8000)
	putF32(root, beamOffCamera, 50)
	putF32(root, beamOffCamera+4, 200)
	putBlockCount(root, beamOffGenerators, 1)

	gen := make([]byte, beamGenSize)
	binary.LittleEndian.PutUint32(gen[beamGenOffName:], 0x41414141)
	putTagRef(gen, beamGenOffShader, 0x11, "shdv")
	putF32(gen, beamGenOffRadius, 3)
	binary.LittleEndian.PutUint32(gen[beamGenOffMaxIn:], 64)
	putF32(gen, beamGenOffMaxLife, 2.5)
	binary.LittleEndian.PutUint32(gen[beamGenOffMaxVer:], 8)
	gen[beamGenOffBlend] = 1
	putBlockCount(gen, beamGenOffParams, countParams)

	params := make([]byte, 2*beamParamSize)
	binary.LittleEndian.PutUint32(params[beamParamOffName:], 0x42424242)
	params[beamParamOffType] = 4
	putF32(params, beamParamOffColor, 1)
	putF32(params, beamParamOffColor+4, 2)
	putF32(params, beamParamOffColor+8, 3)
	putF32(params, beamParamOffColor+12, 4)
	binary.LittleEndian.PutUint16(params[beamParamOffRegOff:], 8)
	binary.LittleEndian.PutUint16(params[beamParamOffRegSz:], 16)
	params[beamParamOffPFlags] = 1

	binary.LittleEndian.PutUint32(params[beamParamSize+beamParamOffName:], 0x43434343)
	params[beamParamSize+beamParamOffType] = 0
	putTagRef(params, beamParamSize+beamParamOffBitmap, 0x22, "bitmap")

	post := make([]byte, beamPostSize)
	putBlockCount(post, beamPostOffTex, 2)
	putBlockCount(post, beamPostOffConst, 1)
	putBlockCount(post, beamPostOffAltConst, 2)

	tex := make([]byte, 2*beamTexSize)
	putTagRef(tex, beamTexOffBitmap, 0x33, "bitmap")
	binary.LittleEndian.PutUint16(tex[beamTexOffRegister:], 0x15c)

	consts := make([]byte, beamConstSize)
	putF32(consts, 0, 1)
	putF32(consts, 4, 2)
	putF32(consts, 8, 3)
	putF32(consts, 12, 4)

	altConsts := make([]byte, 2*beamConstSize)
	putF32(altConsts, 0, -1)
	putF32(altConsts, beamConstSize+4, 9)

	return synthTag([][]byte{root, gen, params, post, tex, consts, altConsts},
		synthStruct{typ: 1, target: 1, parent: 0, field: beamOffGenerators},
		synthStruct{typ: 1, target: 2, parent: 1, field: beamGenOffParams},
		synthStruct{typ: 1, target: 3, parent: 1, field: beamGenOffPost},
		synthStruct{typ: 1, target: 4, parent: 3, field: beamPostOffTex},
		synthStruct{typ: 1, target: 5, parent: 3, field: beamPostOffConst},
		synthStruct{typ: 1, target: 6, parent: 3, field: beamPostOffAltConst},
	)
}

func TestReadBeamSystem(t *testing.T) {
	s, err := ReadBeamSystem(0x99, synthBeam(2))
	if err != nil {
		t.Fatal(err)
	}
	wantRange := [2]float32{50, 200}
	if s.Flags != 0x8000 || s.CameraRange != wantRange {
		t.Fatalf("root flags %08x camera %v", s.Flags, s.CameraRange)
	}
	if len(s.Generators) != 1 {
		t.Fatalf("generators %d", len(s.Generators))
	}
	g := s.Generators[0]
	if g.Name != 0x41414141 || g.Shader != 0x11 || g.ShaderGroup != "shdv" || g.BoundingRadius != 3 {
		t.Fatalf("generator name %08x shader %08x %q radius %g", g.Name, g.Shader, g.ShaderGroup, g.BoundingRadius)
	}
	if g.MaxInstances != 64 || g.MaxLifetime != 2.5 || g.MaxVertices != 8 || g.AlphaBlend != 1 {
		t.Fatalf("generator max %d/%v/%d blend %d", g.MaxInstances, g.MaxLifetime, g.MaxVertices, g.AlphaBlend)
	}
	if len(g.Parameters) != 2 {
		t.Fatalf("parameters %d", len(g.Parameters))
	}
	c := g.Parameters[0]
	wantColor := [4]float32{1, 2, 3, 4}
	if c.Name != 0x42424242 || c.Type != 4 || c.Color != wantColor ||
		c.RegisterOff != 8 || c.RegisterSz != 16 || c.Flags != 1 {
		t.Fatalf("parameter 0 %+v", c)
	}
	if b := g.Parameters[1]; b.Name != 0x43434343 || b.Type != 0 || b.Bitmap != 0x22 {
		t.Fatalf("parameter 1 %+v", b)
	}
	if len(g.Textures) != 1 || g.Textures[0] != 0x33 || len(g.TextureRegisters) != 1 || g.TextureRegisters[0] != 0x15c {
		t.Fatalf("textures %v at registers %v", g.Textures, g.TextureRegisters)
	}
	wantConst := BeamConstantRegister{1, 2, 3, 4}
	if len(g.Constants) != 1 || g.Constants[0] != wantConst {
		t.Fatalf("constants %v", g.Constants)
	}
	if len(g.AlternateConsts) != 2 || g.AlternateConsts[0][0] != -1 || g.AlternateConsts[1][1] != 9 {
		t.Fatalf("alternate constants %v", g.AlternateConsts)
	}
}

func TestReadBeamSystemWrongRoot(t *testing.T) {
	root := make([]byte, beamRootSize+4) // the measured root is 0x50
	putBlockCount(root, beamOffGenerators, 1)
	b := synthTag([][]byte{root, make([]byte, beamGenSize)},
		synthStruct{typ: 1, target: 1, parent: 0, field: beamOffGenerators})
	if _, err := ReadBeamSystem(0x99, b); err == nil {
		t.Fatal("expected an error for a root of the wrong size")
	}
}

func TestReadBeamSystemBadParameterBlock(t *testing.T) {
	if _, err := ReadBeamSystem(0x99, synthBeam(3)); err == nil {
		t.Fatal("expected an error for a parameter block of the wrong size")
	}
}

// TestBeamParameterRole: the role is the shader's $Globals field the parameter feeds, looked up by
// the parameter name's StringID; a name no beam shader carries has no role.
func TestBeamParameterRole(t *testing.T) {
	for _, tc := range []struct {
		name string
		want string
	}{
		{"segmentWidth", "ribbon width"},
		{"segmentRotationRate", "twist rate"},
		{"displacementStrength", "displacement strength"},
		{"baseMap_texture_transform", "UV transform"},
		{"baseMapAnimRate", "scroll speed"},
		{"intensity", "HDR intensity"},
	} {
		if got := (BeamParameter{Name: HashName(tc.name)}).Role(); !strings.Contains(got, tc.want) {
			t.Errorf("%q role %q", tc.name, got)
		}
	}
	if got := (BeamParameter{Name: HashName("not_a_beam_parameter")}).Role(); got != "" {
		t.Errorf("unknown name role %q", got)
	}
}
