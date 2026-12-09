// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/shaders_dxil.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — shaders_dxil.go: what a DXIL program's module-level metadata says about it, read
// straight from its LLVM bitcode: the shader model kind (`!dx.shaderModel`, "cs", "ps"...), the
// entry point name (`!dx.entryPoints`) and the names of its constant buffers (`!dx.resources`,
// third list). The game's containers carry no RDEF chunk; their STAT chunk is the same program with
// its reflection metadata kept, and this is the only place the constant buffer names live.
//
// FORMATS (public): the DXIL program header and bitcode header (DirectX Shader Compiler,
// include/dxc/DxilContainer/DxilContainer.h: u32 program version, u32 size in dwords, then "DXIL",
// u32 DXIL version, u32 bitcode offset from that header, u32 bitcode size); the LLVM bitstream
// container (llvm.org/docs/BitCodeFormat.html: abbreviations, BLOCKINFO, VBR fields, char6, blobs);
// LLVM 3.7's metadata records, which DXC writes (lib/Bitcode/Reader/BitcodeReader.cpp of that
// release: METADATA_STRING 1, NODE 3, NAME 4, KIND 6, NAMED_NODE 10; every record from 1 to 32
// except NAME, KIND, NAMED_NODE and ATTACHMENT takes the next metadata number, and a node's
// operands are numbers plus one, 0 for null). The DXIL resource lists are DXC's
// (DxilMetadataHelper.cpp: a constant buffer record is {id, global, name, space, lower bound,
// range, size, extra}).
//
// The reader decodes the module block's own records only as far as it needs: it enters BLOCKINFO,
// the module block and its metadata blocks, and skips every other block (types, constants,
// functions) by its declared length, so a program costs its metadata, not its code.
package himap

import (
	"errors"
	"fmt"
)

// Constants of the DXIL and LLVM bitcode headers.
const (
	dxilMagic         = 0x4c495844 // "DXIL"
	bitcodeMagic      = 0xdec04342 // "BC" 0xC0DE
	bitcodeWrapper    = 0x0b17c0de
	dxilOffBitcodeHdr = 8
)

// LLVM bitstream constants (BitCodeFormat.html, llvm/Bitcode/BitCodes.h, LLVMBitCodes.h of 3.7).
const (
	bcEndBlock      = 0
	bcEnterSubblock = 1
	bcDefineAbbrev  = 2
	bcUnabbrev      = 3
	bcBlockInfo     = 0
	bcModuleBlock   = 8
	bcMetadataBlock = 15
	bcSetBID        = 1
	mdString        = 1
	mdNode          = 3
	mdName          = 4
	mdDistinctNode  = 5
	mdKind          = 6
	mdNamedNode     = 10
	mdAttachment    = 11
	mdLastKnown     = 32
	// bcMaxOps bounds a record's operand count, against a misread length.
	bcMaxOps = 1 << 20
)

// errBitcodeEnd is a read past the end of the bitcode.
var errBitcodeEnd = errors.New("read past the end of the bitcode")

// bitReader reads an LLVM bitstream: bits in little-endian order, least significant first.
type bitReader struct {
	b   []byte
	pos int
}

// read returns the next n bits (n <= 64).
func (r *bitReader) read(n int) (uint64, error) {
	if n == 0 {
		return 0, nil
	}
	if r.pos+n > len(r.b)*8 {
		return 0, errBitcodeEnd
	}
	var v uint64
	for got := 0; got < n; {
		bit := r.pos & 7
		take := min(8-bit, n-got)
		v |= uint64(r.b[r.pos>>3]>>bit&(1<<take-1)) << got
		got += take
		r.pos += take
	}
	return v, nil
}

// vbr returns the next variable-width integer of n-bit pieces.
func (r *bitReader) vbr(n int) (uint64, error) {
	var v uint64
	hi := uint64(1) << (n - 1)
	for shift := 0; shift < 64; shift += n - 1 {
		piece, err := r.read(n)
		if err != nil {
			return 0, err
		}
		v |= (piece &^ hi) << shift
		if piece&hi == 0 {
			return v, nil
		}
	}
	return 0, fmt.Errorf("VBR%d longer than 64 bits", n)
}

