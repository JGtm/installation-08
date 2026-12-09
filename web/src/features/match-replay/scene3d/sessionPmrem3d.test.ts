// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { expect, it } from 'vitest'

import { disposeSessionPmrem, sessionPmrem } from './sessionPmrem3d'

it('keeps one generator per renderer and use for the session, until the renderer goes', () => {
  const renderer = { compile: () => new Set() } as unknown as THREE.WebGLRenderer
  const capture = sessionPmrem(renderer, 'capture')
  expect(sessionPmrem(renderer, 'capture')).toBe(capture)
  expect(sessionPmrem(renderer, 'reflections')).not.toBe(capture)
  disposeSessionPmrem(renderer)
  expect(sessionPmrem(renderer, 'capture')).not.toBe(capture)
})
