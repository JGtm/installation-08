// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image"
	"image/png"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/basisu"
)

// captureLog returns the default logger's output for the duration of the test.
func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var b bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&b, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })
	return &b
}

func compressed(t *testing.T, ctx context.Context, in []byte) []byte {
	t.Helper()
	out, _, err := CompressGLB(ctx, in, Options{Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// entry writes a file of size bytes under dir, last used age ago.
func entry(t *testing.T, dir, name string, size int, age time.Duration) string {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, make([]byte, size), 0o644); err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(-age)
	if err := os.Chtimes(p, when, when); err != nil {
		t.Fatal(err)
	}
	return p
}

func exists(p string) bool { _, err := os.Stat(p); return err == nil }

// TestEncodeCacheSameBytes: no cache, an empty one and a full one write the same GLB.
func TestEncodeCacheSameBytes(t *testing.T) {
	in, _ := synthGLB(t)
	want := compressed(t, context.Background(), in)
	data := t.TempDir()
	for _, pass := range []string{"empty cache", "full cache"} {
		ctx, done := UseEncodeCache(context.Background(), data)
		got := compressed(t, ctx, in)
		done()
		WaitEncodeCacheTrim()
		if !bytes.Equal(got, want) {
			t.Errorf("%s: the GLB differs from the one built without a cache", pass)
		}
	}
	if n := len(cacheEntries(t, EncodeCacheDir(data))); n != 5 {
		t.Errorf("entries %d, want 5", n)
	}
}

func TestEncodeCacheCorruptEntryLogged(t *testing.T) {
	in, _ := synthGLB(t)
	dir := t.TempDir()
	want := compressed(t, WithEncodeCache(context.Background(), dir), in)
	p := cacheEntries(t, dir)[0]
	if err := os.Truncate(p, 10); err != nil {
		t.Fatal(err)
	}
	log := captureLog(t)
	if got := compressed(t, WithEncodeCache(context.Background(), dir), in); !bytes.Equal(got, want) {
		t.Error("the GLB differs after an entry was truncated")
	}
	if !strings.Contains(log.String(), "unusable entry") {
		t.Errorf("the truncated entry is not logged: %s", log)
	}
}

// TestEncodeCacheRefused: a cache folder that cannot be made leaves the build as without a cache.
func TestEncodeCacheRefused(t *testing.T) {
	in, _ := synthGLB(t)
	want := compressed(t, context.Background(), in)
	blocked := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocked, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	log := captureLog(t)
	ctx, done := UseEncodeCache(context.Background(), blocked)
	got := compressed(t, ctx, in)
	done()
	WaitEncodeCacheTrim()
	if !bytes.Equal(got, want) {
		t.Error("the GLB differs when the cache cannot be written")
	}
	if n := strings.Count(log.String(), "level=WARN"); n != 1 {
		t.Errorf("%d warnings, want 1: %s", n, log)
	}
}

// TestEncodeCacheLowDisk: under the free-space floor no entry is written.
func TestEncodeCacheLowDisk(t *testing.T) {
	old := volumeFree
	volumeFree = func(string) (uint64, bool) { return encodeCacheMinFree - 1, true }
	t.Cleanup(func() { volumeFree = old })
	in, _ := synthGLB(t)
	dir := t.TempDir()
	log := captureLog(t)
	got := compressed(t, WithEncodeCache(context.Background(), dir), in)
	if !bytes.Equal(got, compressed(t, context.Background(), in)) {
		t.Error("the GLB differs")
	}
	if n := len(cacheEntries(t, dir)); n != 0 {
		t.Errorf("%d entries written on a full disk", n)
	}
	if !strings.Contains(log.String(), "disk") {
		t.Errorf("not logged: %s", log)
	}
}

// TestTrimEncodeCache: the least recently used entries go until the folder fits; old temporary
// files go; files the cache did not write stay.
func TestTrimEncodeCache(t *testing.T) {
	dir := t.TempDir()
	oldest := entry(t, dir, "aa/1.bin", 100, 3*time.Hour)
	middle := entry(t, dir, "bb/2.bin", 100, 2*time.Hour)
	newest := entry(t, dir, "cc/3.bin", 100, time.Hour)
	staleTemp := entry(t, dir, "aa/.aa.123.tmp", 10, 7*time.Hour)
	freshTemp := entry(t, dir, "aa/.aa.456.tmp", 10, time.Minute)
	foreign := entry(t, dir, "notes.txt", 1000, 100*time.Hour)
	trimEncodeCache(context.Background(), dir, 250, func() bool { return false })
	for p, want := range map[string]bool{oldest: false, middle: true, newest: true, staleTemp: false, freshTemp: true, foreign: true} {
		if exists(p) != want {
			t.Errorf("%s: present %v, want %v", filepath.Base(p), !want, want)
		}
	}
}

func TestTrimEncodeCacheStops(t *testing.T) {
	dir := t.TempDir()
	p := entry(t, dir, "aa/1.bin", 100, time.Hour)
	trimEncodeCache(context.Background(), dir, 0, func() bool { return true })
	if !exists(p) {
		t.Error("a stopped trim removed an entry")
	}
}

// TestEncodeCacheTrimWaitsForBuilds: the trim runs when the last build using the folder ends.
func TestEncodeCacheTrimWaitsForBuilds(t *testing.T) {
	old := encodeCacheLimit
	encodeCacheLimit = 0
	t.Cleanup(func() { encodeCacheLimit = old })
	data := t.TempDir()
	p := entry(t, EncodeCacheDir(data), "aa/1.bin", 100, time.Hour)
	_, first := UseEncodeCache(context.Background(), data)
	_, second := UseEncodeCache(context.Background(), data)
	first()
	first() // a second release of the same build counts once
	WaitEncodeCacheTrim()
	if !exists(p) {
		t.Fatal("trimmed while a build was running")
	}
	second()
	WaitEncodeCacheTrim()
	if exists(p) {
		t.Error("not trimmed after the last build")
	}
}

// TestEncodeCacheHitMarksUse: a hit counts as a use for the trim's order.
func TestEncodeCacheHitMarksUse(t *testing.T) {
	in, _ := synthGLB(t)
	dir := t.TempDir()
	compressed(t, WithEncodeCache(context.Background(), dir), in)
	old := time.Now().Add(-48 * time.Hour)
	for _, p := range cacheEntries(t, dir) {
		if err := os.Chtimes(p, old, old); err != nil {
			t.Fatal(err)
		}
	}
	compressed(t, WithEncodeCache(context.Background(), dir), in)
	for _, p := range cacheEntries(t, dir) {
		info, err := os.Stat(p)
		if err != nil {
			t.Fatal(err)
		}
		if time.Since(info.ModTime()) > time.Hour {
			t.Errorf("%s: a hit left its time at %v", filepath.Base(p), info.ModTime())
		}
	}
}

// TestEncodeCacheTwoWriters: two caches over one folder (two servers) write the same GLB and
// leave whole entries.
func TestEncodeCacheTwoWriters(t *testing.T) {
	in, _ := synthGLB(t)
	want := compressed(t, context.Background(), in)
	dir := t.TempDir()
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			out, _, err := CompressGLB(WithEncodeCache(context.Background(), dir), in, Options{Workers: 2})
			if err != nil || !bytes.Equal(out, want) {
				t.Errorf("concurrent writer: err %v, same bytes %v", err, bytes.Equal(out, want))
			}
		}()
	}
	wg.Wait()
	_, st, err := CompressGLB(WithEncodeCache(context.Background(), dir), in, Options{})
	if err != nil || st.CacheHits != 5 {
		t.Fatalf("after concurrent writers: hits %d err %v, want 5", st.CacheHits, err)
	}
}

