// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/basisu"
)

// encodeCacheRevision stamps the encoder's output in the cache key (and is written in no
// entry): bump it when the encode path changes its output (a new encoder, a new default),
// so no old entry is ever served for the new output.
const encodeCacheRevision = 1

// ktx2Magic is the KTX2 signature (the eight bytes every KTX2 file starts with).
var ktx2Magic = []byte{0xAB, 'K', 'T', 'X', ' ', '2', '0', 0xBB}

// entryHeader is the cache entry's header before the KTX2 bytes: a magic, the final width
// and height (the result's w, h after blockAligned), the aligned flag and the KTX2's length
// (a truncated entry is a miss).
var entryHeader = []byte{'K', 'X', '2', 'C'}

const entryHeaderLen = 4 + 4 + 4 + 1 + 8 // magic, width, height, aligned, KTX2 length

type encodeCacheCtxKey struct{}

// WithEncodeCache returns a context carrying a content-addressed KTX2 encode cache under
// `dir`: encodeAll looks each image up by (source bytes, class, preset options) and skips
// the decode and the encode on a hit. A build wraps its ctx once, and every GLB it writes
// shares the cache. Without a cache in the context the pass is exactly as before.
func WithEncodeCache(ctx context.Context, dir string) context.Context {
	return context.WithValue(ctx, encodeCacheCtxKey{}, &encodeCache{dir: dir, inflight: map[string]*inflightEncode{}})
}

func encodeCacheFrom(ctx context.Context) *encodeCache {
	c, _ := ctx.Value(encodeCacheCtxKey{}).(*encodeCache)
	return c
}

// encodeCache is the cache of encoded images: one file per key under dir,
// <dir>/<first two hex of the key>/<key>.bin.
type encodeCache struct {
	dir string

	mu       sync.Mutex
	inflight map[string]*inflightEncode // singleflight: the keys being encoded right now

	hits   atomic.Int64
	misses atomic.Int64

	// writesOff stops the writes after the first that failed (or on a nearly full disk): a cache
	// that cannot be written must not fail the build, and must not flood the log.
	writesOff atomic.Bool
	room      sync.Once

	// badLogged keeps the unusable entries to one log line.
	badLogged atomic.Bool
}

// inflightEncode is one key being encoded: the concurrent requests for it wait on done and
// reuse enc. Once the entry is on disk, the KTX2 bytes are released from the entry (the
// cache stays a file cache) and a late waiter reads them from the entry file; the map entry
// keeps the key deduplicated until the store has happened.
type inflightEncode struct {
	done chan struct{}
	mu   sync.Mutex
	enc  encodedImage
	err  error
}

// encodedImage is one finished encode: the KTX2 bytes and the final size of the image
// (w, h after blockAligned, and the aligned flag).
type encodedImage struct {
	data    []byte
	w, h    int
	aligned bool
}

// encodeCacheKey is the cache key of a source image: sha256 over (the source bytes' sha256,
// the class, encodeCacheRevision, the preset options). The source bytes carry the read size
// (512 for weapons, 1024 for rigs), so two sizes never collide on one key.
func encodeCacheKey(src []byte, c Class, o basisu.Options) string {
	s := sha256.Sum256(src)
	var buf [68]byte
	copy(buf[:32], s[:])
	binary.LittleEndian.PutUint32(buf[32:36], uint32(c))
	binary.LittleEndian.PutUint32(buf[36:40], encodeCacheRevision)
	d := optionsDigest(o)
	copy(buf[40:], d[:])
	k := sha256.Sum256(buf[:])
	return hex.EncodeToString(k[:])
}

