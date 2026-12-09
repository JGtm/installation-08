// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// progress.go gives a map or variant build the fraction and stage the job runner shows in
// its state snapshot. The build reads the runner's reporter from its context
// (meshjobs.ProgressFromContext); a build that runs out of band (the standalone CLI) gets
// nil and reports nothing.
//
// The stage fractions are bounds, set from measured build times (KTX2 builds spend most of
// their time in geometry and in the texture compression that follows the writer, PNG builds
// in geometry alone): the bar jumps to a stage's lower bound when the stage starts, and the
// texture stage fills its span as images are compressed (texcompress counts them). The
// runner sets the fraction to 1 only when the file is written and the build succeeded, so
// the reported fraction here never reaches 1 on its own and never goes backwards (the
// runner moves it only forward).

package mapmesh

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

// The stage bounds. geometry starts at 0; each name is the fraction reported when that
// stage starts, and the stage fills the span up to the next one (textures up to its upper
// bound, through the compressed-image count). Measured on the smallest installed Forge
// canvas (a Blank-canvas map, 730 triangles, 5 textures: geometry 271 ms, lighting 1 ms,
// GLB write ~300 ms, KTX2 compression 734 ms of a 1.3 s build) — on small maps the KTX2
// pass is most of the build and geometry a fifth of it; larger maps spend more in geometry
// than this sample, so the KTX2 writing span is left wide enough for that.
const (
	ktx2Lighting    = 0.20 // geometry is done, lighting starts (KTX2 build)
	ktx2Writing     = 0.22 // the GLB (PNG/JPEG) is written, the KTX2 pass starts at ktx2Textures
	ktx2Textures    = 0.30
	ktx2TexturesEnd = 0.96 // all images compressed; the runner sets 1 on success

	pngLighting = 0.45
	pngWriting  = 0.48 // the file is being written; the runner sets 1 on success

	// The geometry pass (geocompress) follows the writer and the KTX2 pass: about a second for
	// Streets' 600 MB of geometry, a sliver of either build.
	ktx2Compress = ktx2TexturesEnd
	pngCompress  = 0.9
)

// progress is one build's progress reporting: the runner's reporter (nil reports nothing),
// whether the written GLB gets its KTX2 pass (which shapes the stage bounds), and the clock
// that logs each stage's duration (nil logs nothing).
type progress struct {
	rep   meshjobs.ProgressReporter
	ktx2  bool
	clock *stageClock
}

// progressOf reads the runner's reporter of the build running under ctx.
func progressOf(ctx context.Context, ktx2 bool) progress {
	return progress{rep: meshjobs.ProgressFromContext(ctx), ktx2: ktx2}
}

// timed returns p with a stage clock that logs the stages of the build of map `key`.
func (p progress) timed(ctx context.Context, key string) progress {
	p.clock = &stageClock{ctx: ctx, key: key, start: time.Now()}
	return p
}

// stageClock logs one line per build stage with its duration ("build stage"), and one line
// for the whole build ("build timed") naming every stage's share, so a slow build says where
// its time went.
type stageClock struct {
	ctx   context.Context
	key   string
	start time.Time
	cur   Step
	since time.Time
	done  []string
}

// enter ends the current stage (logging it) and starts `s`.
func (c *stageClock) enter(s Step) {
	if c == nil {
		return
	}
	c.end()
	c.cur, c.since = s, time.Now()
}

func (c *stageClock) end() {
	if c.cur == "" {
		return
	}
	d := time.Since(c.since).Round(time.Millisecond)
	slog.InfoContext(c.ctx, "build stage", "map", c.key, "stage", string(c.cur), "duration", d)
	c.done = append(c.done, string(c.cur)+"="+d.String())
	c.cur = ""
}

// finish ends the last stage and logs the build's total.
func (c *stageClock) finish() {
	if c == nil {
		return
	}
	c.end()
	slog.InfoContext(c.ctx, "build timed", "map", c.key, "total", time.Since(c.start).Round(time.Millisecond),
		"stages", strings.Join(c.done, " "))
}

// stage reports a step's start.
func (p progress) stage(step Step) {
	p.clock.enter(step)
	if p.rep == nil {
		return
	}
	switch step {
	case StepStyles:
		p.rep.Report(0, string(step))
	case StepGeometry:
		p.rep.Report(0, string(step))
	case StepLighting:
		f := pngLighting
		if p.ktx2 {
			f = ktx2Lighting
		}
		p.rep.Report(f, string(step))
	case StepWriting:
		f := pngWriting
		if p.ktx2 {
			f = ktx2Writing
		}
		p.rep.Report(f, string(step))
	case StepTextures:
		p.rep.Report(ktx2Textures, string(step))
	case StepCompress:
		f := pngCompress
		if p.ktx2 {
			f = ktx2Compress
		}
		p.rep.Report(f, string(step))
	}
}

// texturesDone reports the KTX2 pass's sub-progress, done of total images compressed.
func (p progress) texturesDone(done, total int) {
	if p.rep == nil || !p.ktx2 || total <= 0 {
		return
	}
	f := ktx2Textures + (ktx2TexturesEnd-ktx2Textures)*float64(done)/float64(total)
	p.rep.Report(f, string(StepTextures))
}

// geometryDone reports the geometry step's sub-progress, done of total items collected
// (the structure's instances, the terrain's tiles and the resolution passes, as counted by
// himap's own progress callback). The geometry span runs from 0 to the lighting bound
// (ktx2Lighting for a KTX2 build, pngLighting otherwise) and never reaches it: the last
// item stops at 99% of the span, so the lighting step's own report is always forward.
// The runner's reporter moves the fraction only forward, so a done/total that dips
// (the callback is throttled) never moves the bar backwards.
func (p progress) geometryDone(done, total int) {
	if p.rep == nil || total <= 0 {
		return
	}
	bound := pngLighting
	if p.ktx2 {
		bound = ktx2Lighting
	}
	f := bound * float64(done) / float64(total)
	if f > 0.99*bound {
		f = 0.99 * bound
	}
	p.rep.Report(f, string(StepGeometry))
}