// align32 moves to the next 32-bit boundary.
func (r *bitReader) align32() { r.pos = (r.pos + 31) &^ 31 }

// bcAbbrevOp is one operand of an abbreviation: a literal, or an encoding (1 fixed, 2 VBR, 3 array,
// 4 char6, 5 blob) with its width.
type bcAbbrevOp struct {
	literal bool
	value   uint64
	enc     uint64
	width   int
}

// bcAbbrev is an abbreviation: its operands in order.
type bcAbbrev []bcAbbrevOp

// bcRecord is one decoded record: its code and operands (a blob's bytes as operands).
type bcRecord struct {
	code uint64
	ops  []uint64
}

// bcStream is one walk of a bitcode: the reader, the BLOCKINFO abbreviations per block id, and the
// handler of the records of the blocks it enters.
type bcStream struct {
	r      bitReader
	info   map[uint64][]bcAbbrev
	record func(block uint64, rec bcRecord) error
}

// readAbbrevDef reads a DEFINE_ABBREV body.
func (s *bcStream) readAbbrevDef() (bcAbbrev, error) {
	n, err := s.r.vbr(5)
	if err != nil {
		return nil, err
	}
	var a bcAbbrev
	for range n {
		lit, err := s.r.read(1)
		if err != nil {
			return nil, err
		}
		var op bcAbbrevOp
		if lit == 1 {
			op.literal = true
			op.value, err = s.r.vbr(8)
		} else if op.enc, err = s.r.read(3); err == nil && (op.enc == 1 || op.enc == 2) {
			var w uint64
			w, err = s.r.vbr(5)
			op.width = int(w)
			if w == 0 {
				op = bcAbbrevOp{literal: true}
			}
		}
		if err != nil {
			return nil, err
		}
		a = append(a, op)
	}
	return a, nil
}

// readScalar reads one non-array, non-blob operand of encoding op.
func (s *bcStream) readScalar(op bcAbbrevOp) (uint64, error) {
	switch {
	case op.literal:
		return op.value, nil
	case op.enc == 1:
		return s.r.read(op.width)
	case op.enc == 2:
		return s.r.vbr(op.width)
	case op.enc == 4:
		v, err := s.r.read(6)
		return uint64(char6(v)), err
	}
	return 0, fmt.Errorf("abbreviation encoding %d as a scalar", op.enc)
}

// char6 maps a char6 value to its character.
func char6(v uint64) byte {
	switch {
	case v < 26:
		return byte('a' + v)
	case v < 52:
		return byte('A' + v - 26)
	case v < 62:
		return byte('0' + v - 52)
	case v == 62:
		return '.'
	}
	return '_'
}

// readAbbreviated reads a record through abbreviation a: its first value is the code.
func (s *bcStream) readAbbreviated(a bcAbbrev) (bcRecord, error) {
	var vals []uint64
	for i := 0; i < len(a); i++ {
		op := a[i]
		switch {
		case !op.literal && op.enc == 3:
			if i+1 >= len(a) {
				return bcRecord{}, fmt.Errorf("array without an element encoding")
			}
			n, err := s.r.vbr(6)
			if err != nil || n > bcMaxOps {
				return bcRecord{}, fmt.Errorf("array of %d: %v", n, err)
			}
			i++
			for range n {
				v, err := s.readScalar(a[i])
				if err != nil {
					return bcRecord{}, err
				}
				vals = append(vals, v)
			}
		case !op.literal && op.enc == 5:
			n, err := s.r.vbr(6)
			if err != nil || n > bcMaxOps {
				return bcRecord{}, fmt.Errorf("blob of %d: %v", n, err)
			}
			s.r.align32()
			for range n {
				v, err := s.r.read(8)
				if err != nil {
					return bcRecord{}, err
				}
				vals = append(vals, v)
			}
			s.r.align32()
		default:
			v, err := s.readScalar(op)
			if err != nil {
				return bcRecord{}, err
			}
			vals = append(vals, v)
		}
	}
	if len(vals) == 0 {
		return bcRecord{}, fmt.Errorf("abbreviated record without a code")
	}
	return bcRecord{code: vals[0], ops: vals[1:]}, nil
}

