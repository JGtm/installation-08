// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * deployedDevices3d.ts — THE THROWN DEVICES DRAWN WITH THE GAME'S OWN MODELS: the Threat Sensor's
 * (`proj 149cabec`, mode f01a41d3) and the Threat Seeker's (`proj 452c58b1`, mode ec4d0507), read
 * from the weapon library index's `deployed_models` field (Go `weapons.Index.DeployedModels`,
 * `internal/weapons/deployed_models.go`): placement family -> model key (`proj<id>`, loaded through
 * `ActionContext.projectileModelLoaded`).
 *
 * Made at load: `prepare` loads each model the film's placements need and makes one hidden copy
 * for the warm-up (CLAUDE.md, "Anything new that draws"). Nothing draws before the model is
 * read, never a guessed puck.
 *
 * Placed at the placement's position at the model's own scale (1) and upright in its own axes: the
 * film publishes no orientation for either device (INFERRED that the game's sensor sticks to the
 * surface it lands on, turned by that surface; docs/TODO.md).
 */
import * as THREE from 'three'

import { IndexField, type FetchJson } from './indexField3d'
import { WeaponModelPool } from './weaponModels3d'

/** The placement kinds drawn with a deployed model, by their library family (replay_labels.json). */
export const DEPLOYED_FAMILY = { sensor: 'sensor', seeker: 'threat_seeker' } as const
export type DeployedKind = keyof typeof DEPLOYED_FAMILY

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

/** parseDeployedModels reads `deployed_models` (family -> `proj<id>`) out of the weapon library index (null: absent). */
export function parseDeployedModels(doc: unknown): Record<string, string> | null {
  if (!isRecord(doc) || !isRecord(doc.deployed_models)) return null
  const out: Record<string, string> = {}
  for (const [family, key] of Object.entries(doc.deployed_models)) {
    if (typeof key === 'string' && /^proj[0-9a-f]{8}$/.test(key)) out[family] = key
  }
  return out
}

const UPRIGHT = new THREE.Quaternion()

export class DeployedDevices3d {
  private readonly pool: WeaponModelPool
  private readonly loaded: (key: string) => Promise<THREE.Object3D | null>
  private field: IndexField<Record<string, string>> | null = null
  private readonly base: () => string | null
  private readonly fetchJson: FetchJson | undefined
  private readonly models = new Map<DeployedKind, THREE.Object3D>()

  /** `base`: the weapon library's URL once it is known (`ActionContext.weaponLibrary`); `loaded`: `ActionContext.projectileModelLoaded`. */
  constructor(root: THREE.Object3D, base: () => string | null, loaded: ((key: string) => Promise<THREE.Object3D | null>) | undefined, fetchJson?: FetchJson) {
    this.pool = new WeaponModelPool(root)
    this.base = base
    this.fetchJson = fetchJson
    this.loaded = loaded ?? (() => Promise.resolve(null))
  }

  /** prepare loads the models of `kinds` and makes one hidden copy of each for the warm-up; returns the copies. */
  async prepare(kinds: ReadonlySet<DeployedKind>): Promise<THREE.Object3D[]> {
    if (kinds.size === 0) return []
    if (!this.field) {
      const base = this.base()
      if (!base) return []
      this.field = new IndexField(base, parseDeployedModels, this.fetchJson)
    }
    const keys = await this.field.read()
    if (!keys) return []
    const out: THREE.Object3D[] = []
    for (const kind of kinds) {
      const key = keys[DEPLOYED_FAMILY[kind]]
      const model = key ? await this.loaded(key) : null
      if (!model) continue
      this.models.set(kind, model)
      const copy = this.pool.prepare(model)
      if (copy) out.push(copy)
    }
    return out
  }

  begin(): void {
    this.pool.begin()
  }

  /** device draws the `kind` device at `at` (three axes); false when its model is not read. */
  device(kind: DeployedKind, at: THREE.Vector3): boolean {
    const model = this.models.get(kind)
    if (!model) return false
    this.pool.add(model, at, UPRIGHT, 1)
    return true
  }

  dispose(): void {
    this.pool.dispose()
    this.models.clear()
    this.field?.dispose()
    this.field = null
  }
}
