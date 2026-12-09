// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package emblems

// Ported from the Library: P:\software\infinite-library\emblem_raster.go (RenderVectorArtRect,
// the sample grid, linearToSRGB8).
//
// Every layer is an opaque fill in one palette color, drawn over the layers before it. The
// raster is supersampled: each pixel holds samples x samples samples, each sample takes the slot
// of the last triangle that covers its center, and a pixel's color is the mean of its covered
// samples' linear colors, its alpha the covered fraction. Painting slots per sample (rather than
// blending triangle by triangle) leaves no seam where two triangles of a layer share an edge.

import (
	"fmt"
	"image"
	"image/color"
	"math"
)

// samples is the side of a pixel's sample grid (16 samples per pixel).
const samples = 4

// noSlot marks a sample no triangle covers.
const noSlot = 0xff

// noColor is the color of an empty palette slot: a triangle painted with it is not drawn.
var noColor = [3]float32{float32(math.NaN()), float32(math.NaN()), float32(math.NaN())}

// hasColor reports whether colors gives slot a color.
func hasColor(colors [][3]float32, slot int) bool {
	return slot >= 0 && slot < len(colors) && !math.IsNaN(float64(colors[slot][0]))
}

// renderRect rasterizes the art in a w x h image with a transparent background: the art's x runs
// 0..1 across the width and its y 0..1 down the height. colors gives each slot's linear RGB; a
// triangle whose slot has no color is not drawn.
func renderRect(art *vectorArt, colors [][3]float32, w, h int) (*image.NRGBA, error) {
	if w <= 0 || h <= 0 {
		return nil, fmt.Errorf("emblems: image size %dx%d", w, h)
	}
	if len(colors) >= noSlot {
		return nil, fmt.Errorf("emblems: %d palette slots, at most %d", len(colors), noSlot-1)
	}
	g := sampleGrid{w: w * samples, h: h * samples}
	g.s = make([]uint8, g.w*g.h)
	for i := range g.s {
		g.s[i] = noSlot
	}
	for _, l := range art.layers {
		for t := 0; t < l.indexCount/3; t++ {
			tri := art.triangle(l, t)
			if !hasColor(colors, tri[0].slot) {
				continue
			}
			g.fillTriangle(tri, float32(g.w), float32(g.h), uint8(tri[0].slot))
		}
	}
	return g.resolve(w, h, colors), nil
}

// sampleGrid is the supersampled raster: w x h samples, each a palette slot or noSlot.
type sampleGrid struct {
	s    []uint8
	w, h int
}

// fillTriangle writes slot to every sample whose center lies inside the triangle (edges
// included), whatever its winding. x is scaled by sx and y by sy into sample units.
func (g sampleGrid) fillTriangle(tri [3]vectorVertex, sx, sy float32, slot uint8) {
	x0, y0 := float64(tri[0].x*sx), float64(tri[0].y*sy)
	x1, y1 := float64(tri[1].x*sx), float64(tri[1].y*sy)
	x2, y2 := float64(tri[2].x*sx), float64(tri[2].y*sy)
	area := (x1-x0)*(y2-y0) - (x2-x0)*(y1-y0)
	if area == 0 || math.IsNaN(area) {
		return
	}
	if area < 0 {
		x1, y1, x2, y2 = x2, y2, x1, y1
	}
	minX := max(0, int(math.Floor(min(x0, x1, x2))))
	maxX := min(g.w-1, int(math.Ceil(max(x0, x1, x2))))
	minY := max(0, int(math.Floor(min(y0, y1, y2))))
	maxY := min(g.h-1, int(math.Ceil(max(y0, y1, y2))))
	for sy := minY; sy <= maxY; sy++ {
		py := float64(sy) + 0.5
		row := g.s[sy*g.w:]
		for sx := minX; sx <= maxX; sx++ {
			px := float64(sx) + 0.5
			if edge(x0, y0, x1, y1, px, py) >= 0 && edge(x1, y1, x2, y2, px, py) >= 0 && edge(x2, y2, x0, y0, px, py) >= 0 {
				row[sx] = slot
			}
		}
	}
}

// edge is the signed area of (a, b, p).
func edge(ax, ay, bx, by, px, py float64) float64 {
	return (bx-ax)*(py-ay) - (by-ay)*(px-ax)
}

// resolve averages each pixel over its samples: the mean linear color of the covered ones,
// encoded sRGB, and the covered fraction as alpha.
func (g sampleGrid) resolve(w, h int, colors [][3]float32) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var sum [3]float32
			n := 0
			for sy := 0; sy < samples; sy++ {
				row := g.s[(y*samples+sy)*g.w+x*samples:]
				for sx := 0; sx < samples; sx++ {
					if s := row[sx]; s != noSlot {
						c := colors[s]
						sum[0], sum[1], sum[2] = sum[0]+c[0], sum[1]+c[1], sum[2]+c[2]
						n++
					}
				}
			}
			if n == 0 {
				continue
			}
			inv := 1 / float32(n)
			img.SetNRGBA(x, y, color.NRGBA{
				R: linearToSRGB8(sum[0] * inv), G: linearToSRGB8(sum[1] * inv), B: linearToSRGB8(sum[2] * inv),
				A: uint8((n*255 + samples*samples/2) / (samples * samples)),
			})
		}
	}
	return img
}

// linearToSRGB8 encodes a linear channel (clamped to 0..1) as an 8-bit sRGB value.
func linearToSRGB8(v float32) uint8 {
	c := math.Max(0, math.Min(1, float64(v)))
	if c <= 0.0031308 {
		c *= 12.92
	} else {
		c = 1.055*math.Pow(c, 1/2.4) - 0.055
	}
	return uint8(math.Round(c * 255))
}

// hexSRGB is a linear RGB as "#rrggbb" sRGB.
func hexSRGB(c [3]float32) string {
	return fmt.Sprintf("#%02x%02x%02x", linearToSRGB8(c[0]), linearToSRGB8(c[1]), linearToSRGB8(c[2]))
}
