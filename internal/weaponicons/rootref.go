// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

// RootRef reads the tag reference at root offset off of any Ekur tag (its root block, as the `weap`
// readers open it), checked against group (a FourCC such as "jpt!"); 0 when the reference is unset.
// A reference of another group, or past the root, is an error: a moved field is never misread.
func RootRef(tag []byte, off int, group string) (uint32, error) {
	s, err := openSightTag(tag)
	if err != nil {
		return 0, err
	}
	return s.rootRef(off, group)
}

// RootRefsOfGroup lists the root offsets of every tag reference of group (set or not) in a tag's
// root block: the reader of a field found by its group rather than a fixed offset.
func RootRefsOfGroup(tag []byte, group string) ([]int, error) {
	s, err := openSightTag(tag)
	if err != nil {
		return nil, err
	}
	var out []int
	for o := 0; o+refGroupOff+4 <= s.size; o += 4 {
		g := tag[s.abs+o+refGroupOff : s.abs+o+refGroupOff+4]
		if string([]byte{g[3], g[2], g[1], g[0]}) == group || string(g) == group {
			out = append(out, o)
		}
	}
	return out, nil
}
