// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texdepot

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// blocks is a KTX2 file of the given supercompression scheme over a payload.
func blocks(scheme uint32, payload []byte) []byte {
	head := make([]byte, 80)
	copy(head, ktx2)
	binary.LittleEndian.PutUint32(head[ktx2Scheme:], scheme)
	return append(head, payload...)
}

// TestStorePacksRawBlocks: raw texture blocks lie packed on the disk under the plain name's packed file, and
// Open gives them back; a whole packed file is not written again, one cut short in its head is replaced.
func TestStorePacksRawBlocks(t *testing.T) {
	dir := t.TempDir()
	data := blocks(0, bytes.Repeat([]byte("sixteen bytes..!"), 20_000))
	d := New(dir)
	name, err := d.Store(data, "image/ktx2")
	if err != nil {
		t.Fatal(err)
	}
	if !IsFile(name) || !strings.HasSuffix(name, ".ktx2") {
		t.Fatalf("name %q", name)
	}
	plain := filepath.Join(dir, name)
	info, err := os.Stat(plain + packed)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(plain); err == nil {
		t.Error("the plain file is there too")
	}
	if got := d.Counts(); got.Bytes != info.Size() || info.Size() > int64(len(data)/10) {
		t.Errorf("%d bytes on the disk, counted %+v", info.Size(), got)
	}
	read := func() []byte {
		t.Helper()
		f, err := Open(plain)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		got, err := io.ReadAll(f)
		if err != nil || f.Size != int64(len(got)) || f.ModTime.IsZero() {
			t.Fatalf("read %d bytes of %d (%v), written %v", len(got), f.Size, err, f.ModTime)
		}
		return got
	}
	if !Exists(plain) || !bytes.Equal(read(), data) {
		t.Error("Open does not give the image back")
	}
	old := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(plain+packed, old, old); err != nil {
		t.Fatal(err)
	}
	if _, err = New(dir).Store(data, "image/ktx2"); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(plain + packed); err != nil || !info.ModTime().Equal(old) {
		t.Errorf("a whole packed file was written again (%v)", err)
	}
	if err := os.WriteFile(plain+packed, make([]byte, 5000), 0o644); err != nil {
		t.Fatal(err)
	}
	if f, err := Open(plain); err == nil || errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a damaged packed file opened (%v, %v)", f, err)
	}
	if _, err = New(dir).Store(data, "image/ktx2"); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(read(), data) {
		t.Error("a damaged packed file stayed")
	}
}

// TestStoreKeepsPlain: what packing does not make smaller by a piece of the disk stays as it is.
func TestStoreKeepsPlain(t *testing.T) {
	noise := make([]byte, 100_000)
	r := rand.New(rand.NewPCG(1, 2))
	for i := range noise {
		noise[i] = byte(r.Uint32())
	}
	dir := t.TempDir()
	for what, data := range map[string][]byte{
		"noise":           blocks(0, noise),
		"small":           blocks(0, make([]byte, 3000)),
		"supercompressed": blocks(2, make([]byte, 100_000)),
		"not KTX2":        make([]byte, 100_000),
	} {
		name, err := New(dir).Store(data, "image/ktx2")
		if err != nil {
			t.Fatal(err)
		}
		if got, err := os.ReadFile(filepath.Join(dir, name)); err != nil || !bytes.Equal(got, data) {
			t.Errorf("%s: not there as it is (%v)", what, err)
		}
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "*"+packed)); len(left) != 0 {
		t.Errorf("packed: %v", left)
	}
}

// TestOpen: a file that is not there and a folder are both not there; any other library file opens as it is.
func TestOpen(t *testing.T) {
	dir := t.TempDir()
	for _, path := range []string{filepath.Join(dir, "texture-none.ktx2"), dir} {
		if f, err := Open(path); !errors.Is(err, fs.ErrNotExist) || Exists(path) {
			t.Errorf("%s: %v, %v", path, f, err)
		}
	}
	model := filepath.Join(dir, "piece.glb")
	if err := os.WriteFile(model, []byte("glTF"), 0o644); err != nil {
		t.Fatal(err)
	}
	f, err := Open(model)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if got, _ := io.ReadAll(f); string(got) != "glTF" || f.Size != 4 || !Exists(model) {
		t.Errorf("%q, %d bytes", got, f.Size)
	}
}

