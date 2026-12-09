// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { FlashLights } from './flash3d'
import { hasShownLights, lightAge, lightAt, type ShotLight } from './shotLights3d'

const fn = (input: number, min: number, max: number) => ({ input, function: { input: 0, rangeInput: 0, type: 0, min, max } })
const light: ShotLight = { light: 'a', event: 0, start: 0, delay: [0, 0], duration: [2, 2], camera: 0, offset: [0, 0, 0], flags: 0, override: 0,
 color: { ...fn(0, 0, 1), colors: [[1, 0, 0], [0, 0, 1]] }, intensity: fn(1, 0, 10), radius: fn(2, 1, 5) }

describe('shot cheap lights', () => {
 it('evaluates age and effect scales', () => {
  expect(lightAt(light, 0.25, 0.5, 0.25)).toEqual({ color: [0.75, 0, 0.25], intensity: 5, radius: 2 })
  expect(lightAge(light, 1, false)).toBe(0.5)
  expect(lightAge(light, 2, false)).toBeNull()
  expect(lightAge(light, 3, true)).toBe(0.5)
 })
 it('applies a supplied override as replacement or tint', () => {
  const overridden = { ...light, override: 3 }
  expect(lightAt(overridden, 0.5, 1, 1, { 3: [0.2, 0.4, 0.6] }).color).toEqual([0.2, 0.4, 0.6])
  expect(lightAt({ ...overridden, flags: 1 }, 0.5, 1, 1, { 3: [0.2, 0.4, 0.6] }).color).toEqual([0.1, 0, 0.3])
 })
 it('suppresses the fallback only for a light shown in that view', () => {
  expect(hasShownLights(undefined, true)).toBe(false)
  expect(hasShownLights([{ ...light, camera: 2 }], true)).toBe(false)
  expect(hasShownLights([{ ...light, camera: 2 }], false)).toBe(true)
 })
})
describe('fixed flash pool', () => {
 afterEach(() => { delete (globalThis as {window?: unknown}).window })
 it('reads a valid override once per construction', () => {
  Object.assign(globalThis, { window: { __it3dFlashPool: 6 } })
  const scene = new THREE.Scene(), pool = new FlashLights(scene)
  expect(scene.children.length).toBe(6)
  ;(window as Window).__it3dFlashPool = 2
  expect(scene.children.length).toBe(6)
  pool.dispose()
  const other = new FlashLights(scene)
  expect(scene.children.length).toBe(2)
  other.dispose()
 })
 it('ignores invalid overrides', () => {
  Object.assign(globalThis, { window: { __it3dFlashPool: 17 } })
  const scene = new THREE.Scene(), pool = new FlashLights(scene)
  expect(scene.children.length).toBe(4)
  pool.dispose()
 })
})

