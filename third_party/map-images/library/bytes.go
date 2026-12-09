// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's bytes.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"encoding/binary"
	"math"
)

// Little-endian readers over a tag's bytes. They panic on an out-of-range offset, like a slice
// index; callers bound their reads first.

func u16(b []byte, o int) uint16 { return binary.LittleEndian.Uint16(b[o:]) }
func u32(b []byte, o int) int    { return int(binary.LittleEndian.Uint32(b[o:])) }
func i32(b []byte, o int) int    { return int(int32(binary.LittleEndian.Uint32(b[o:]))) }
func u64(b []byte, o int) int    { return int(binary.LittleEndian.Uint64(b[o:])) }
func f32(b []byte, o int) float64 {
	return float64(math.Float32frombits(binary.LittleEndian.Uint32(b[o:])))
}
