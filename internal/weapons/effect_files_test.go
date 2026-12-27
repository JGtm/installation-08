// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

// A mesh several passes name is read and written once; one that did not read is read again.
func TestEffectFilesWriteAMeshOnce(t *testing.T) {
	f := newEffectFiles(t.TempDir(), 0)
	broken := errors.New("no such mesh")
	if _, err := f.mesh(7, func() ([]byte, error) { return nil, broken }); !errors.Is(err, broken) {
		t.Fatalf("a failed read answered %v", err)
	}
	var reads atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			name, err := f.mesh(7, func() ([]byte, error) { reads.Add(1); return []byte("mesh"), nil })
			if err != nil || name != "fx-00000007.bin" {
				t.Errorf("mesh: %q, %v", name, err)
			}
		})
	}
	wg.Wait()
	if n := reads.Load(); n != 1 {
		t.Errorf("read %d times", n)
	}
	if got, err := os.ReadFile(filepath.Join(f.dir, "fx-00000007.bin")); err != nil || string(got) != "mesh" {
		t.Errorf("file: %q, %v", got, err)
	}
}

// Pictures compressed beside the passes are all on disk, whole, once wait answers.
func TestEffectFilesPicturesAreWrittenAtWait(t *testing.T) {
	f := newEffectFiles(t.TempDir(), 2)
	for i := range 9 {
		img := image.NewNRGBA(image.Rect(0, 0, 4, 8))
		img.SetNRGBA(3, i%8, color.NRGBA{R: uint8(i), G: 200, B: 3, A: 77})
		if err := f.picture(effectTextureFile(uint32(i)), img); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.wait(); err != nil {
		t.Fatal(err)
	}
	for i := range 9 {
		r, err := os.Open(filepath.Join(f.dir, effectTextureFile(uint32(i))))
		if err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(r)
		_ = r.Close()
		if err != nil {
			t.Fatal(err)
		}
		if got, want := color.NRGBAModel.Convert(img.At(3, i%8)), (color.NRGBA{R: uint8(i), G: 200, B: 3, A: 77}); got != want {
			t.Errorf("picture %d: %v, want %v", i, got, want)
		}
	}
}

// A picture that could not be written fails the build at wait, not only its own pass.
func TestEffectFilesWaitAnswersAFailedWrite(t *testing.T) {
	file := filepath.Join(t.TempDir(), "a file")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	f := newEffectFiles(filepath.Join(file, "below it"), 1)
	if err := f.picture("fx-00000001.png", image.NewNRGBA(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	if err := f.wait(); err == nil {
		t.Fatal("no error for a picture that is not on disk")
	}
	if err := newEffectFiles(f.dir, 0).picture("fx-00000001.png", image.NewNRGBA(image.Rect(0, 0, 1, 1))); err == nil {
		t.Fatal("no error where it was asked for")
	}
}
