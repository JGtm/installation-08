// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package parallel

import "sync"

// Memo keeps one value a key, made by the first caller that asks for it: callers asking for the same
// key at once wait for that one, callers of other keys do not. An attempt that yields none, or fails,
// is not kept: the next caller makes its own. The zero value is ready, and safe for concurrent use.
type Memo[K comparable, V any] struct {
	mu    sync.Mutex
	slots map[K]*memoSlot[V]
}

type memoSlot[V any] struct {
	mu   sync.Mutex
	v    V
	have bool
}

// Get returns the value of key, made by mk the first time; false when mk has none.
func (m *Memo[K, V]) Get(key K, mk func() (V, bool, error)) (V, bool, error) {
	m.mu.Lock()
	if m.slots == nil {
		m.slots = map[K]*memoSlot[V]{}
	}
	s := m.slots[key]
	if s == nil {
		s = &memoSlot[V]{}
		m.slots[key] = s
	}
	m.mu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.have {
		return s.v, true, nil
	}
	v, ok, err := mk()
	if err != nil || !ok {
		var none V
		return none, false, err
	}
	s.v, s.have = v, true
	return v, true, nil
}