// readUnabbreviated reads an UNABBREV_RECORD body.
func (s *bcStream) readUnabbreviated() (bcRecord, error) {
	code, err := s.r.vbr(6)
	if err != nil {
		return bcRecord{}, err
	}
	n, err := s.r.vbr(6)
	if err != nil || n > bcMaxOps {
		return bcRecord{}, fmt.Errorf("record of %d operands: %v", n, err)
	}
	ops := make([]uint64, n)
	for i := range ops {
		if ops[i], err = s.r.vbr(6); err != nil {
			return bcRecord{}, err
		}
	}
	return bcRecord{code: code, ops: ops}, nil
}

// enterBlock reads an ENTER_SUBBLOCK header, then walks the block (BLOCKINFO, the module and
// metadata blocks) or skips it by its declared length (every other block).
func (s *bcStream) enterBlock() error {
	id, err := s.r.vbr(8)
	if err != nil {
		return err
	}
	width, err := s.r.vbr(4)
	if err != nil {
		return err
	}
	s.r.align32()
	words, err := s.r.read(32)
	if err != nil {
		return err
	}
	end := s.r.pos + int(words)*32
	if end > len(s.r.b)*8 {
		return fmt.Errorf("block %d of %d words past the end", id, words)
	}
	if id != bcBlockInfo && id != bcModuleBlock && id != bcMetadataBlock {
		s.r.pos = end
		return nil
	}
	return s.walkBlock(id, int(width))
}

// walkBlock reads the entries of block `id` (abbreviation width `width`) up to its END_BLOCK,
// handing each record to s.record (BLOCKINFO records are kept for the abbreviations instead).
func (s *bcStream) walkBlock(id uint64, width int) error {
	abbrevs := append([]bcAbbrev(nil), s.info[id]...)
	infoTarget := uint64(0)
	for {
		a, err := s.r.read(width)
		if err != nil {
			return err
		}
		var rec bcRecord
		switch a {
		case bcEndBlock:
			s.r.align32()
			return nil
		case bcEnterSubblock:
			if err := s.enterBlock(); err != nil {
				return err
			}
			continue
		case bcDefineAbbrev:
			def, err := s.readAbbrevDef()
			if err != nil {
				return err
			}
			if id == bcBlockInfo {
				s.info[infoTarget] = append(s.info[infoTarget], def)
			} else {
				abbrevs = append(abbrevs, def)
			}
			continue
		case bcUnabbrev:
			rec, err = s.readUnabbreviated()
		default:
			if int(a-4) >= len(abbrevs) {
				return fmt.Errorf("abbreviation %d of %d in block %d", a, len(abbrevs), id)
			}
			rec, err = s.readAbbreviated(abbrevs[a-4])
		}
		if err != nil {
			return err
		}
		if id == bcBlockInfo {
			if rec.code == bcSetBID && len(rec.ops) > 0 {
				infoTarget = rec.ops[0]
			}
		} else if err := s.record(id, rec); err != nil {
			return err
		}
	}
}

// dxilModuleInfo is what a program's module-level metadata says: the shader model kind ("cs",
// "ps", "lib"...), the entry point name and the constant buffer names, in resource-list order.
type dxilModuleInfo struct {
	ShaderKind string
	Entry      string
	CBuffers   []string
}

// mdTable is the module-level metadata of a program: each numbered record and each named node.
type mdTable struct {
	items []bcRecord
	named map[string][]uint64
	name  string
}

// add folds one metadata record into the table.
func (t *mdTable) add(rec bcRecord) error {
	switch rec.code {
	case mdName:
		t.name = opsString(rec.ops)
	case mdNamedNode:
		t.named[t.name] = rec.ops
	case mdKind, mdAttachment:
	default:
		if rec.code < 1 || rec.code > mdLastKnown {
			return fmt.Errorf("metadata record code %d", rec.code)
		}
		t.items = append(t.items, rec)
	}
	return nil
}

// opsString renders operands holding characters as a string.
func opsString(ops []uint64) string {
	b := make([]byte, len(ops))
	for i, v := range ops {
		b[i] = byte(v)
	}
	return string(b)
}

// node returns the operands of metadata number n when it is a node (plain or distinct), nil
// otherwise.
func (t *mdTable) node(n uint64) []uint64 {
	if n >= uint64(len(t.items)) || (t.items[n].code != mdNode && t.items[n].code != mdDistinctNode) {
		return nil
	}
	return t.items[n].ops
}

