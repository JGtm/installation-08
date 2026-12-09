// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dPerf — the PERFORMANCE switches of the 3D view's drawer: one persisted flag per
 * frame-rate knob that was only a console knob (`perfToggles3d` PERF_DRAWER_ORDER), on by default.
 *
 * Persisted like the lighting settings (`usePersistedFlag`); the 3D view reads them on its own
 * side (`currentPerfToggles`, each frame, through the preference subscription), so a flip is live.
 */
import { useMemo } from 'react'

import { PERF_DRAWER_KEYS, type PerfDrawerKnob } from '../scene3d/perfToggles3d'
import { usePersistedFlag } from './useReplaySettings'

export interface Replay3dPerf {
  perf: Readonly<Record<PerfDrawerKnob, boolean>>
  toggle: Readonly<Record<PerfDrawerKnob, () => void>>
}

export function useReplay3dPerf(): Replay3dPerf {
  const [backFaces, toggleBackFaces] = usePersistedFlag(PERF_DRAWER_KEYS.backFaces, true)
  const [shadows, toggleShadows] = usePersistedFlag(PERF_DRAWER_KEYS.shadows, true)
  const [lightCones, toggleLightCones] = usePersistedFlag(PERF_DRAWER_KEYS.lightCones, true)
  const [outline, toggleOutline] = usePersistedFlag(PERF_DRAWER_KEYS.outline, true)
  const [smaa, toggleSmaa] = usePersistedFlag(PERF_DRAWER_KEYS.smaa, true)
  const [probeVolumes, toggleProbeVolumes] = usePersistedFlag(PERF_DRAWER_KEYS.probeVolumes, true)
  const [labels, toggleLabels] = usePersistedFlag(PERF_DRAWER_KEYS.labels, true)
  const perf = useMemo(
    () => ({ backFaces, shadows, lightCones, outline, smaa, probeVolumes, labels }),
    [backFaces, shadows, lightCones, outline, smaa, probeVolumes, labels],
  )
  const toggle = useMemo(
    () => ({
      backFaces: toggleBackFaces,
      shadows: toggleShadows,
      lightCones: toggleLightCones,
      outline: toggleOutline,
      smaa: toggleSmaa,
      probeVolumes: toggleProbeVolumes,
      labels: toggleLabels,
    }),
    [toggleBackFaces, toggleShadows, toggleLightCones, toggleOutline, toggleSmaa, toggleProbeVolumes, toggleLabels],
  )
  return { perf, toggle }
}
