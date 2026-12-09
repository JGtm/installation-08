// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
const levels = [
  'replay-3d-level-exposure', 'replay-3d-level-grade', 'replay-3d-level-bloom',
  'replay-3d-level-haze', 'replay-3d-level-sky-light', 'replay-3d-volumetric-light',
  // The drawer's "Map effects" switch (useReplay3dLook LEVEL_EFFECTS_KEY), read as a match opens.
  'replay-3d-map-effects',
]
const defaults = ['replay-3d-reflections', 'replay-3d-shadows', 'replay-3d-occlusion', 'replay-3d-bloom']

export function lookKeys(look) {
  return Object.fromEntries([...levels.map((key) => [key, look === 'all' ? 'true' : null]), ...defaults.map((key) => [key, null])])
}
