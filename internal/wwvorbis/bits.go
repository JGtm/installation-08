// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwvorbis

import "errors"

// errOutOfBits is the error of a read past the end of a bit reader's bytes.
var errOutOfBits = errors.New("wwvorbis: read past the end of the packet")

// bitReader reads a Vorbis bitstream: values packed least significant bit first, starting at the
// lowest bit of each byte. A read past the end sets a sticky error and returns zeros, so a parser
// checks the error once after a run of reads.
type bitReader struct {
	b   []byte
	pos uint64 // bits read
	err error
}

func newBitReader(b []byte) *bitReader { return &bitReader{b: b} }

// read returns the next n bits (n <= 32) as an unsigned value.
func (r *bitReader) read(n uint) uint32 {
	if end := uint64(len(r.b)) * 8; r.pos+uint64(n) > end {
		r.pos, r.err = end, errOutOfBits
		return 0
	}
	var v uint64
	for got := uint(0); got < n; {
		at := uint(r.pos & 7)
		took := min(8-at, n-got)
		v |= uint64(r.b[r.pos>>3]>>at&(1<<took-1)) << got
		got += took
		r.pos += uint64(took)
	}
	return uint32(v)
}

// bitsRead is the number of bits consumed so far.
func (r *bitReader) bitsRead() uint64 { return r.pos }

// bitWriter builds a Vorbis bitstream with the same packing as bitReader.
type bitWriter struct {
	b    []byte
	used uint // bits used in the last byte of b, 0 when it is full or b is empty
}

// write appends the low n bits (n <= 32) of v.
func (w *bitWriter) write(v uint32, n uint) {
	bits := uint64(v) & (1<<n - 1)
	for n > 0 {
		if w.used == 0 {
			w.b = append(w.b, 0)
		}
		took := min(8-w.used, n)
		w.b[len(w.b)-1] |= byte(bits << w.used)
		bits >>= took
		n -= took
		w.used = (w.used + took) & 7
	}
}

// writeBytes appends whole bytes at the current bit position: each byte's low bits fill the last
// byte, its high bits open the next one. Every audio packet passes here one bit past a byte
// boundary, so this is most of a repack's time.
func (w *bitWriter) writeBytes(p []byte) {
	if w.used == 0 {
		w.b = append(w.b, p...)
		return
	}
	at := len(w.b) - 1
	w.b = append(w.b, p...)
	carry := w.b[at]
	for i, c := range p {
		w.b[at+i] = carry | c<<w.used
		carry = c >> (8 - w.used)
	}
	w.b[len(w.b)-1] = carry
}

// bytes returns the stream, its last byte padded with zero bits.
func (w *bitWriter) bytes() []byte { return w.b }

// copyBits reads n bits from r, writes them to w and returns them.
func copyBits(r *bitReader, w *bitWriter, n uint) uint32 {
	v := r.read(n)
	w.write(v, n)
	return v
}

// ilog is the Vorbis ilog: the number of bits needed to hold v (0 for 0).
func ilog(v uint32) uint {
	n := uint(0)
	for ; v != 0; v >>= 1 {
		n++
	}
	return n
}
