// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build ktx2bench

package texcompress

// profile_test.go measures the KTX2 pass image by image on a PNG build of a map (build-mesh
// --textures png), for finding where the pass spends its time. Never run by the normal suite.
//
//	$env:IT3D_KTX2_BENCH_GLB = "<scratch>\sgh_streets.high.png.glb"
//	$env:IT3D_KTX2_BENCH_CSV = "<scratch>\streets-high-images.csv"
//	$env:IT3D_KTX2_BENCH_ENCODE = "1"   # also encode (the full pass); without it, decode and hash only
//	go test -tags ktx2bench -run TestImageProfile -v -timeout 60m ./internal/texcompress/
//
// The CSV has one row per image: its class, sides, PNG/JPEG bytes, a hash of its decoded texels,
// and (with encoding) the decode and encode times and when, after the pass's start, the encode
// started and ended on which worker.

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	"image/draw"
	"os"
	"runtime"
	"sort"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/basisu"
)

type imageRow struct {
	image, w, h       int
	class             Class
	mime              string
	inBytes, outBytes int64
	hash, outHash     string
	decode, encode    time.Duration
	start, end        time.Duration
	worker            int
}

func TestImageProfile(t *testing.T) {
	path, csv := os.Getenv("IT3D_KTX2_BENCH_GLB"), os.Getenv("IT3D_KTX2_BENCH_CSV")
	if path == "" || csv == "" {
		t.Skip("IT3D_KTX2_BENCH_GLB or IT3D_KTX2_BENCH_CSV not set")
	}
	encode := os.Getenv("IT3D_KTX2_BENCH_ENCODE") == "1"
	// IT3D_KTX2_BENCH_EVERY=N keeps every Nth image; IT3D_KTX2_BENCH_VARIANT changes the preset
	// (nomips, z0, z9, z15, l0, threads4) to split the encoder's cost.
	every := 1
	if n, err := strconv.Atoi(os.Getenv("IT3D_KTX2_BENCH_EVERY")); err == nil && n > 1 {
		every = n
	}
	preset := Preset
	switch v := os.Getenv("IT3D_KTX2_BENCH_VARIANT"); v {
	case "":
	case "nomips":
		preset = func(c Class) basisu.Options { o := Preset(c); o.Mipmaps = false; return o }
	case "z0", "z9", "z15":
		lvl, _ := strconv.Atoi(v[1:])
		preset = func(c Class) basisu.Options { o := Preset(c); o.ZstdLevel = lvl; return o }
	case "l0":
		preset = func(c Class) basisu.Options { o := Preset(c); o.UASTCLevel = 0; return o }
	case "threads4":
		preset = func(c Class) basisu.Options { o := Preset(c); o.Threads = 4; return o }
	default:
		t.Fatalf("unknown IT3D_KTX2_BENCH_VARIANT %q", v)
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	info, _ := f.Stat()
	g, err := openGLB(f, info.Size())
	if err != nil {
		t.Fatal(err)
	}
	classes := classify(g.doc)
	images, _ := g.doc["images"].([]any)
	rawViews, _ := g.doc["bufferViews"].([]any)
	var rows []*imageRow
	k := 0
	for i, iv := range images {
		img, _ := iv.(map[string]any)
		mime, _ := img["mimeType"].(string)
		bv, ok := entier(img["bufferView"])
		if !ok || (mime != mimePNG && mime != mimeJPEG) {
			continue
		}
		if k++; (k-1)%every != 0 {
			continue
		}
		rows = append(rows, &imageRow{image: i, class: classes[i], mime: mime, inBytes: mustView(t, rawViews[bv], g.binLen).n})
	}
	workers := max(1, runtime.NumCPU()/2)
	next := make(chan *imageRow)
	var wg sync.WaitGroup
	t0 := time.Now()
	for w := range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for r := range next {
				bv, _ := entier(images[r.image].(map[string]any)["bufferView"])
				v := mustView(t, rawViews[bv], g.binLen)
				src := make([]byte, v.n)
				if _, err := f.ReadAt(src, g.binOff+v.off); err != nil {
					t.Error(err)
					continue
				}
				s := time.Now()
				img, _, err := image.Decode(bytes.NewReader(src))
				if err != nil {
					t.Error(err)
					continue
				}
				r.decode = time.Since(s)
				n := image.NewNRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
				draw.Draw(n, n.Rect, img, img.Bounds().Min, draw.Src)
				h := sha256.New()
				fmt.Fprintf(h, "%dx%d:", n.Rect.Dx(), n.Rect.Dy())
				h.Write(n.Pix)
				r.hash = hex.EncodeToString(h.Sum(nil))[:16]
				r.w, r.h = n.Rect.Dx(), n.Rect.Dy()
				if !encode {
					continue
				}
				al, _ := blockAligned(img)
				r.start = time.Since(t0)
				data, err := basisu.Encode(al, preset(r.class))
				r.end = time.Since(t0)
				if err != nil {
					t.Error(err)
					continue
				}
				r.encode = r.end - r.start
				r.outBytes = int64(len(data))
				oh := sha256.Sum256(data)
				r.outHash = hex.EncodeToString(oh[:])[:16]
				r.worker = w
			}
		}()
	}
	for _, r := range rows {
		next <- r
	}
	close(next)
	wg.Wait()
	wall := time.Since(t0)

	out, err := os.Create(csv)
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	fmt.Fprintln(out, "image,class,mime,w,h,inBytes,outBytes,hash,outHash,decodeMs,encodeMs,startMs,endMs,worker")
	for _, r := range rows {
		fmt.Fprintf(out, "%d,%s,%s,%d,%d,%d,%d,%s,%s,%d,%d,%d,%d,%d\n", r.image, r.class, r.mime, r.w, r.h, r.inBytes, r.outBytes, r.hash, r.outHash,
			r.decode.Milliseconds(), r.encode.Milliseconds(), r.start.Milliseconds(), r.end.Milliseconds(), r.worker)
	}

	// Summary: duplicates, the biggest images' share, the pass's tail.
	byHash := map[string]int{}
	var dupBytes, dupTexels int64
	var decodeSum, encodeSum time.Duration
	var inSum, outSum, texels int64
	for _, r := range rows {
		inSum += r.inBytes
		outSum += r.outBytes
		texels += int64(r.w * r.h)
		byHash[r.hash]++
		if byHash[r.hash] > 1 {
			dupBytes += r.inBytes
			dupTexels += int64(r.w * r.h)
		}
		decodeSum += r.decode
		encodeSum += r.encode
	}
	t.Logf("%d images, %d distinct texel sets (%d duplicates, %.1f Mtexels, %.1f MB of input); wall %s on %d workers",
		len(rows), len(byHash), len(rows)-len(byHash), float64(dupTexels)/1e6, float64(dupBytes)/1e6, wall.Round(time.Millisecond), workers)
	t.Logf("%.1f Mtexels; input %.1f MB, KTX2 %.1f MB; decode CPU %s, encode CPU %s (%.2f s per Mtexel)",
		float64(texels)/1e6, float64(inSum)/1e6, float64(outSum)/1e6, decodeSum.Round(time.Millisecond), encodeSum.Round(time.Millisecond),
		encodeSum.Seconds()/(float64(texels)/1e6))
	if encode {
		sorted := append([]*imageRow(nil), rows...)
		sort.Slice(sorted, func(i, j int) bool { return sorted[i].encode > sorted[j].encode })
		var top time.Duration
		for k, r := range sorted {
			if k < 20 {
				top += r.encode
			}
		}
		t.Logf("top 20 images: %s of %s encode CPU; slowest %dx%d %s in %s", top.Round(time.Millisecond), encodeSum.Round(time.Millisecond),
			sorted[0].w, sorted[0].h, sorted[0].class, sorted[0].encode.Round(time.Millisecond))
		var lastEnd, firstIdle time.Duration
		ends := make([]time.Duration, workers)
		for _, r := range rows {
			ends[r.worker] = max(ends[r.worker], r.end)
			lastEnd = max(lastEnd, r.end)
		}
		firstIdle = lastEnd
		for _, e := range ends {
			firstIdle = min(firstIdle, e)
		}
		t.Logf("busy %.0f%% of workers x wall; first worker idle at %s, last done at %s",
			100*encodeSum.Seconds()/(float64(workers)*lastEnd.Seconds()), firstIdle.Round(time.Millisecond), lastEnd.Round(time.Millisecond))
	}
}

func mustView(t *testing.T, v any, binLen int64) view {
	t.Helper()
	vw, err := viewOf(v, binLen)
	if err != nil {
		t.Fatal(err)
	}
	return vw
}
