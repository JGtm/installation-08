// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

// effect_files.go writes the effect files of a build: the bitmaps and particle meshes its effects
// name. Most effects share a few smoke, spark and glow sheets, and every pass over the tags (the idle
// effects, the shots, the pads, the shield) names some of them again, so each is read, turned into a
// file and written once, whichever pass asks first.

import (
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"path/filepath"
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/panicguard"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// effectFiles is the effect files of one build in one folder. Safe for concurrent use.
type effectFiles struct {
	dir    string
	sheets parallel.Memo[sheetKey, effectSheet]
	meshes parallel.Memo[uint32, string] // file names, by mesh id

	// encoders holds a slot for each picture that may be compressed beside the passes that read the
	// tags (wait then ends the build's writes); nil: a picture is on disk when its call returns.
	encoders chan struct{}
	writing  sync.WaitGroup
	mu       sync.Mutex
	failed   error // the first picture that could not be written
}

// newEffectFiles is the effect files of folder dir, with up to `encoders` pictures compressed beside
// the passes (0: none, each is written where it is asked for).
func newEffectFiles(dir string, encoders int) *effectFiles {
	f := &effectFiles{dir: dir}
	if encoders > 0 {
		f.encoders = make(chan struct{}, encoders)
	}
	return f
}

// sheetKey names a bitmap's file: all its layers, or its alpha alone (alphaSheet).
type sheetKey struct {
	bitmap uint32
	alpha  bool
}

// effectSheet is a bitmap written as an effect file: its layers stacked top to bottom.
type effectSheet struct {
	file          string
	layers        int
	width, height int // one layer's
	// mono: its format has one channel (IdleTexture.Mono). srgb, signed: how a shader reads it
	// (himap EspaceBitmap).
	mono, srgb, signed bool
}

// texture is the sheet as the index names it, under the material's own name for it.
func (s effectSheet) texture(name string) IdleTexture {
	return IdleTexture{Name: name, File: s.file, Layers: s.layers, SRGB: s.srgb, Signed: s.signed, Mono: s.mono}
}

// sheet writes the bitmap `id` as fx-<id>.png.
func (f *effectFiles) sheet(a *himap.Arsenal, id uint32) (effectSheet, error) {
	s, _, err := f.sheets.Get(sheetKey{bitmap: id}, func() (effectSheet, bool, error) {
		s := effectSheet{file: effectTextureFile(id)}
		var all *image.NRGBA
		srgb, signed, err := a.LitFeuille(id, effectTextureSide, func(k, layers int, t himap.Texture) error {
			b := t.Image.Bounds()
			if k == 0 {
				s.layers, s.width, s.height, s.mono = layers, b.Dx(), b.Dy(), t.Monocanal
				all = image.NewNRGBA(image.Rect(0, 0, s.width, s.height*layers))
			} else if b.Dx() != s.width || b.Dy() != s.height {
				return fmt.Errorf("layer %d of another size", k)
			}
			draw.Draw(all, image.Rect(0, k*s.height, s.width, (k+1)*s.height), t.Image, b.Min, draw.Src)
			return nil
		})
		if err != nil {
			return effectSheet{}, false, fmt.Errorf("bitmap %08x: %w", id, err)
		}
		s.srgb, s.signed = srgb, signed
		return s, true, f.picture(s.file, all)
	})
	return s, err
}

// alphaSheet writes the a8_unorm bitmap `id` as the GPU samples it, (0, 0, 0, a), as fx-<id>-a8.png.
// The shield generator's pixel program (shbc f863791a) reads component 0 of each noise; an a8_unorm
// view answers 0 there, where the decoder's single-channel image (himap Texture.Monocanal) copies the
// value into R, G and B. efge cae7b355's second noise is bitm 00003b45, 1x1 a8_unorm at 1.0: read as
// white it made the plasma term p1^(4..8), about 0.
func (f *effectFiles) alphaSheet(a *himap.Arsenal, id uint32) (effectSheet, error) {
	s, _, err := f.sheets.Get(sheetKey{bitmap: id, alpha: true}, func() (effectSheet, bool, error) {
		t, layers, err := a.BitmapParticule(id, 0, effectTextureSide)
		if err != nil {
			return effectSheet{}, false, fmt.Errorf("bitmap %08x: %w", id, err)
		}
		srgb, signed, err := a.EspaceBitmap(id)
		if err != nil {
			return effectSheet{}, false, err
		}
		b := t.Image.Bounds()
		s := effectSheet{file: effectAlphaTextureFile(id), layers: layers, width: b.Dx(), height: b.Dy(), mono: t.Monocanal, srgb: srgb, signed: signed}
		return s, true, f.picture(s.file, alphaOnly(t.Image))
	})
	return s, err
}

// mesh writes what read answers as the particle mesh `id`'s file, fx-<id>.bin, and names it.
func (f *effectFiles) mesh(id uint32, read func() ([]byte, error)) (string, error) {
	file, _, err := f.meshes.Get(id, func() (string, bool, error) {
		data, err := read()
		if err != nil {
			return "", false, err
		}
		file := effectModelFile(id)
		_, err = writeFile(filepath.Join(f.dir, file), func(out ioWriter) error {
			_, err := out.Write(data)
			return err
		})
		return file, true, err
	})
	return file, err
}

// picture writes img as the PNG `name`: beside the caller when the build has encoders, whose failure
// wait then answers. The caller blocks while every encoder is busy, so few sheets wait in memory.
func (f *effectFiles) picture(name string, img *image.NRGBA) error {
	if f.encoders == nil {
		return writeImage(f.dir, name, img)
	}
	f.encoders <- struct{}{}
	f.writing.Add(1)
	go func() {
		defer func() { <-f.encoders; f.writing.Done() }()
		err := func() (err error) {
			defer panicguard.Catch("effect picture", &err)
			return writeImage(f.dir, name, img)
		}()
		if err != nil {
			f.mu.Lock()
			defer f.mu.Unlock()
			if f.failed == nil {
				f.failed = fmt.Errorf("effect picture %s: %w", name, err)
			}
		}
	}()
	return nil
}

// wait returns once every picture asked for is on disk, with the first failure.
func (f *effectFiles) wait() error {
	f.writing.Wait()
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.failed
}

// encoder keeps the compressor's tables between the pictures of a build.
var encoder = png.Encoder{BufferPool: &encoderBuffers{}}

// encoderBuffers is encoder's png.EncoderBufferPool.
type encoderBuffers struct{ pool sync.Pool }

func (p *encoderBuffers) Get() *png.EncoderBuffer {
	b, _ := p.pool.Get().(*png.EncoderBuffer)
	return b
}

func (p *encoderBuffers) Put(b *png.EncoderBuffer) { p.pool.Put(b) }
