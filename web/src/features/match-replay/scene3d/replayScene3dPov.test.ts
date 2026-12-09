// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { expect, it } from 'vitest'
import { ReplayScene3d } from './replayScene3d'
import type { CameraScript } from './cameraScript3d'
import type { PovApplied, PovRestore } from './scriptPov3d'
import type { CameraMode3d } from './replayScene3d'

it('switches the scene into and out of a scripted POV segment', () => {
  const script: CameraScript = { version: 2, matchId: 'm', name: 's', keys: [], povs: [{ from: 1000, to: 3000, xuid: 'a', mode: 'fp' }] }
  let time = 500
  const scene = Object.create(ReplayScene3d.prototype) as {
    mode: CameraMode3d; povXuid: string | null; povRestore: PovRestore | null
    cameraPlacement: { povSegment: PovApplied | null; currentScript: () => CameraScript; scriptTime: () => number }
    applyPov: (xuid: string | null) => void; applyMode: (mode: CameraMode3d) => void; syncScriptPov: () => void
  }
  scene.mode = 'free'
  scene.povXuid = 'previous'
  scene.povRestore = null
  scene.cameraPlacement = { povSegment: null, currentScript: () => script, scriptTime: () => time }
  scene.applyPov = (xuid) => { scene.povXuid = xuid }
  scene.applyMode = (mode) => { scene.mode = mode }
  scene.syncScriptPov()
  expect([scene.mode, scene.povXuid]).toEqual(['free', 'previous'])
  time = 1500
  scene.syncScriptPov()
  expect([scene.mode, scene.povXuid]).toEqual(['fp', 'a'])
  time = 3500
  scene.syncScriptPov()
  expect([scene.mode, scene.povXuid]).toEqual(['free', 'previous'])
})

it('keeps the user tracked camera when they press 1 during a segment and the script then stops', () => {
  const script: CameraScript = { version: 2, matchId: 'm', name: 's', keys: [], povs: [{ from: 1000, to: 3000, xuid: 'a', mode: 'fp' }] }
  const scene = Object.create(ReplayScene3d.prototype) as {
    mode: CameraMode3d; povXuid: string | null; povRestore: PovRestore | null
    exportScene: { held: null }
    cameraPlacement: { povSegment: PovApplied | null; currentScript: () => CameraScript | null; scriptTime: () => number; setScript: (s: CameraScript | null) => void }
    applyPov: (xuid: string | null) => void; applyMode: (mode: CameraMode3d) => void; syncScriptPov: () => void
    setMode: (mode: CameraMode3d) => void; setCameraScript: (s: CameraScript | null) => void
  }
  let current: CameraScript | null = script
  scene.mode = 'free'
  scene.povXuid = 'previous'
  scene.povRestore = null
  scene.exportScene = { held: null }
  scene.cameraPlacement = { povSegment: null, currentScript: () => current, scriptTime: () => 1500, setScript: (s) => { current = s } }
  scene.applyPov = (xuid) => { scene.povXuid = xuid }
  scene.applyMode = (mode) => { scene.mode = mode }
  scene.syncScriptPov()
  expect([scene.mode, scene.povXuid]).toEqual(['fp', 'a'])
  scene.setMode('tp')
  scene.setCameraScript(null)
  expect(scene.mode).toBe('tp')
})
