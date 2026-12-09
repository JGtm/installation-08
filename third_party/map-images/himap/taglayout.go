// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/taglayout.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — taglayout.go: a tag layout written as data (fields with their sizes, nested
// blocks, references, enums and flags) and a walker that reads a live tag against it. A census
// reader built on it checks every block of the layout, not only the ones it needs: each block's
// size must be its record count times the layout's record size, and every tag block the tag's
// struct table holds must be one the layout accounts for.
package himap

import (
	"fmt"
	"strings"
)

// Field sizes of the tag format that a layout names (TagLayouts.cs: _field_reference_v2,
// _field_data_v2). A tag block field is tagBlockFieldSize (effects.go).
const (
	tagRefFieldSize  = 0x1c
	tagDataFieldSize = 0x18
	// structEntryBlock is the struct-table entry type of a tag block (0 is the root).
	structEntryBlock = 1
	// padFillByte is the byte the tag compiler writes into padding: every padding field of every
	// live `efge` that is not zero is this byte repeated (census_efge_gamefiles_test.go).
	padFillByte = 0xbc
	// dataRefEntrySize is the size of an entry of a tag's data reference table: +0x08 the data
	// block, +0x0c the owner block, +0x10 the field offset in the owner (donneesDuChamp).
	dataRefEntrySize = 0x14
)

// fieldKind is what the walker does with a field.
type fieldKind uint8

const (
	// kindValue is a named field the walker does not interpret.
	kindValue fieldKind = iota
	// kindBlank is a field the layout leaves unnamed or names as padding: a blind spot.
	kindBlank
	// kindRef is a tag reference (tagRefFieldSize bytes).
	kindRef
	// kindBlock is a tag block (tagBlockFieldSize bytes) holding records of Block.
	kindBlock
	// kindEnum is an integer whose values are tallied; Names, when not nil, names them.
	kindEnum
	// kindFlags is a bit field; Names names its low bits.
	kindFlags
	// kindData is a data reference (tagDataFieldSize bytes): the walker does not read it; the
	// table check (taglayout_tables.go) matches the tag's data references to these fields.
	kindData
)

// layoutField is one field of a record: its name, offset and size in the record, and its kind.
type layoutField struct {
	Name      string
	Off, Size int
	Kind      fieldKind
	Names     []string
	Block     *tagLayout
}

// tagLayout is one record type: its fields in order and its size, the sum of the field sizes.
type tagLayout struct {
	Name   string
	Size   int
	Fields []layoutField
}

// newLayout lays the fields of `parts` end to end, in order, and sums their sizes.
func newLayout(name string, parts ...[]layoutField) *tagLayout {
	l := &tagLayout{Name: name}
	for _, p := range parts {
		for _, f := range p {
			f.Off = l.Size
			l.Size += f.Size
			l.Fields = append(l.Fields, f)
		}
	}
	return l
}

// Field constructors for newLayout. A value whose name does not say what it is (unnamedField)
// is a blind spot, like a pad.
func fVal(name string, size int) []layoutField {
	if unnamedField(name) {
		return fPad(name, size)
	}
	return []layoutField{{Name: name, Size: size}}
}
func fPad(name string, size int) []layoutField {
	return []layoutField{{Name: name, Size: size, Kind: kindBlank}}
}
func fRef(name string) []layoutField {
	return []layoutField{{Name: name, Size: tagRefFieldSize, Kind: kindRef}}
}
func fBlock(l *tagLayout) []layoutField {
	return []layoutField{{Name: l.Name, Size: tagBlockFieldSize, Kind: kindBlock, Block: l}}
}
func fEnum(name string, size int, names []string) []layoutField {
	return []layoutField{{Name: name, Size: size, Kind: kindEnum, Names: names}}
}
func fFlags(name string, size int, names ...string) []layoutField {
	return []layoutField{{Name: name, Size: size, Kind: kindFlags, Names: names}}
}
func fData(name string) []layoutField {
	return []layoutField{{Name: name, Size: tagDataFieldSize, Kind: kindData}}
}

// Suffixes naming the blind spots of enum and flags fields.
const (
	blindEnumSuffix  = " (values past the named ones)"
	blindFlagsSuffix = " (bits past the named ones)"
)

// layoutRef is one tag reference found by the walk: its field path (Where: with record indices),
// target and stored group.
type layoutRef struct {
	Path  string
	Where string
	ID    uint32
	Group string
}

