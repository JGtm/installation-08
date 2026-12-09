// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * dropWall3d.ts — THE DROP WALL DRAWN as the game draws it: the deployed object's own model
 * (`bloc 91625e05`, mode e9126718) at the placement, turned to the wall's heading, every face
 * drawn with the shield's own pixel program (`dropWallMaterial3d.ts`). Its transition phase
 * (the bloc's object function 0x4926f1be in the game, 0 unformed, 1 formed) follows the film's
 * deployment and removal (`dropWall3d_logic`'s phase).
 *
 * Nothing draws before the library's entry and model are read, never a guessed look.
 */
import * as THREE from 'three'

import { warmDrawn } from './compileReady3d'
import { dropWallShader, updateDropWall, type DropWallLook } from './dropWallMaterial3d'
import type { WallPhase } from './dropWall3d_logic'

const CAPACITY = 32

type Wall = { group: THREE.Group; materials: THREE.ShaderMaterial[] }

/** wallTransition — the shield's transition phase for the film's phase: formed as it rises, unformed as it dissolves. */
export function wallTransition(phase: WallPhase): number {
  return phase.rise * (1 - phase.dissolve)
}

/** showWall — the wall's faces shown or hidden; its group stays in the scene, as the warm-up finds a hidden face (`Shroud3d.prepare`). */
function showWall(w: Wall, shown: boolean): void {
  for (const mesh of w.group.children) mesh.visible = shown
}

export class DropWall3d {
  private readonly parent: THREE.Object3D
  private readonly walls: Wall[] = []
  private look: DropWallLook | null = null
  private n = 0

  constructor(parent: THREE.Object3D) {
    this.parent = parent
  }

  begin(): void {
    this.n = 0
  }

  end(): void {
    for (let i = this.n; i < this.walls.length; i++) showWall(this.walls[i], false)
  }

  dispose(): void {
    for (const w of this.walls) {
      for (const m of w.materials) m.dispose()
      this.parent.remove(w.group)
    }
    this.walls.length = 0
    this.look = null
  }

  /** count — the walls drawn since `begin` (tests). */
  get count(): number {
    return this.n
  }

  /**
   * prepare makes the first wall at load (CLAUDE.md, "Anything new that draws"): in the scene,
   * hidden, its shield materials given the look's textures, drawn once by the warm-up.
   */
  prepare(look: DropWallLook | null): void {
    if (!look || this.look) return
    this.look = look
    const w = this.add()
    showWall(w, false)
    for (const mesh of w.group.children) warmDrawn.add(mesh)
  }

  /**
   * wall — one wall standing on `at` (three axes), turned to Halo heading `headingDeg` (the
   * object's forward, its local +X), at the film's `phase`; `t` is the scene clock (s).
   */
  wall(at: THREE.Vector3, headingDeg: number, phase: WallPhase, t: number): void {
    const look = this.look
    if (!look || this.n >= CAPACITY) return
    const w = this.walls[this.n] ?? this.add()
    this.n++
    showWall(w, true)
    w.group.position.copy(at)
    // toThree is (x, z, -y): a turn of h about three's up takes local +X to Halo heading h.
    w.group.rotation.set(0, (headingDeg * Math.PI) / 180, 0)
    const transition = wallTransition(phase)
    for (const m of w.materials) updateDropWall(m, look, t, transition)
  }

  private add(): Wall {
    const look = this.look as DropWallLook
    const group = new THREE.Group()
    const materials: THREE.ShaderMaterial[] = []
    for (const g of look.geometries) {
      const m = dropWallShader(look, Boolean(g.attributes.uv1))
      materials.push(m)
      group.add(new THREE.Mesh(g, m))
    }
    const w = { group, materials }
    this.walls.push(w)
    this.parent.add(group)
    return w
  }
}
