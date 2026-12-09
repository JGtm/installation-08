// LOCAL-CHANGE (infinite-theater-3d): new file. A process-wide cache of per-chunk scan results,
// keyed by the chunk's content (ChunkKey) plus whatever else the scan reads. A live follower
// rebuilds the whole growing film at every update; with these caches a closed chunk (which never
// changes) is scanned once, and a changed or new chunk gets a new key and is scanned again.
package source

import (
	"sync"
	"sync/atomic"
)

// cachesOff turns every ChunkCache off (Get misses, Put keeps nothing): the identity check
// decodes the same film with and without them.
var cachesOff atomic.Bool

// SetChunkCaches turns every ChunkCache on or off (on by default).
func SetChunkCaches(on bool) { cachesOff.Store(!on) }

// ChunkCache maps a key to a scan result. It is safe for concurrent use and holds at most max
// entries: past that it starts over (a decode of another film simply misses).
type ChunkCache[K comparable, V any] struct {
	mu  sync.Mutex
	m   map[K]V
	max int
}

// NewChunkCache returns an empty cache of at most max entries.
func NewChunkCache[K comparable, V any](max int) *ChunkCache[K, V] {
	return &ChunkCache[K, V]{m: map[K]V{}, max: max}
}

// Get returns the result kept for k.
func (c *ChunkCache[K, V]) Get(k K) (V, bool) {
	if cachesOff.Load() {
		var zero V
		return zero, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	v, ok := c.m[k]
	return v, ok
}

// Put keeps v for k. The caller must not modify v afterward, nor anything it hands out from it.
func (c *ChunkCache[K, V]) Put(k K, v V) {
	if cachesOff.Load() {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.m) >= c.max {
		clear(c.m)
	}
	c.m[k] = v
}
