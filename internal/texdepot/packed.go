// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texdepot

// packed.go — THE GAME'S OWN TEXTURE BLOCKS, PACKED ON THE DISK. A painted surface's image is a KTX2 file of
// raw BC7 or BC5 blocks, as large on the disk as on the graphics card. The arms, weapons and armor of one
// install come to 1.7 GB of them, and to 0.77 GB under Zstandard (BC7 to about a third, a normal map's BC5 to
// about three quarters), for some 25 seconds of one core. Only the disk knows it: the GLBs and the routes
// name the plain file, and Open unpacks it, at about a gigabyte a second on one core.

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"runtime"
	"sync"
	"time"

	"github.com/klauspost/compress/zstd"
)

const (
	// packed is the ending a packed file has after the image's name.
	packed = ".zst"
	// cluster is the smallest piece of the disk a file takes: packing that saves less saves nothing.
	cluster = 4096
	// maxUnpacked guards the memory against a damaged head: no image comes near it.
	maxUnpacked = 256 << 20
)

// ktx2 is the identifier a KTX2 file begins with; its supercompression scheme is the uint32 at byte 44.
var ktx2 = []byte{0xab, 'K', 'T', 'X', ' ', '2', '0', 0xbb, '\r', '\n', 0x1a, '\n'}

const ktx2Scheme = 44

// The packer and the unpacker are safe for concurrent use, each with room for every core: an image is
// packed by the worker that made it and unpacked by the request that asks for it.
var (
	packer = sync.OnceValue(func() *zstd.Encoder {
		e, err := zstd.NewWriter(nil, zstd.WithEncoderLevel(zstd.SpeedDefault), zstd.WithEncoderConcurrency(runtime.NumCPU()))
		if err != nil {
			panic(err) // fixed options
		}
		return e
	})
	unpacker = sync.OnceValue(func() *zstd.Decoder {
		d, err := zstd.NewReader(nil, zstd.WithDecoderConcurrency(runtime.NumCPU()), zstd.WithDecoderMaxMemory(maxUnpacked))
		if err != nil {
			panic(err) // fixed options
		}
		return d
	})
)

// pack returns what the disk keeps of an image and the ending of its file's name: raw texture blocks
// packed, when that saves room, anything else as it is (a PNG and a supercompressed KTX2 are packed
// already).
func pack(data []byte) ([]byte, string) {
	if len(data) <= cluster || !bytes.HasPrefix(data, ktx2) || binary.LittleEndian.Uint32(data[ktx2Scheme:]) != 0 {
		return data, ""
	}
	if small := packer().EncodeAll(data, nil); len(small) <= len(data)-cluster {
		return small, packed
	}
	return data, ""
}

// packedWhole says whether path is a packed file of an image of size bytes, by its head, and its size on the
// disk. A packed file gets its name once it is written whole.
func packedWhole(path string, size int) (int64, bool) {
	f, err := os.Open(path)
	if err != nil {
		return 0, false
	}
	defer f.Close()
	head := make([]byte, zstd.HeaderMaxSize)
	n, _ := io.ReadFull(f, head)
	var h zstd.Header
	if h.Decode(head[:n]) != nil || !h.HasFCS || h.FrameContentSize != uint64(size) {
		return 0, false
	}
	info, err := f.Stat()
	if err != nil {
		return 0, false
	}
	return info.Size(), true
}

// File is an open library file: its content as it was stored, that content's size, and when it was written.
type File struct {
	io.ReadSeeker
	Size    int64
	ModTime time.Time
	file    *os.File
}

// Close lets go of the file.
func (f *File) Close() error {
	if f.file == nil {
		return nil
	}
	return f.file.Close()
}

// Open opens a library file by its plain path. An image the disk holds packed is unpacked. The error of a
// file that is not there, or of a folder, is fs.ErrNotExist.
func Open(path string) (*File, error) {
	file, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return openPacked(path)
	}
	if err != nil {
		return nil, err
	}
	info, err := file.Stat()
	if err == nil && info.IsDir() {
		err = fmt.Errorf("%s: a folder: %w", path, fs.ErrNotExist)
	}
	if err != nil {
		_ = file.Close()
		return nil, err
	}
	return &File{ReadSeeker: file, Size: info.Size(), ModTime: info.ModTime(), file: file}, nil
}

// openPacked opens the packed file of an image by the image's plain path.
func openPacked(path string) (*File, error) {
	small, err := os.ReadFile(path + packed)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(path + packed)
	if err != nil {
		return nil, err
	}
	data, err := unpacker().DecodeAll(small, nil)
	if err != nil {
		return nil, fmt.Errorf("unpack %s: %w", path+packed, err)
	}
	return &File{ReadSeeker: bytes.NewReader(data), Size: int64(len(data)), ModTime: info.ModTime()}, nil
}

// Exists says whether a library file is there, plain or packed.
func Exists(path string) bool {
	for _, p := range []string{path, path + packed} {
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return true
		}
	}
	return false
}
