// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import (
	"encoding/binary"
	"math"
)

// Little-endian readers for the tag bytes the export reads. They return the width a layout
// offset is written with in this package (an int for a 32-bit integer, a float64 for a float),
// the same as the unexported readers of github.com/JGtm/halo-infinite-map-images/himap, which
// the brick does not publish.

func u16(b []byte, o int) uint16 { return binary.LittleEndian.Uint16(b[o:]) }
func u32(b []byte, o int) int    { return int(binary.LittleEndian.Uint32(b[o:])) }
func i32(b []byte, o int) int    { return int(int32(binary.LittleEndian.Uint32(b[o:]))) }

func f32(b []byte, o int) float64 {
	return float64(math.Float32frombits(binary.LittleEndian.Uint32(b[o:])))
}

// f32Brut reads a float without widening it.
func f32Brut(b []byte, o int) float32 {
	return math.Float32frombits(binary.LittleEndian.Uint32(b[o:]))
}