// TestEncodeCacheKeyCoversOptions: changing any field of the encoder's options changes the key.
func TestEncodeCacheKeyCoversOptions(t *testing.T) {
	src := []byte("pixels")
	base := encodeCacheKey(src, ClassColor, basisu.Options{})
	for i := range reflect.TypeFor[basisu.Options]().NumField() {
		var o basisu.Options
		f := reflect.ValueOf(&o).Elem().Field(i)
		switch f.Kind() {
		case reflect.Bool:
			f.SetBool(true)
		case reflect.Float32:
			f.SetFloat(1)
		default:
			f.SetInt(1)
		}
		if encodeCacheKey(src, ClassColor, o) == base {
			t.Errorf("option %s is not in the key", reflect.TypeFor[basisu.Options]().Field(i).Name)
		}
	}
}

// TestEncodeCacheRevisionMatchesEncoder pins the encode path's output for each class. When it
// fails, the encoder writes other bytes: bump encodeCacheRevision, then pin the new digest.
func TestEncodeCacheRevisionMatchesEncoder(t *testing.T) {
	m := image.NewNRGBA(image.Rect(0, 0, 30, 18))
	for i := range m.Pix {
		m.Pix[i] = byte(i * 7 % 251)
	}
	var b bytes.Buffer
	if err := png.Encode(&b, m); err != nil {
		t.Fatal(err)
	}
	h := sha256.New()
	for _, c := range []Class{ClassColor, ClassNormal, ClassData} {
		data, err := EncodeImage(context.Background(), b.Bytes(), c)
		if err != nil {
			t.Fatal(err)
		}
		h.Write(data)
	}
	const revision, digest = 1, "2caa408fd5a682403b1a176d4847dc461e55d06aefc8911f3db4ef7a9705840b"
	if got := hex.EncodeToString(h.Sum(nil)); encodeCacheRevision != revision || got != digest {
		t.Errorf("revision %d digest %s, pinned %d %s", encodeCacheRevision, got, revision, digest)
	}
}

// TestStopEncodeCacheTrims: a stop ends the trims under way and leaves later ones free to run.
func TestStopEncodeCacheTrims(t *testing.T) {
	old := encodeCacheLimit
	encodeCacheLimit = 0
	t.Cleanup(func() { encodeCacheLimit = old })
	data := t.TempDir()
	p := entry(t, EncodeCacheDir(data), "aa/1.bin", 100, time.Hour)
	_, done := UseEncodeCache(context.Background(), data)
	done()
	StopEncodeCacheTrims()
	if cacheUse.stops != 0 || len(cacheUse.trimming) != 0 {
		t.Fatalf("after the stop: stops %d, trimming %d", cacheUse.stops, len(cacheUse.trimming))
	}
	_, done = UseEncodeCache(context.Background(), data)
	done()
	WaitEncodeCacheTrim()
	if exists(p) {
		t.Error("a trim after a stop removed nothing")
	}
}
