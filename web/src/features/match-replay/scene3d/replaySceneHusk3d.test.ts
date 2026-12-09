// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { husk } from './replayScene3d'

class Base {
  protected parts: { n: number } | null = { n: 1 }
  get count(): number {
    return this.parts!.n
  }
  read(): number {
    return this.parts!.n
  }
}
class Scene extends Base {
  disposed = true
  renderer = { shared: true }
  camera = { fov: 50 }
  big = new Float32Array(4)
  onKey = () => this.read()
  async load(): Promise<number> {
    return this.parts!.n
  }
  begin(): boolean {
    return this.parts!.n > 0
  }
}

describe('husk', () => {
  it('drops the fields and turns every method, getter and handler into a no-op that never throws', async () => {
    const s = new Scene()
    husk(s)
    expect(s.big).toBeNull()
    expect(s.disposed).toBe(true)
    expect(s.renderer).toEqual({ shared: true })
    expect(s.camera).toEqual({ fov: 50 })
    expect(s.read()).toBeUndefined()
    expect(s.count).toBeUndefined()
    expect(s.onKey()).toBeUndefined()
    expect(s.begin()).toBeFalsy()
    expect(await s.load()).toBeUndefined() // callers only await it
  })
})
