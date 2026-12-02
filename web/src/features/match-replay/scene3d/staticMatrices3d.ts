// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * staticMatrices3d.ts — A SUBTREE THAT NEVER MOVES GETS ITS MATRICES ONCE.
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
 * then computes the world matrices once. A later walk finds nothing dirty: it only recurses, with no
 * `compose` and no multiply. The values are exactly those the per-frame update produced, since it
 * composed the same position, quaternion and scale.
 *
 * A node set to `matrixAutoUpdate = false` before the call keeps its hand-set `matrix` (back faces,
 * shadow proxies). A node added under a frozen root later keeps three's defaults and is updated by
 * the walk as usual, relative to its frozen parent. A frozen node that is moved later must call
 * `updateMatrix()` itself: nothing under the map and layer roots moves after they are posed.
 */
import type * as THREE from 'three'

/**
 * freezeStatic: `root`'s subtree gets its local and world matrices once and three's per-render walk
 * no longer recomputes them (see the header). Calling it again (a session-cached model posed on a
 * later match) recomputes the same values and also freezes nodes added since.
 */
export function freezeStatic(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!o.matrixAutoUpdate) return
    o.updateMatrix()
    o.matrixAutoUpdate = false
  })
  // The root's own world matrix too: it may still be off from a previous call.
  root.matrixWorldAutoUpdate = true
  root.updateMatrixWorld(true)
  root.matrixWorldAutoUpdate = false
}