// TestStore: an image stored twice is one file named by its content, another image gets its own, and
// a type no GLB carries is refused.
func TestStore(t *testing.T) {
	dir := t.TempDir()
	d := New(dir)
	first, err := d.Store([]byte("same image"), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	again, err := d.Store([]byte("same image"), "image/png")
	if err != nil || again != first {
		t.Fatalf("the same image is %q then %q (%v)", first, again, err)
	}
	other, err := d.Store([]byte("other image"), "image/ktx2")
	if err != nil || other == first {
		t.Fatalf("another image is %q (%v)", other, err)
	}
	if got := d.Counts(); got != (Counts{Files: 2, Bytes: 21, References: 3}) {
		t.Errorf("counts %+v", got)
	}
	if !IsFile(first) || !IsFile(other) || !strings.HasSuffix(first, ".png") || !strings.HasSuffix(other, ".ktx2") {
		t.Errorf("names %q %q", first, other)
	}
	for _, name := range []string{"", "texture-0123456789abcdef.ktx2", first + ".tmp", "../" + first, strings.ToUpper(first), strings.TrimSuffix(first, ".png") + ".glb"} {
		if IsFile(name) {
			t.Errorf("%q is no depot file name", name)
		}
	}
	if _, err = d.Store([]byte("x"), "image/webp"); err == nil {
		t.Error("an unsupported type must be refused")
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "*.tmp")); len(left) != 0 {
		t.Errorf("temporary files left: %v", left)
	}
}

// TestStoreKeepsWholeFile: a whole file of an image's name, from an earlier build, is not written
// again; one cut short is replaced.
func TestStoreKeepsWholeFile(t *testing.T) {
	dir := t.TempDir()
	data := []byte("image of an earlier build")
	name, err := New(dir).Store(data, "image/png")
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, name)
	old := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(file, old, old); err != nil {
		t.Fatal(err)
	}
	if _, err = New(dir).Store(data, "image/png"); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(file); err != nil || !info.ModTime().Equal(old) {
		t.Errorf("a whole file was written again (%v)", err)
	}
	if err := os.WriteFile(file, data[:5], 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err = New(dir).Store(data, "image/png"); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(file); !bytes.Equal(got, data) {
		t.Errorf("a file cut short stayed: %q", got)
	}
}

// TestStoreSharedFolder: models built side by side store the same images at once, through one depot and
// through several of one folder. Each succeeds and every file is whole.
func TestStoreSharedFolder(t *testing.T) {
	dir := t.TempDir()
	images := make([][]byte, 4)
	for i := range images {
		images[i] = bytes.Repeat([]byte{'a' + byte(i), 'm', 'a', 's', 'k'}, 200_000)
		if i%2 == 1 {
			images[i] = blocks(0, images[i]) // packed on the disk
		}
	}
	shared := New(dir)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range 32 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			d := shared
			if i%2 == 0 {
				d = New(dir)
			}
			<-start
			for k := range images {
				if _, err := d.Store(images[(i+k)%len(images)], "image/ktx2"); err != nil {
					t.Error(err)
				}
			}
		}()
	}
	close(start)
	wg.Wait()
	files, _ := os.ReadDir(dir)
	if len(files) != len(images) {
		t.Fatalf("%d files, want %d", len(files), len(images))
	}
	for _, file := range files {
		f, err := Open(filepath.Join(dir, strings.TrimSuffix(file.Name(), packed)))
		if err != nil {
			t.Fatal(err)
		}
		got, _ := io.ReadAll(f)
		_ = f.Close()
		if !slices.ContainsFunc(images, func(image []byte) bool { return bytes.Equal(image, got) }) {
			t.Errorf("%s is torn: %d bytes", file.Name(), len(got))
		}
	}
	if got := shared.Counts(); got.Files != 4 || got.References != 16*4 {
		t.Errorf("counts %+v", got)
	}
}