// layoutReading is what walking a tag against its layout found. Paths name fields from the root
// without record indices ("efge.Generators.material shader"); the entries of BadBlocks and
// Unclaimed carry indices, to name the record.
type layoutReading struct {
	// Records is the number of records read per block path (the root counts one).
	Records map[string]int
	// Refs is every tag reference, null ones included, in walk order.
	Refs []layoutRef
	// Enums tallies the values of each enum field: path -> value -> records.
	Enums map[string]map[int]int
	// Blind tallies, per blind spot (see blindSpots), the nonzero values found there: the field
	// read as a little-endian integer (its first 8 bytes), the bits past the named ones of a
	// flags field, the value of an enum past its names.
	Blind map[string]map[uint64]int
	// Fill counts, per blank field, the records where it holds padFillByte in every byte:
	// padding as the compiler writes it, not data, so not in Blind.
	Fill map[string]int
	// BadBlocks names each block whose size is not its count times the record size, or that has
	// records and no data; the walk does not descend into it.
	BadBlocks []string
	// Unclaimed names each struct-table tag block of a walked record that no layout field is at.
	Unclaimed []string
	// DataRefs counts the data references of the tag's table; DataClaimed those owned by a
	// walked block at a data field (kindData) of its layout. UnclaimedData names the others owned
	// by a walked block. A layout that declares its data fields with fVal leaves them unclaimed,
	// so only a census whose layout uses fData reads these.
	DataRefs, DataClaimed int
	UnclaimedData         []string
}

// layoutWalker carries one walk: the tag, the reading and the block fields the layout accounts
// for, by (owner data block, field offset in it).
type layoutWalker struct {
	ti      tagInfo
	out     layoutReading
	walked  map[int]bool
	claimed map[[2]int]bool
	// layouts is the record layout of each walked data block.
	layouts map[int]*tagLayout
}

// readLayout walks the tag `tag` against `root`. It fails only when the tag header does not
// parse or the root block is not root.Size bytes; every other misfit is recorded in the reading.
func readLayout(tag []byte, root *tagLayout) (layoutReading, error) {
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return layoutReading{}, err
	}
	rootIdx, err := ti.rootBlockIndex()
	if err != nil {
		return layoutReading{}, err
	}
	if _, size := ti.blockAbs(rootIdx); size != root.Size {
		return layoutReading{}, fmt.Errorf("%s root of %d bytes, %d expected", root.Name, size, root.Size)
	}
	w := &layoutWalker{ti: ti, walked: map[int]bool{}, claimed: map[[2]int]bool{}, layouts: map[int]*tagLayout{},
		out: layoutReading{Records: map[string]int{}, Enums: map[string]map[int]int{}, Blind: map[string]map[uint64]int{}, Fill: map[string]int{}}}
	w.walk(rootIdx, 1, root, root.Name, root.Name)
	w.checkClaimed()
	w.checkData()
	return w.out, nil
}

// checkData counts the data references of the tag and those that sit at a data field of their
// walked block's layout; it names each one owned by a walked block at any other offset.
func (w *layoutWalker) checkData() {
	ti := w.ti
	w.out.DataRefs = ti.dataRefs
	fields := map[*tagLayout]map[int]bool{}
	tab := ti.structTab + ti.structs*structEntrySize
	for i := 0; i < ti.dataRefs && tab+(i+1)*dataRefEntrySize <= len(ti.tag); i++ {
		e := tab + i*dataRefEntrySize
		blk, off := i32(ti.tag, e+12), u32(ti.tag, e+16)
		l := w.layouts[blk]
		if l == nil {
			continue
		}
		if fields[l] == nil {
			fields[l] = map[int]bool{}
			for _, f := range l.Fields {
				if f.Kind == kindData {
					fields[l][f.Off] = true
				}
			}
		}
		if l.Size > 0 && fields[l][off%l.Size] {
			w.out.DataClaimed++
		} else {
			w.out.UnclaimedData = append(w.out.UnclaimedData, fmt.Sprintf("%s: data reference at +%#x of data block %d", l.Name, off, blk))
		}
	}
}

// walk reads the n records of layout l in data block blk; path names the block without record
// indices, ipath with them.
func (w *layoutWalker) walk(blk, n int, l *tagLayout, path, ipath string) {
	w.walked[blk] = true
	w.layouts[blk] = l
	w.out.Records[path] += n
	abs, _ := w.ti.blockAbs(blk)
	for r := range n {
		rpath := fmt.Sprintf("%s[%d]", ipath, r)
		for _, f := range l.Fields {
			w.field(blk, r*l.Size, abs+r*l.Size, f, path+"."+f.Name, rpath+"."+f.Name)
		}
	}
}

