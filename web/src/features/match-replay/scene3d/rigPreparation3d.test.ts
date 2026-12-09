// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { expect, it, vi } from 'vitest'
import type { SpartanArmory, Dress } from './armory3d'
import type { Coat } from './armorCoat3d'
import { RigPreparation3d } from './rigPreparation3d'

it('abandons an old coat even when the player keeps the same xuid', async () => {
  let resolveCoat!: (coat: Coat | null) => void
  const previous = new Promise<Coat | null>((resolve) => { resolveCoat = resolve })
  const paintArms = vi.fn().mockReturnValueOnce(previous).mockResolvedValue(null)
  const armory = { regions: () => null, dress: () => ({} as Dress), paintArms } as unknown as SpartanArmory
  const preparation = new RigPreparation3d({
    loadedFiles: () => ['a'], materialsFor: () => [], armIndex: async () => null,
    piece: async () => null, armory: () => armory, xuid: () => '1',
    weaponKeyFor: () => 'key-a',
  })
  preparation.changePlayer()
  await Promise.resolve()
  preparation.changePlayer()
  resolveCoat(new Map())
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  expect(preparation.coat('a')).toBeNull()
  expect(paintArms).toHaveBeenCalledTimes(2)
})

it('abandon drops a prepared coat that no longer covers the rig\'s materials', () => {
  const dress = {} as Dress
  const armory = { regions: () => null, dress: () => dress } as unknown as SpartanArmory
  const preparation = new RigPreparation3d({
    loadedFiles: () => ['a'], materialsFor: () => [], armIndex: async () => null,
    piece: async () => null, armory: () => armory, xuid: () => '1',
    weaponKeyFor: () => 'key-a',
  })
  const coat = new Map()
  ;(preparation as unknown as { coats: Map<string, Map<string, unknown>> }).coats.set('1', new Map([['a', { coat, dress }]]))
  expect(preparation.coat('a')).toBe(coat)
  preparation.abandon('a')
  expect(preparation.coat('a')).toBeNull()
})

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ xuid: String(i + 1), team: i % 2 }))
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

it('a small match prepares every armored player at once, the tracked one first, each kept across switches', async () => {
  const dresses = new Map<string, Dress>()
  const dressOf = (x: string) => { if (!dresses.has(x)) dresses.set(x, {} as Dress); return dresses.get(x)! }
  const paintArms = vi.fn(async () => new Map() as Coat)
  const armory = { regions: () => [], dress: dressOf, paintArms } as unknown as SpartanArmory
  let tracked = '3'
  const preparation = new RigPreparation3d({
    loadedFiles: () => ['a'], materialsFor: () => [], armIndex: async () => null,
    piece: async () => null, armory: () => armory, xuid: () => tracked,
    weaponKeyFor: () => null, players: () => players(4),
  })
  preparation.rigLoaded('a')
  for (let i = 0; i < 10; i++) await flush()
  expect(paintArms).toHaveBeenCalledTimes(4)
  expect((paintArms.mock.calls[0] as unknown[])[0]).toBe('3')
  tracked = '2'
  preparation.changePlayer()
  await flush()
  expect(preparation.coat('a')).not.toBeNull() // already prepared: no new paint
  expect(paintArms).toHaveBeenCalledTimes(4)
})

it('players arriving after the rigs loaded are planned then, at load in a small match', async () => {
  const dresses = new Map<string, Dress>()
  const dressOf = (x: string) => { if (!dresses.has(x)) dresses.set(x, {} as Dress); return dresses.get(x)! }
  const paintArms = vi.fn(async () => new Map() as Coat)
  const armory = { regions: () => [], dress: dressOf, paintArms } as unknown as SpartanArmory
  let list: { xuid: string; team: number }[] = []
  const preparation = new RigPreparation3d({
    loadedFiles: () => ['a', 'b'], materialsFor: () => [], armIndex: async () => null,
    piece: async () => null, armory: () => armory, xuid: () => '1',
    weaponKeyFor: () => null, players: () => list, shown: () => false,
  })
  preparation.rigLoaded('a')
  preparation.rigLoaded('b')
  for (let i = 0; i < 10; i++) await flush()
  expect(paintArms).toHaveBeenCalledTimes(2) // the tracked player only
  list = players(3)
  preparation.replan()
  preparation.replan() // twice: nothing queued twice
  for (let i = 0; i < 20; i++) await flush()
  expect(paintArms).toHaveBeenCalledTimes(6)
})

it('a big match prepares only the tracked player until the film shows', async () => {
  const dress = {} as Dress
  const paintArms = vi.fn(async () => new Map() as Coat)
  const armory = { regions: () => [], dress: () => dress, paintArms } as unknown as SpartanArmory
  const preparation = new RigPreparation3d({
    loadedFiles: () => ['a'], materialsFor: () => [], armIndex: async () => null,
    piece: async () => null, armory: () => armory, xuid: () => '1',
    weaponKeyFor: () => null, players: () => players(20), shown: () => false,
  })
  preparation.rigLoaded('a')
  for (let i = 0; i < 10; i++) await flush()
  expect(paintArms).toHaveBeenCalledTimes(1)
  preparation.dispose()
})
