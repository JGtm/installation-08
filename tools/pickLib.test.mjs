// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// pickLib.test.mjs — node --test tools/pickLib.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickExpression, pixelToNdc, rayFromCamera, raySphere, rayTriangle, unproject } from './pickLib.mjs'

const close = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`))

test('pixelToNdc maps the canvas rect, not the window, to [-1, 1] with y up', () => {
  const rect = { left: 100, top: 50, width: 800, height: 400 }
  close(pixelToNdc(100, 50, rect), [-1, 1])
  close(pixelToNdc(900, 450, rect), [1, -1])
  close(pixelToNdc(500, 250, rect), [0, 0])
})

// A perspective camera at (1, 2, 3) looking down -Z, vertical fov 90, aspect 2, near 0.1, far 100.
function perspective() {
  const near = 0.1, far = 100, f = 1 / Math.tan(Math.PI / 4), aspect = 2
  const p = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0]
  // Inverse of that projection (column-major), as three's projectionMatrixInverse holds it.
  const inv = [aspect / f, 0, 0, 0, 0, 1 / f, 0, 0, 0, 0, 0, (near - far) / (2 * far * near), 0, 0, -1, (far + near) / (2 * far * near)]
  const world = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1]
  return { p, inv, world }
}

test('unproject inverts the projection', () => {
  const { p, inv } = perspective()
  const v = unproject(p, [0.3, -0.2, -5])
  close(unproject(inv, v), [0.3, -0.2, -5])
})

test('rayFromCamera: center goes straight ahead from the camera, a corner along the frustum edge', () => {
  const { inv, world } = perspective()
  const c = rayFromCamera([0, 0], inv, world, true)
  close(c.origin, [1, 2, 3])
  close(c.dir, [0, 0, -1])
  // NDC (1, 1) at fov 90, aspect 2: direction (2, 1, -1) normalized.
  const k = rayFromCamera([1, 1], inv, world, true)
  const n = Math.hypot(2, 1, 1)
  close(k.dir, [2 / n, 1 / n, -1 / n])
})

test('rayTriangle hits both faces with barycentrics, misses outside', () => {
  const a = [0, 0, -5], b = [1, 0, -5], c = [0, 1, -5]
  const hit = rayTriangle([0.25, 0.25, 0], [0, 0, -1], a, b, c)
  assert.ok(hit)
  close([hit.t, hit.u, hit.v], [5, 0.25, 0.25])
  assert.ok(rayTriangle([0.25, 0.25, -10], [0, 0, 1], a, b, c))
  assert.equal(rayTriangle([0.8, 0.8, 0], [0, 0, -1], a, b, c), null)
  assert.equal(rayTriangle([0.25, 0.25, -10], [0, 0, -1], a, b, c), null)
})

test('raySphere gives the foot distance and the pass distance', () => {
  const s = raySphere([0, 0, 0], [0, 0, -1], [3, 0, -10], 1)
  close([s.along, s.miss], [10, 2])
})

test('pickExpression is one self-contained expression', () => {
  const expr = pickExpression(10, 20, { cap: 30 })
  assert.doesNotThrow(() => new Function(`return ${expr}`))
  assert.match(expr, /"cap":30/)
  assert.match(expr, /"budgetMs":200/)
})
