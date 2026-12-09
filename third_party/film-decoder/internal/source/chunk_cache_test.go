// LOCAL-CHANGE (infinite-theater-3d): new file, tests chunk_cache.go.
package source

import "testing"

func TestChunkCacheKeepsSwitchesAndStartsOver(t *testing.T) {
	c := NewChunkCache[ChunkKey, int](2)
	a, b := KeyOfBytes([]byte("a")), KeyOfBytes([]byte("b"))
	if a == b || a != KeyOfBytes([]byte("a")) {
		t.Fatal("KeyOfBytes must follow the content")
	}
	c.Put(a, 1)
	if v, ok := c.Get(a); !ok || v != 1 {
		t.Fatalf("Get(a) = %d, %v", v, ok)
	}
	SetChunkCaches(false)
	if _, ok := c.Get(a); ok {
		t.Fatal("a cache switched off must miss")
	}
	c.Put(b, 2)
	SetChunkCaches(true)
	if _, ok := c.Get(b); ok {
		t.Fatal("a cache switched off must keep nothing")
	}
	c.Put(b, 2)
	c.Put(KeyOfBytes([]byte("c")), 3) // past max: starts over
	if _, ok := c.Get(a); ok {
		t.Fatal("past max the cache must start over")
	}
}
