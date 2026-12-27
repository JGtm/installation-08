// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

import (
	"bytes"
	"image"
	"image/png"
	"slices"
	"testing"
)

// The biggest image starts first whatever it packs to, equals keep their order, and one that cannot be
// read goes last.
func TestBiggestFirst(t *testing.T) {
	var bin bytes.Buffer
	var views []view
	add := func(data []byte) {
		views = append(views, view{off: int64(bin.Len()), n: int64(len(data))})
		bin.Write(data)
	}
	picture := func(side int, noise bool) []byte {
		img := image.NewNRGBA(image.Rect(0, 0, side, side))
		for i := range img.Pix {
			if img.Pix[i] = 255; noise {
				img.Pix[i] = uint8(i * i >> 3)
			}
		}
		var b bytes.Buffer
		if err := png.Encode(&b, img); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	add(picture(8, true))
	add([]byte("not an image"))
	add(picture(64, false)) // packs to less than the noisy ones
	add(picture(8, false))
	add(picture(32, true))
	jobs := make([]job, len(views))
	for i := range jobs {
		jobs[i] = job{image: i, view: i}
	}
	const head = 20 // the images do not start at the file's first byte
	file := bytes.NewReader(append(make([]byte, head), bin.Bytes()...))
	if got, want := biggestFirst(file, head, views, jobs), []int{2, 4, 0, 3, 1}; !slices.Equal(got, want) {
		t.Errorf("order %v, want %v", got, want)
	}
}