// str returns metadata number n when it is a string, "" otherwise.
func (t *mdTable) str(n uint64) string {
	if n >= uint64(len(t.items)) || t.items[n].code != mdString {
		return ""
	}
	return opsString(t.items[n].ops)
}

// operand returns the metadata number of operand i of a node (operands are numbers plus one; ok is
// false for null or a missing operand).
func operand(ops []uint64, i int) (uint64, bool) {
	if i >= len(ops) || ops[i] == 0 {
		return 0, false
	}
	return ops[i] - 1, true
}

// readDxilModuleInfo reads the module-level metadata of the DXIL program `prog` (a DXIL or STAT
// chunk's data: program header, bitcode header, bitcode).
func readDxilModuleInfo(prog []byte) (dxilModuleInfo, error) {
	t, err := readDxilMetadata(prog)
	if err != nil {
		return dxilModuleInfo{}, err
	}
	return t.moduleInfo(), nil
}

// readDxilMetadata reads the module-level metadata table of the DXIL program `prog` (a DXIL or STAT
// chunk's data: program header, bitcode header, bitcode).
func readDxilMetadata(prog []byte) (*mdTable, error) {
	h := dxilOffBitcodeHdr
	if len(prog) < h+16 || u32(prog, h) != dxilMagic {
		return nil, fmt.Errorf("no DXIL bitcode header")
	}
	off, size := h+u32(prog, h+8), u32(prog, h+12)
	if off+size > len(prog) || size < 8 {
		return nil, fmt.Errorf("bitcode of %d bytes at %#x past the program's end", size, off)
	}
	bc := prog[off : off+size]
	if u32(bc, 0) == bitcodeWrapper && len(bc) >= 20 {
		wo, ws := u32(bc, 8), u32(bc, 12)
		if wo+ws > len(bc) {
			return nil, fmt.Errorf("bitcode wrapper past the program's end")
		}
		bc = bc[wo : wo+ws]
	}
	if len(bc) < 4 || uint32(u32(bc, 0)) != bitcodeMagic {
		return nil, fmt.Errorf("no bitcode magic")
	}
	t := &mdTable{named: map[string][]uint64{}}
	s := &bcStream{r: bitReader{b: bc, pos: 32}, info: map[uint64][]bcAbbrev{},
		record: func(block uint64, rec bcRecord) error {
			if block == bcMetadataBlock {
				return t.add(rec)
			}
			return nil
		}}
	for s.r.pos+2 <= len(bc)*8 {
		a, err := s.r.read(2)
		if err != nil || a != bcEnterSubblock {
			break // the top level ends with padding
		}
		if err := s.enterBlock(); err != nil {
			return nil, err
		}
	}
	return t, nil
}

// strings returns every metadata string of the table, in record order (the names the program's
// reflection keeps: resource, structure and field names among them).
func (t *mdTable) strings() []string {
	var out []string
	for _, rec := range t.items {
		if rec.code == mdString {
			out = append(out, opsString(rec.ops))
		}
	}
	return out
}

// moduleInfo reads the shader model kind, the entry point name and the constant buffer names from
// the named nodes dx.shaderModel, dx.entryPoints and dx.resources.
func (t *mdTable) moduleInfo() dxilModuleInfo {
	var out dxilModuleInfo
	if sm := t.named["dx.shaderModel"]; len(sm) > 0 {
		if n, ok := operand(t.node(sm[0]), 0); ok {
			out.ShaderKind = t.str(n)
		}
	}
	if ep := t.named["dx.entryPoints"]; len(ep) > 0 {
		if n, ok := operand(t.node(ep[0]), 1); ok {
			out.Entry = t.str(n)
		}
	}
	res := t.named["dx.resources"]
	if len(res) == 0 {
		return out
	}
	cbs, ok := operand(t.node(res[0]), 2)
	if !ok {
		return out
	}
	for i := range t.node(cbs) {
		if e, ok := operand(t.node(cbs), i); ok {
			if n, ok := operand(t.node(e), 2); ok {
				out.CBuffers = append(out.CBuffers, t.str(n))
			}
		}
	}
	return out
}
