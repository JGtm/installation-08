// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/basisu"
)

// cacheEntries lists the cache entry files under dir, sorted by path.
func cacheEntries(t *testing.T, dir string) []string {
	t.Helper()
	var out []string
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.HasSuffix(p, ".bin") {
			out = append(out, p)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// sameImageGLB builds a GLB whose two images carry the same PNG bytes: image 0 is referenced
// as a base color (class color), image 1 as a normal map (class normal).
func sameImageGLB(t *testing.T) []byte {
	t.Helper()
	m := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for y := 0; y < 16; y++ {
		for x := 0; x < 16; x++ {
			m.SetNRGBA(x, y, color.NRGBA{uint8(x * 16), uint8(y * 16), 128, 255})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, m); err != nil {
		t.Fatal(err)
	}
	pngBytes := b.Bytes()
	var bin []byte
	var views []any
	add := func(d []byte) int {
		views = append(views, map[string]any{"buffer": 0, "byteOffset": len(bin), "byteLength": len(d)})
		bin = append(bin, d...)
		for len(bin)%4 != 0 {
			bin = append(bin, 0)
		}
		return len(views) - 1
	}
	bv0, bv1 := add(pngBytes), add(pngBytes)
	doc := map[string]any{
		"asset":       map[string]any{"version": "2.0"},
		"buffers":     []any{map[string]any{"byteLength": len(bin)}},
		"bufferViews": views,
		"images": []any{
			map[string]any{"bufferView": bv0, "mimeType": mimePNG},
			map[string]any{"bufferView": bv1, "mimeType": mimePNG},
		},
		"textures": []any{
			map[string]any{"sampler": 0, "source": 0},
			map[string]any{"sampler": 0, "source": 1},
		},
		"samplers": []any{map[string]any{}},
		"materials": []any{map[string]any{
			"pbrMetallicRoughness": map[string]any{
				"baseColorTexture": map[string]any{"index": 0},
				"normalTexture":    map[string]any{"index": 1},
			},
		}},
	}
	js, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	for len(js)%4 != 0 {
		js = append(js, ' ')
	}
	var out bytes.Buffer
	le := binary.LittleEndian
	w32 := func(v uint32) { _ = binary.Write(&out, le, v) }
	w32(glbMagic)
	w32(2)
	w32(uint32(12 + 8 + len(js) + 8 + len(bin)))
	w32(uint32(len(js)))
	w32(glbChunkJSON)
	out.Write(js)
	w32(uint32(len(bin)))
	w32(glbChunkBIN)
	out.Write(bin)
	return out.Bytes()
}

// TestEncodeCacheHitThenSameOutput — a pass over the same GLB with a cache is all misses
// (the cache fills), a second pass is all hits, and the two output GLBs carry the same
// images (same sizes, same KTX2 bytes).
func TestEncodeCacheHitThenSameOutput(t *testing.T) {
	in, _ := synthGLB(t)
	ctx := WithEncodeCache(context.Background(), t.TempDir())
	out1, st1, err := CompressGLB(ctx, in, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	if st1.CacheHits != 0 || st1.CacheMisses != 5 {
		t.Fatalf("first pass: hits %d misses %d, want 0 / 5", st1.CacheHits, st1.CacheMisses)
	}
	out2, st2, err := CompressGLB(ctx, in, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	if st2.CacheHits != 5 || st2.CacheMisses != 0 {
		t.Fatalf("second pass: hits %d misses %d, want 5 / 0", st2.CacheHits, st2.CacheMisses)
	}
	if !bytes.Equal(out1, out2) {
		t.Fatal("the second pass's GLB differs from the first")
	}
	p1, p2 := parse(t, out1), parse(t, out2)
	for i, im := range p1.doc["images"].([]any) {
		bv := int(im.(map[string]any)["bufferView"].(float64))
		d1, d2 := p1.view(t, bv), p2.view(t, bv)
		w1, h1, ok1 := ktx2Size(d1)
		w2, h2, ok2 := ktx2Size(d2)
		if !ok1 || !ok2 || w1 != w2 || h1 != h2 || !bytes.Equal(d1, d2) {
			t.Errorf("image %d: %dx%d vs %dx%d, same KTX2 bytes %v", i, w1, h1, w2, h2, bytes.Equal(d1, d2))
		}
	}
}

// TestEncodeCacheKeySeparatesClasses — the same source image bytes under two classes are two
// cache entries, even when both classes get identical preset options (the class is in the
// key, not only the options).
func TestEncodeCacheKeySeparatesClasses(t *testing.T) {
	in := sameImageGLB(t)
	dir := t.TempDir()
	ctx := WithEncodeCache(context.Background(), dir)
	samePreset := func(Class) basisu.Options { return Preset(ClassData) }
	out, st, err := CompressGLB(ctx, in, Options{Preset: samePreset})
	if err != nil {
		t.Fatal(err)
	}
	if st.Encoded != 2 || st.CacheMisses != 2 || st.CacheHits != 0 {
		t.Fatalf("encoded %d, hits %d misses %d, want 2 / 0 / 2", st.Encoded, st.CacheHits, st.CacheMisses)
	}
	if n := len(cacheEntries(t, dir)); n != 2 {
		t.Fatalf("same bytes under two classes: %d cache entries, want 2", n)
	}
	p := parse(t, out)
	for i, im := range p.doc["images"].([]any) {
		d := p.view(t, int(im.(map[string]any)["bufferView"].(float64)))
		if w, h, ok := ktx2Size(d); !ok || w != 16 || h != 16 {
			t.Errorf("image %d: %dx%d (ok %v), want 16x16", i, w, h, ok)
		}
	}
}

// TestEncodeCacheCorruptEntryRewritten — a corrupt entry (short, or a broken KTX2 magic) is a
// miss: the image is re-encoded and the entry is overwritten, and a following pass is all
// hits again.
func TestEncodeCacheCorruptEntryRewritten(t *testing.T) {
	in, _ := synthGLB(t)
	dir := t.TempDir()
	ctx := WithEncodeCache(context.Background(), dir)
	_, st1, err := CompressGLB(ctx, in, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if st1.CacheMisses != 5 {
		t.Fatalf("first pass: misses %d, want 5", st1.CacheMisses)
	}
	entries := cacheEntries(t, dir)
	if len(entries) != 5 {
		t.Fatalf("entries %d, want 5", len(entries))
	}
	for i, p := range entries {
		raw, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			// A short entry: header plus a fraction of the KTX2.
			if err := os.WriteFile(p, raw[:len(raw)/2], 0o644); err != nil {
				t.Fatal(err)
			}
		} else {
			// Full length, broken KTX2 magic.
			raw[entryHeaderLen] = 0xFF
			if err := os.WriteFile(p, raw, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	_, st2, err := CompressGLB(ctx, in, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if st2.CacheHits != 0 || st2.CacheMisses != 5 {
		t.Fatalf("after corruption: hits %d misses %d, want 0 / 5", st2.CacheHits, st2.CacheMisses)
	}
	// The entries were rewritten valid: a third pass is all hits.
	_, st3, err := CompressGLB(ctx, in, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if st3.CacheHits != 5 || st3.CacheMisses != 0 {
		t.Fatalf("third pass: hits %d misses %d, want 5 / 0", st3.CacheHits, st3.CacheMisses)
	}
}

// TestEncodeCacheConcurrentPassesEncodeOnce — concurrent passes over the same GLB with one
// shared cache encode each image once: the total misses across all passes is one per image,
// and every pass writes the same GLB.
func TestEncodeCacheConcurrentPassesEncodeOnce(t *testing.T) {
	in, _ := synthGLB(t)
	// Serial reference: two passes over the same GLB, one fresh cache (the Stats report the
	// pass's own delta).
	refDir := t.TempDir()
	refCtx := WithEncodeCache(context.Background(), refDir)
	refOut, refSt1, err := CompressGLB(refCtx, in, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	if refSt1.CacheMisses != 5 {
		t.Fatalf("serial first pass: misses %d, want 5", refSt1.CacheMisses)
	}
	_, refSt2, err := CompressGLB(refCtx, in, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	if refSt2.CacheHits != 5 || refSt2.CacheMisses != 0 {
		t.Fatalf("serial second pass: hits %d misses %d, want 5 / 0", refSt2.CacheHits, refSt2.CacheMisses)
	}

	const passes = 4
	dir := t.TempDir()
	ctx := WithEncodeCache(context.Background(), dir)
	var wg sync.WaitGroup
	var mu sync.Mutex
	var outs [][]byte
	var errs []error
	for range passes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			out, _, err := CompressGLB(ctx, in, Options{Workers: 2})
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				errs = append(errs, err)
				return
			}
			outs = append(outs, out)
		}()
	}
	wg.Wait()
	if len(errs) > 0 {
		t.Fatalf("concurrent passes failed: %v", errs)
	}
	// The shared cache's own counters (not the passes' deltas, which overlap while the passes
	// run side by side): exactly one encode per image across all passes.
	c := encodeCacheFrom(ctx)
	if misses := c.misses.Load(); misses != 5 {
		t.Errorf("concurrent passes: %d encodes across %d passes, want 5 (one per image)", misses, passes)
	}
	if total := c.hits.Load() + c.misses.Load(); total < 5 || total > passes*5 {
		t.Errorf("concurrent passes: hits %d + misses %d = %d, want between 5 and %d", c.hits.Load(), c.misses.Load(), total, passes*5)
	}
	for i, out := range outs {
		if !bytes.Equal(out, refOut) {
			t.Errorf("concurrent pass %d wrote a different GLB", i)
		}
	}
}

// TestEncodeCacheAbsentUnchanged — without a cache in the context the pass does not touch
// the cache directory and the Stats' cache counters stay at zero.
func TestEncodeCacheAbsentUnchanged(t *testing.T) {
	in, _ := synthGLB(t)
	dir := filepath.Join(t.TempDir(), "cache")
	out, st, err := CompressGLB(context.Background(), in, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	if st.CacheHits != 0 || st.CacheMisses != 0 {
		t.Errorf("without a cache: hits %d misses %d, want 0 / 0", st.CacheHits, st.CacheMisses)
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Errorf("cache dir created without a cache in the context: %v", err)
	}
	if len(cacheEntries(t, dir)) != 0 {
		t.Error("cache entries written without a cache in the context")
	}
	// The uncached output is what the cached build's hit path serves back.
	cachedCtx := WithEncodeCache(context.Background(), t.TempDir())
	cached, cst, err := CompressGLB(cachedCtx, out, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	// The output is already KTX2, so nothing to encode: no cache involvement at all.
	if cst.Encoded != 0 || cst.CacheHits != 0 || cst.CacheMisses != 0 {
		t.Errorf("KTX2-only GLB: encoded %d hits %d misses %d, want 0", cst.Encoded, cst.CacheHits, cst.CacheMisses)
	}
	if !bytes.Equal(cached, out) {
		t.Error("KTX2-only GLB rewritten")
	}
}
