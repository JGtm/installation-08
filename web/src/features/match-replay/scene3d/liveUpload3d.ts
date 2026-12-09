// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import type * as THREE from 'three'

/**
 * markLive queues the upload of what changed in the live front of `attr` (its first `items`
 * items) since this attribute's last upload, and returns whether anything was queued.
 *
 * The effect pools and segment strips are packed: the live instances or vertices sit at the front
 * of an array sized for the pool's capacity. Setting `needsUpdate` alone re-uploads the whole
 * array every frame (512 particles x 36 floats a particle pool, whether 3 or 300 are live). Here a
 * copy of what the GPU holds (the shadow) is compared, as bits, against the live front: one update
 * range from the first to the last element that differs is queued, and nothing when none does
 * (a paused film, a strip that did not move). Elements past the live front are not drawn (the
 * caller's `count` or draw range stops before them) and are left as they are on the GPU; the
 * shadow keeps matching them, so a pool that grows back over them uploads what differs.
 *
 * Ranges are added to the ones still pending, never cleared: three clears them after it uploads,
 * and an object it did not draw this frame (hidden, culled) keeps last frame's ranges until it
 * does; clearing them would lose writes the shadow already counts as on the GPU. Past
 * MAX_PENDING the pending ranges fold into one.
 *
 * A version bump from elsewhere (the warm-up's degenerate instance, a full `needsUpdate`) or a
 * replaced array means the shadow no longer knows the GPU's contents: the next call queues the
 * whole array once and takes a fresh shadow.
 */
export function markLive(attr: THREE.BufferAttribute, items: number): boolean {
  if (!liveUploads) {
    // The old path (the `liveUploads` knob off): the whole array, every call. Pending ranges are
    // dropped so they do not narrow it. The version bump this makes is not recorded, so the first
    // call after the knob goes back on queues the whole array and takes a fresh shadow.
    attr.clearUpdateRanges()
    attr.needsUpdate = true
    return true
  }
  const array = attr.array as Bits
  const end = Math.min(Math.max(0, items) * attr.itemSize, array.length)
  if (end === 0) return false
  let t = tracks.get(attr)
  if (!t || t.array !== array || t.version !== attr.version) {
    if (!t || t.array !== array) {
      t = { array, bits: bitsOf(array), shadow: new Uint32Array(array.length), version: 0 }
      tracks.set(attr, t)
    }
    t.shadow.set(t.bits)
    queue(attr, 0, array.length)
    t.version = attr.version
    return true
  }
  const a = t.bits, s = t.shadow
  let lo = 0
  while (lo < end && a[lo] === s[lo]) lo++
  if (lo === end) return false
  let hi = end - 1
  while (hi > lo && a[hi] === s[hi]) hi--
  s.set(a.subarray(lo, hi + 1), lo)
  queue(attr, lo, hi + 1 - lo)
  t.version = attr.version
  return true
}

let liveUploads = true

/** setLiveUploads: the `liveUploads` perf knob (perfToggles3d), set by the scene each frame; off, markLive uploads whole arrays as before. */
export function setLiveUploads(on: boolean): void {
  liveUploads = on
}

/** MAX_PENDING: pending update ranges an attribute keeps before they fold into one. */
export const MAX_PENDING = 8

type Bits = Float32Array | Uint32Array | Int32Array | Uint16Array | Int16Array | Uint8Array | Int8Array

interface Track {
  array: Bits
  /** The array's elements as unsigned integers of their width (a float's bits: -0 and NaN count). */
  bits: Uint32Array | Uint16Array | Uint8Array
  /** What the GPU holds, or will once the pending ranges upload, in the same form as `bits`. */
  shadow: Uint32Array | Uint16Array | Uint8Array
  /** The attribute's version after this module's last queue. */
  version: number
}

const tracks = new WeakMap<THREE.BufferAttribute, Track>()

function bitsOf(a: Bits): Uint32Array | Uint16Array | Uint8Array {
  switch (a.BYTES_PER_ELEMENT) {
    case 4: return new Uint32Array(a.buffer, a.byteOffset, a.length)
    case 2: return new Uint16Array(a.buffer, a.byteOffset, a.length)
    default: return new Uint8Array(a.buffer, a.byteOffset, a.length)
  }
}

function queue(attr: THREE.BufferAttribute, start: number, count: number): void {
  const ranges = attr.updateRanges
  if (ranges.length >= MAX_PENDING) {
    let lo = start, hi = start + count
    for (const r of ranges) { lo = Math.min(lo, r.start); hi = Math.max(hi, r.start + r.count) }
    attr.clearUpdateRanges()
    attr.addUpdateRange(lo, hi - lo)
  } else {
    attr.addUpdateRange(start, count)
  }
  attr.needsUpdate = true
}
