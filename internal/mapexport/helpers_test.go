// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import "math"

// presque reports whether a and b are equal within the tolerance of the float32 layouts the
// tests build.
func presque(a, b float64) bool { return math.Abs(a-b) < 1e-5 }

// bboxStride is the size of one `BoundingBoxBlock` record of a `rtgo` or `mode` tag, which the
// synthetic tags of the tests lay out.
const bboxStride = 84

// perMeshStride is the size of one `Per Mesh Data` record of a `rtgo`; quantMax is the full range
// of the 16-bit vertex quantization. The research probes read raw buffers with them.
const (
	perMeshStride = 144
	quantMax      = 65535.0
)
