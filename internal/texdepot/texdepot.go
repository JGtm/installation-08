// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package texdepot keeps the images of a library's GLBs in files beside them, once each, named by the
// digest of their content: every model that shows an image names the same file (a URI relative to the
// GLB), so the disk holds it once and the viewer fetches it once. The game's own texture blocks lie on
// the disk packed, and whoever reads a library file through Open gets them as they were stored.
package texdepot

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"sync/atomic"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// extensions are the file extensions of the image types a GLB carries.
var extensions = map[string]string{"image/png": "png", "image/jpeg": "jpg", texcompress.MimeKTX2: "ktx2"}

// fileName is the name of a depot's file: the SHA-256 of its bytes and their type.
var fileName = regexp.MustCompile(`^texture-[0-9a-f]{64}\.(png|jpg|ktx2)$`)

// IsFile says whether name is the name of a depot's file. The bytes under such a name never change, so
// a reader may keep them for good.
func IsFile(name string) bool { return fileName.MatchString(name) }

// oldFileName is the name an image had in the libraries up to release 0.2.11: 16 digits of a digest.
var oldFileName = regexp.MustCompile(`^texture-[0-9a-f]{16}\.(png|jpg|ktx2)$`)

// IsImage says whether name is the name of a library's image: a depot's file, or one of an older
// library, which is still drawn until this version's own is built. The bytes under an old name may
// change: the image was encoded again after it was named.
func IsImage(name string) bool { return IsFile(name) || oldFileName.MatchString(name) }

// Depot is one build's image files in one folder. It is safe for concurrent use, and so are two depots
// of one folder that store the same image at once.
type Depot struct {
	dir string

	mu     sync.Mutex
	images map[string]*image
	counts Counts
}

// image is one stored file; its lock is held while it is written, so that only the models that name
// this image wait for it.
type image struct {
	mu   sync.Mutex
	done bool
}

// Counts are the files a depot stored, their bytes on the disk, and the images given to Store (a painted surface's
// image is given once however many materials name it: himap.SurfaceImageStats.Uses counts those).
type Counts struct {
	Files      int
	Bytes      int64
	References int
}

// New is a depot that writes in dir.
func New(dir string) *Depot { return &Depot{dir: dir, images: map[string]*image{}} }

// Store writes one GLB's image unless its file is there, and returns its file name (himap.DepotImage).
func (d *Depot) Store(data []byte, mime string) (string, error) {
	name, err := d.put(data, mime)
	if err == nil {
		d.mu.Lock()
		d.counts.References++
		d.mu.Unlock()
	}
	return name, err
}

func (d *Depot) put(data []byte, mime string) (string, error) {
	extension := extensions[mime]
	if extension == "" {
		return "", fmt.Errorf("image of type %q: neither PNG, JPEG nor KTX2", mime)
	}
	digest := sha256.Sum256(data)
	name := "texture-" + hex.EncodeToString(digest[:]) + "." + extension
	d.mu.Lock()
	im := d.images[name]
	if im == nil {
		im = &image{}
		d.images[name] = im
	}
	d.mu.Unlock()
	im.mu.Lock()
	defer im.mu.Unlock()
	if im.done {
		return name, nil
	}
	size, err := write(filepath.Join(d.dir, name), data)
	if err != nil {
		return "", fmt.Errorf("image %s: %w", name, err)
	}
	im.done = true
	d.mu.Lock()
	d.counts.Files++
	d.counts.Bytes += size
	d.mu.Unlock()
	return name, nil
}

// Counts are the depot's counts so far.
func (d *Depot) Counts() Counts {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.counts
}

// Surfaces makes every model read from a from here on keep the images of its painted hard surfaces in
// d, once each for the whole build (himap.SurfaceImages). An image the game's own blocks cannot give is
// encoded to KTX2, through ctx's encode cache.
func (d *Depot) Surfaces(ctx context.Context, a *himap.Arsenal) *himap.SurfaceImages {
	return a.SurfaceImages(d.put, func(png []byte, normal bool) ([]byte, string, error) {
		class := texcompress.ClassData
		if normal {
			class = texcompress.ClassNormal
		}
		data, err := texcompress.EncodeImage(ctx, png, class)
		return data, texcompress.MimeKTX2, err
	})
}

// LogSurfaces logs how a library's painted surface images went out: how many are the game's own
// blocks, and the formats of the ones that had to be encoded.
func LogSurfaces(ctx context.Context, library string, s himap.SurfaceImageStats) {
	slog.InfoContext(ctx, "painted surface images", "library", library, "uses", s.Uses, "bc7", s.BC7, "bc1", s.BC1, "bc5", s.BC5,
		"encoded", s.Encoded, "normals_encoded", s.Normals, "formats_encoded", s.Formats, "empty", s.Empty, "unreadable", s.Unreadable)
}

// temps numbers this process's temporary files.
var temps atomic.Int64

// write puts data at path, or packed beside it (pack), under a temporary name first, so that a reader never
// sees half a file. The name is the content's digest: a whole file of that name is this image already, from
// an earlier build or another depot, and replacing it fails while a viewer reads it. It returns the file's
// size on the disk.
func write(path string, data []byte) (int64, error) {
	if size, ok := stored(path, len(data)); ok {
		return size, nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return 0, err
	}
	content, ending := pack(data)
	// Its own name for each write: two writers of one temporary file break each other's rename.
	tmp := fmt.Sprintf("%s.%d-%d.tmp", path, os.Getpid(), temps.Add(1))
	err := os.WriteFile(tmp, content, 0o644) //nolint:gosec // library folder, set by the caller
	if err == nil {
		err = os.Rename(tmp, path+ending)
	}
	if err == nil {
		return int64(len(content)), nil
	}
	_ = os.Remove(tmp)
	// Windows refuses one of two renames onto the same name while the other is under way.
	for range 10 {
		if size, ok := stored(path, len(data)); ok {
			return size, nil
		}
		time.Sleep(10 * time.Millisecond)
	}
	return 0, err
}

// stored says whether an image of size bytes is there whole, plain or packed, and its size on the disk.
func stored(path string, size int) (int64, bool) {
	if info, err := os.Stat(path); err == nil && info.Size() == int64(size) {
		return info.Size(), true
	}
	return packedWhole(path+packed, size)
}
