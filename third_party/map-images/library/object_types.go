// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's object_types.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// The words of the game's object types (biped, vehicle, weapon, crate...). No module holds them:
// they are the names of the game's object type enumeration, which its executable keeps as a run of
// NUL-terminated strings, `_object_type_none`, `_object_type_biped`, ... in the enumeration's
// order. The value an object tag holds at root +0x10 is the index in that run minus one (none is
// first): measured on the tested build, where every object group's value names its group's kind
// (bipd 0 biped, vehi 1 vehicle, weap 2 weapon, eqip 3 equipment, proj 5 projectile, scen 6
// scenery, mach 7 machine, ctrl 8 control, bloc 10 crate, crea 11 creature).
//
// The executable is looked for beside the deploy folder (`<install>/game/HaloInfinite.exe`, the
// Steam layout). When it is not found, or holds no such run, there are no words, and callers show
// the tag group instead.

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Where the executable is looked for, relative to the deploy folder.
var gameExecutables = []string{
	filepath.Join("..", "game", "HaloInfinite.exe"),
	filepath.Join("..", "HaloInfinite.exe"),
}

// objectTypePrefix starts every name of the enumeration; objectTypeFirst is its first name.
const (
	objectTypePrefix = "_object_type_"
	objectTypeFirst  = objectTypePrefix + "none"
	// objectTypeWindow bounds the bytes read after the first name.
	objectTypeWindow = 4096
	scanChunk        = 4 << 20
)

// typeWords holds, once read, the object type words.
type typeWords struct {
	mu    sync.Mutex
	read  bool
	words map[int]string
	from  string
}

// ObjectTypeWords returns the word of each object type value (Object.Type) and the file it was
// read from; an empty map when the executable cannot be found or read.
func (gm *Game) ObjectTypeWords() (map[int]string, string) {
	gm.typ.mu.Lock()
	defer gm.typ.mu.Unlock()
	if !gm.typ.read {
		gm.typ.read = true
		gm.typ.words = map[int]string{}
		if root := deployRootOf(gm.idx.paths); root != "" {
			for _, rel := range gameExecutables {
				p := filepath.Join(root, rel)
				if w := readObjectTypeWords(p); len(w) > 0 {
					gm.typ.words, gm.typ.from = w, p
					break
				}
			}
		}
	}
	out := make(map[int]string, len(gm.typ.words))
	for k, v := range gm.typ.words {
		out[k] = v
	}
	return out, gm.typ.from
}

// deployRootOf returns the deploy folder that holds the first module path under one; "" when none
// does.
func deployRootOf(paths []string) string {
	for _, p := range paths {
		for d := filepath.Dir(p); d != filepath.Dir(d); d = filepath.Dir(d) {
			if strings.EqualFold(filepath.Base(d), "deploy") {
				return d
			}
		}
	}
	return ""
}

// readObjectTypeWords scans a file for the enumeration (objectTypeFirst, then the names that
// follow it); nil when the file cannot be read or holds none.
func readObjectTypeWords(path string) map[int]string {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	at := findInFile(f, []byte(objectTypeFirst+"\x00"))
	if at < 0 {
		return nil
	}
	buf := make([]byte, objectTypeWindow)
	n, _ := f.ReadAt(buf, at)
	return parseObjectTypeWords(buf[:n])
}

// parseObjectTypeWords reads the run of NUL-terminated names that starts b, skipping the NUL
// padding between them, while each starts with objectTypePrefix. The first (none) is value -1;
// underscores in a word are written as spaces.
func parseObjectTypeWords(b []byte) map[int]string {
	out := map[int]string{}
	value := -1
	for len(b) > 0 {
		b = bytes.TrimLeft(b, "\x00")
		end := bytes.IndexByte(b, 0)
		if end < 0 {
			break
		}
		name := string(b[:end])
		if !strings.HasPrefix(name, objectTypePrefix) {
			break
		}
		if value >= 0 {
			out[value] = strings.ReplaceAll(strings.TrimPrefix(name, objectTypePrefix), "_", " ")
		}
		value++
		b = b[end:]
	}
	return out
}

// findInFile returns the offset of the first occurrence of pat in r, read in chunks; -1 when absent.
func findInFile(r io.ReaderAt, pat []byte) int64 {
	buf := make([]byte, scanChunk+len(pat))
	var off int64
	for {
		n, err := r.ReadAt(buf, off)
		if i := bytes.Index(buf[:n], pat); i >= 0 {
			return off + int64(i)
		}
		if err != nil || n < len(buf) {
			return -1
		}
		off += int64(n - len(pat))
	}
}