// optionsDigest hashes a basisu.Options' fields in a fixed order: any one of them changed
// changes the cache key.
func optionsDigest(o basisu.Options) [32]byte {
	var buf [32]byte
	binary.LittleEndian.PutUint32(buf[0:4], uint32(o.Codec))
	buf[4] = boolByte(o.SRGB)
	buf[5] = boolByte(o.NormalMap)
	buf[6] = boolByte(o.Mipmaps)
	buf[7] = boolByte(o.MipWrap)
	binary.LittleEndian.PutUint32(buf[8:12], uint32(o.ETC1SQuality))
	binary.LittleEndian.PutUint32(buf[12:16], uint32(o.ETC1SEffort))
	binary.LittleEndian.PutUint32(buf[16:20], uint32(o.UASTCLevel))
	binary.LittleEndian.PutUint32(buf[20:24], math.Float32bits(o.UASTCRDO))
	binary.LittleEndian.PutUint32(buf[24:28], uint32(o.ZstdLevel))
	binary.LittleEndian.PutUint32(buf[28:32], uint32(o.Threads))
	return sha256.Sum256(buf[:])
}

func boolByte(b bool) byte {
	if b {
		return 1
	}
	return 0
}

func (c *encodeCache) entryPath(key string) string {
	return filepath.Join(c.dir, key[:2], key[2:]+".bin")
}

// lookup reads the cache entry of key and marks it used; ok is false when it is absent,
// unreadable, short, corrupt or not a KTX2 file (a miss: encodeAll re-encodes and overwrites
// the entry). Every miss but an absent entry is logged.
func (c *encodeCache) lookup(ctx context.Context, key string) (encodedImage, bool) {
	path := c.entryPath(key)
	b, err := os.ReadFile(path) //nolint:gosec // cache path, derived from the key
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			c.logBad(ctx, path, err)
		}
		return encodedImage{}, false
	}
	enc, ok := parseEntry(b)
	if !ok {
		c.logBad(ctx, path, errors.New("truncated or corrupt"))
		return encodedImage{}, false
	}
	// The time of the last use orders the trim; a folder that refuses it keeps the write time.
	now := time.Now()
	if err := os.Chtimes(path, now, now); err != nil {
		slog.DebugContext(ctx, "ktx2 encode cache: mark used", "file", path, "err", err)
	}
	return enc, true
}

func (c *encodeCache) logBad(ctx context.Context, path string, err error) {
	if c.badLogged.CompareAndSwap(false, true) {
		slog.WarnContext(ctx, "ktx2 encode cache: unusable entry, encoding again", "file", path, "err", err)
	}
}

func parseEntry(b []byte) (encodedImage, bool) {
	if len(b) < entryHeaderLen+len(ktx2Magic) || !bytes.Equal(b[:len(entryHeader)], entryHeader) {
		return encodedImage{}, false
	}
	w := int(binary.LittleEndian.Uint32(b[4:8]))
	h := int(binary.LittleEndian.Uint32(b[8:12]))
	data := b[entryHeaderLen:]
	if w <= 0 || h <= 0 || int64(len(data)) != int64(binary.LittleEndian.Uint64(b[13:21])) ||
		!bytes.HasPrefix(data, ktx2Magic) {
		return encodedImage{}, false
	}
	return encodedImage{data: data, w: w, h: h, aligned: b[12] != 0}, true
}

// encode is decodeAndEncode through the cache (nil: no cache): the entry of these source bytes when it
// holds one, otherwise the image encoded, once for all concurrent requests of its key, and stored.
func (c *encodeCache) encode(ctx context.Context, src []byte, jb job, preset func(Class) basisu.Options) (encodedImage, error) {
	if c == nil {
		return decodeAndEncode(src, jb, preset)
	}
	key := encodeCacheKey(src, jb.class, preset(jb.class))
	if e, ok := c.lookup(ctx, key); ok {
		c.hits.Add(1)
		return e, nil
	}
	enc, err := c.runOnce(ctx, key, func() (encodedImage, error) {
		c.misses.Add(1)
		return decodeAndEncode(src, jb, preset)
	})
	if err != nil || enc.data != nil {
		return enc, err
	}
	// A concurrent request finished this key's encode while the file lookup ran; its entry is on disk,
	// so read it back. If that write failed (logged once), the entry is missing and this is a plain
	// miss: encode it here.
	if e, ok := c.lookup(ctx, key); ok {
		c.hits.Add(1)
		return e, nil
	}
	c.misses.Add(1)
	if enc, err = decodeAndEncode(src, jb, preset); err == nil {
		c.store(ctx, key, enc)
	}
	return enc, err
}

