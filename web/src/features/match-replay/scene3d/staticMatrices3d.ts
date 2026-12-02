// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * staticMatrices3d.ts — A SUBTREE THAT NEVER MOVES GETS ITS MATRICES ONCE, AND IS NOT WALKED AGAIN.
 *
 * three.js walks the whole scene graph at every `renderer.render` (`scene.updateMatrixWorld()`).
 * In three r170 that walk does not stop at a node whose `matrixWorldAutoUpdate` is false: it still
 * calls `updateMatrixWorld` on every child. A node with `matrixAutoUpdate` true recomposes its local
 * matrix (`updateMatrix` → `compose`) on every walk, which marks its world matrix dirty, which forces
 * the multiply (`multiplyMatrices`) on the node and on its whole subtree. The map and a variant layer
 * are tens of thousands of nodes (Fortress's layer alone: 8839 glTF nodes), and the scene is drawn
 * several times per frame (composer passes, minimap, probe captures).
 *
 * `freezeStatic` composes every local matrix of the subtree once and turns its automatic update off,
 * then computes the world matrices once. The values are exactly those the per-frame update produced,
 * since it composed the same position, quaternion and scale. A walk through such a subtree would find
 * nothing dirty and only recurse; it is skipped instead: the root's own `updateMatrixWorld` returns
 * without visiting the frozen nodes. What three's walk would have done there is nothing, so the
 * matrices are the same either way.
 *
 * What is added later still follows the walk. Every frozen node listens to three's `childadded`
 * event (sent by `add` and `attach`): the child is recorded, and the root's skipped walk updates each
 * recorded object that is still under it, as three's walk would have (`updateMatrixWorld(false)`, its
 * parent's world matrix being final). An object removed from the subtree is dropped from the record.
 * A forced walk (`updateMatrixWorld(true)`, or a root whose own matrix was marked dirty) runs three's
 * full walk unchanged.
 *
 * A node set to `matrixAutoUpdate = false` before the call keeps its hand-set `matrix` (back faces,
 * shadow proxies). `updateWorldMatrix` (singular: `Box3.setFromObject`, `attach`, `getWorldPosition`)
 * is three's own and unchanged. A frozen node that is moved later must say so: `node.updateMatrix()`
 * then `root.updateMatrixWorld(true)`. Nothing under the map and layer roots moves after they are
 * posed.
 */
import type * as THREE from 'three'

/** A frozen root's record (see the header). */
interface Frozen {
  /** The root's `updateMatrixWorld` before the freeze (its class's): three's full walk. */
  readonly walk: (force?: boolean) => void
  /** Objects added under a frozen node since the last freeze: the skipped walk still updates them. */
  readonly added: Set<THREE.Object3D>
  /** Every frozen node's `childadded` listener: records the child in `added`. */
  readonly onChildAdded: (event: { child: THREE.Object3D }) => void
}

const frozenRoots = new WeakMap<THREE.Object3D, Frozen>()

/**
 * freezeStatic: `root`'s subtree gets its local and world matrices once and three's per-render walk
 * no longer visits it (see the header). Calling it again (a session-cached model posed on a later
 * match) recomputes the same values and also freezes the nodes added since.
 */
export function freezeStatic(root: THREE.Object3D): void {
  const frozen = frozenRoots.get(root) ?? skipWalk(root)
  root.traverse((o) => {
    o.addEventListener('childadded', frozen.onChildAdded) // once: three ignores a listener already there
    if (!o.matrixAutoUpdate) return
    o.updateMatrix()
    o.matrixAutoUpdate = false
  })
  // The root's own world matrix too: it may still be off from a previous call.
  root.matrixWorldAutoUpdate = true
  frozen.walk.call(root, true)
  root.matrixWorldAutoUpdate = false
  // Frozen above with the rest: nothing is left to update on its own.
  frozen.added.clear()
}

/** skipWalk gives `root` the walk that skips its frozen nodes, and returns its record. */
function skipWalk(root: THREE.Object3D): Frozen {
  const added = new Set<THREE.Object3D>()
  const frozen: Frozen = { walk: root.updateMatrixWorld, added, onChildAdded: (event) => added.add(event.child) }
  frozenRoots.set(root, frozen)
  root.updateMatrixWorld = function walkAdded(this: THREE.Object3D, force?: boolean): void {
    if (force || this.matrixAutoUpdate || this.matrixWorldNeedsUpdate) {
      frozen.walk.call(this, force)
      return
    }
    // Deleting the entry being visited is allowed while iterating a Set.
    for (const o of added) {
      if (under(o, this)) o.updateMatrixWorld(false)
      else added.delete(o)
    }
  }
  return frozen
}

/** under: `o` is a descendant of `root`. */
function under(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p = o.parent; p !== null; p = p.parent) if (p === root) return true
  return false
}
