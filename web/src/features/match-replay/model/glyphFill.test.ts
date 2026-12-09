// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { expect, it } from 'vitest'
import { interiorMask } from './glyphFill'

/** A glyph drawn as text rows: '#' is ink (alpha 255), '.' is clear. */
function alphaOf(rows: string[]): { alpha: number[]; w: number; h: number } {
  return { alpha: rows.join('').split('').map((c) => (c === '#' ? 255 : 0)), w: rows[0].length, h: rows.length }
}

function maskRows(rows: string[]): string[] {
  const { alpha, w, h } = alphaOf(rows)
  const mask = interiorMask(alpha, w, h)
  return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (mask[y * w + x] ? 'X' : '.')).join(''))
}

it('fills the inside of a closed outline, ink included, and leaves the outside clear', () => {
  expect(maskRows([
    '.......',
    '.#####.',
    '.#...#.',
    '.#.#.#.',
    '.#####.',
    '.......',
  ])).toEqual([
    '.......',
    '.XXXXX.',
    '.XXXXX.',
    '.XXXXX.',
    '.XXXXX.',
    '.......',
  ])
})

it('leaves an open outline unfilled: the outside reaches in through the gap', () => {
  expect(maskRows([
    '.......',
    '.##.##.',
    '.#...#.',
    '.#####.',
    '.......',
  ])).toEqual([
    '.......',
    '.XX.XX.',
    '.X...X.',
    '.XXXXX.',
    '.......',
  ])
})

it('treats faint pixels as clear: the flood passes through alpha under the wall', () => {
  const w = 5, h = 5
  const alpha = new Array(w * h).fill(0)
  for (let i = 0; i < 5; i++) { alpha[w + i] = 255; alpha[3 * w + i] = 255 }
  alpha[2 * w] = 30; alpha[2 * w + 4] = 255
  const mask = interiorMask(alpha, w, h)
  expect(mask[2 * w + 2]).toBe(0) // reached through the faint pixel at the left edge
})