// store writes the cache entry atomically (a temporary file in the entry's own folder, then
// a rename): a reader never sees a half-written entry. runOnce gives each key one creator,
// so no two stores race on the same entry; a rename onto an existing entry (a corrupted
// entry being rewritten) replaces it. A failure is logged once and dropped: the entry is
// simply missing, and the build goes on.
func (c *encodeCache) store(ctx context.Context, key string, enc encodedImage) {
	if c.writesOff.Load() {
		return
	}
	path := c.entryPath(key)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		c.logWrite(ctx, "ktx2 encode cache: make folder", err)
		return
	}
	c.room.Do(func() {
		if free, ok := volumeFree(c.dir); ok && free < encodeCacheMinFree {
			c.logWrite(ctx, "ktx2 encode cache: disk nearly full, not writing", fmt.Errorf("%d bytes free", free))
		}
	})
	if c.writesOff.Load() {
		return
	}
	f, err := os.CreateTemp(filepath.Dir(path), "."+key[:2]+".*.tmp") //nolint:gosec // cache path, derived from the key
	if err != nil {
		c.logWrite(ctx, "ktx2 encode cache: create temp file", err)
		return
	}
	tmp := f.Name()
	var hdr [entryHeaderLen]byte
	copy(hdr[:len(entryHeader)], entryHeader)
	binary.LittleEndian.PutUint32(hdr[4:8], uint32(enc.w))
	binary.LittleEndian.PutUint32(hdr[8:12], uint32(enc.h))
	if enc.aligned {
		hdr[12] = 1
	}
	binary.LittleEndian.PutUint64(hdr[13:21], uint64(len(enc.data)))
	_, err = f.Write(hdr[:])
	if err == nil {
		_, err = f.Write(enc.data)
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		_ = os.Remove(tmp)
		c.logWrite(ctx, "ktx2 encode cache: write entry", err)
	}
}

// logWrite ends the writes of this cache (of this build) and logs why.
func (c *encodeCache) logWrite(ctx context.Context, what string, err error) {
	if c.writesOff.CompareAndSwap(false, true) {
		slog.WarnContext(ctx, what, "err", err)
	}
}

// runOnce encodes the key once per build: a concurrent request for the same key waits on the
// first and reuses its result. The entry stays in the map until it is on disk, so a request
// that missed the file lookup while the encode ran never re-encodes; once stored, the KTX2
// bytes are released from the entry (the cache stays a file cache) and a late waiter reads
// them back from the entry file.
//
// The caller that encoded gets the full result (data set, entry stored). A waiter gets the
// encode's error, or a result with empty data: read the entry from disk in that case (it is
// on disk; only a failed write, logged once, can leave it missing).
func (c *encodeCache) runOnce(ctx context.Context, key string, fn func() (encodedImage, error)) (encodedImage, error) {
	c.mu.Lock()
	if e, ok := c.inflight[key]; ok {
		c.mu.Unlock()
		<-e.done
		e.mu.Lock()
		defer e.mu.Unlock()
		return e.enc, e.err
	}
	e := &inflightEncode{done: make(chan struct{})}
	c.inflight[key] = e
	c.mu.Unlock()
	enc, err := fn()
	if err == nil {
		c.store(ctx, key, enc)
	}
	e.mu.Lock()
	e.enc, e.err = enc, err
	e.enc.data = nil // the bytes are on disk; a late waiter reads them back
	e.mu.Unlock()
	close(e.done)
	c.mu.Lock()
	delete(c.inflight, key)
	c.mu.Unlock()
	return enc, err
}