// field reads field f of the record at byte recOff of block blk (absolute offset rec).
func (w *layoutWalker) field(blk, recOff, rec int, f layoutField, fpath, ipath string) {
	b := w.ti.tag[rec+f.Off : rec+f.Off+f.Size]
	switch f.Kind {
	case kindBlock:
		w.claimed[[2]int{blk, recOff + f.Off}] = true
		sub, n, err := childBlock(w.ti, blk, recOff+f.Off, f.Block.Size)
		if err != nil {
			w.out.BadBlocks = append(w.out.BadBlocks, fmt.Sprintf("%s: %v", ipath, err))
		} else if n > 0 {
			w.walk(sub, n, f.Block, fpath, ipath)
		}
	case kindRef:
		r := readTagRef(w.ti.tag, rec+f.Off)
		w.out.Refs = append(w.out.Refs, layoutRef{Path: fpath, Where: ipath, ID: r.ID, Group: r.Group})
	case kindBlank:
		if allBytes(b, padFillByte) {
			w.out.Fill[fpath]++
		} else {
			w.blind(fpath, littleUint(b[:min(len(b), 8)]))
		}
	case kindEnum:
		v := int(littleUint(b))
		if w.out.Enums[fpath] == nil {
			w.out.Enums[fpath] = map[int]int{}
		}
		w.out.Enums[fpath][v]++
		if f.Names != nil && v >= len(f.Names) {
			w.blind(fpath+blindEnumSuffix, uint64(v))
		}
	case kindFlags:
		w.blind(fpath+blindFlagsSuffix, littleUint(b)&flagsUnnamedMask(f))
	}
}

// blind tallies the value v of blind spot `path`, when it is nonzero.
func (w *layoutWalker) blind(path string, v uint64) {
	if v == 0 {
		return
	}
	if w.out.Blind[path] == nil {
		w.out.Blind[path] = map[uint64]int{}
	}
	w.out.Blind[path][v]++
}

// checkClaimed names every struct-table tag block owned by a walked data block at a field
// offset no layout field claimed.
func (w *layoutWalker) checkClaimed() {
	ti := w.ti
	for i := 0; i < ti.structs; i++ {
		e := ti.structTab + i*structEntrySize
		owner, off := i32(ti.tag, e+0x18), u32(ti.tag, e+0x1C)
		if u16(ti.tag, e+0x10) != structEntryBlock || !w.walked[owner] || w.claimed[[2]int{owner, off}] {
			continue
		}
		w.out.Unclaimed = append(w.out.Unclaimed, fmt.Sprintf("data block %d +%#x -> data block %d",
			owner, off, i32(ti.tag, e+0x14)))
	}
}

// blindSpots lists every blind spot of layout l, nested blocks included: its unnamed and padding
// fields, the values of its named enums past the last name, and the bits of its flags past the
// last named bit. Paths are those of layoutReading.Blind.
func blindSpots(l *tagLayout, path string) []string {
	var out []string
	for _, f := range l.Fields {
		p := path + "." + f.Name
		switch {
		case f.Kind == kindBlank:
			out = append(out, p)
		case f.Kind == kindEnum && f.Names != nil:
			out = append(out, p+blindEnumSuffix)
		case f.Kind == kindFlags && flagsUnnamedMask(f) != 0:
			out = append(out, p+blindFlagsSuffix)
		case f.Kind == kindBlock:
			out = append(out, blindSpots(f.Block, p)...)
		}
	}
	return out
}

// flagsUnnamedMask is the mask of the bits of flags field f that carry no name: every bit at or
// past len(f.Names), and every bit before it whose name is the empty string. The empty string is
// how a layout names a bit the data uses but that stays unnamed for lack of evidence, without
// losing the names of the bits past it (fFlags's Names is otherwise a plain positional list, so a
// later bit can only be named by filling every earlier one — "" fills a gap without claiming one).
func flagsUnnamedMask(f layoutField) uint64 {
	var mask uint64
	for bit := range f.Size * 8 {
		if bit >= len(f.Names) || f.Names[bit] == "" {
			mask |= 1 << uint(bit)
		}
	}
	return mask
}

// unnamedField reports a name that does not say what the field is: empty, or unknown/unused.
func unnamedField(name string) bool {
	n := strings.ToLower(strings.TrimSpace(name))
	return n == "" || strings.Contains(n, "unknown") || strings.Contains(n, "unused")
}

// fieldOff returns the offset of the field named `name` in l; it panics when l has none, which
// is a mistake in a transcribed layout, caught by the first read.
func (l *tagLayout) fieldOff(name string) int {
	for _, f := range l.Fields {
		if f.Name == name {
			return f.Off
		}
	}
	panic(fmt.Sprintf("layout %s has no field %q", l.Name, name))
}

// allBytes reports whether every byte of b is v.
func allBytes(b []byte, v byte) bool {
	for _, c := range b {
		if c != v {
			return false
		}
	}
	return true
}

// littleUint reads b (1 to 8 bytes) as a little-endian unsigned integer.
func littleUint(b []byte) uint64 {
	var v uint64
	for i := len(b) - 1; i >= 0; i-- {
		v = v<<8 | uint64(b[i])
	}
	return v
}
