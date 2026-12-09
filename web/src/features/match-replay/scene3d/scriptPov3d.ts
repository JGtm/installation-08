// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import type { CameraPov } from './cameraScript3d'
import type { CameraMode3d } from './replayScene3d'

export interface PovApplied { xuid: string; mode: 'fp' | 'tp' }
export interface PovRestore { mode: CameraMode3d; xuid: string | null }
export type PovStep =
  | { kind: 'none' }
  | { kind: 'enter'; to: PovApplied }
  | { kind: 'switch'; to: PovApplied }
  | { kind: 'leave' }

export function povStep(applied: PovApplied | null, wanted: CameraPov | null): PovStep {
  if (!wanted) return applied ? { kind: 'leave' } : { kind: 'none' }
  if (applied?.xuid === wanted.xuid && applied.mode === wanted.mode) return { kind: 'none' }
  const to: PovApplied = { xuid: wanted.xuid, mode: wanted.mode }
  return applied ? { kind: 'switch', to } : { kind: 'enter', to }
}
