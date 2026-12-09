// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * renderProfile3d.ts — the scene frame's script time, step by step.
 *
 * The loop marks the end of each step; each duration feeds a smoothed average, with no
 * allocation. The cadence reader rereads the profile a few times per second.
 */

/**
 * A frame's steps, in the order `replayScene3d.render` closes them (short codes, shown as-is):
 * `av` placeAvatars; `cam` the camera (placeCamera, hero lights, scope, arms, retagTags); `act`
 * action.update and the free or orbit camera's step; `shd` the shadows, haze light, pad glow and the
 * motion and forge poses; `draw` the composer and the minimap; `lbl` the labels.
 */
export const PROFILE_STEPS = ['av', 'cam', 'act', 'shd', 'draw', 'lbl'] as const

export interface RenderProfile {
  /** Each step's smoothed duration, in milliseconds, in `PROFILE_STEPS`'s order. */
  ms: Float32Array
  /**
   * Each step's RAW, unsmoothed duration of the frame in progress, in `PROFILE_STEPS`'s order,
   * for the slow-frame log (`slowFrames3d`); `markStep` writes it, nothing reads it back.
   */
  raw: Float32Array
  /** The last frame's draw calls and triangles, across every pass. */
  calls: number
  triangles: number
  /** The renderer's live geometries and textures (`renderer.info.memory`). */
  geometries: number
  textures: number
  /** The drawing buffer: pixel ratio and size in device pixels. */
  pixelRatio: number
  width: number
  height: number
  /**
   * What each pass drew at the last frame: the shadow updates, the composer's passes (the scene
   * without its shadows), the minimap. `gpuMs`: the pass's own GPU time (ms, smoothed, nested passes
   * excluded; `passGpuTimer3d`), undefined without the timer extension or until timed. `cpuMs`: the
   * main thread's own time in the pass (ms, smoothed, nested passes excluded; `PassCpuBook`), undefined
   * until timed.
   */
  passes: Record<PassCostName, { calls: number; triangles: number; gpuMs?: number; cpuMs?: number }>
  /** The GPU time of the last measured frame's draws (ms, smoothed); null without a GPU timer. */
  gpuMs: number | null
  /** The GPU time of the bloom pass alone (`passes.bloom.gpuMs`); null with bloom off or without a GPU timer. */
  bloomGpuMs: number | null
}

/**
 * The passes the profile breaks the draws into, in drawing order. `autoExposure` (its metering
 * render, every few frames) carries only a GPU time: its draws are not counted apart.
 */
export const PASS_COST_NAMES = ['autoExposure', 'shadow', 'scene', 'outlineMask', 'ao', 'taa', 'afterAo', 'volumetric', 'bloom', 'output', 'grade', 'cas', 'smaa', 'outlineLine', 'minimap'] as const
export type PassCostName = (typeof PASS_COST_NAMES)[number]

const SMOOTHING = 0.1

export function newProfile(): RenderProfile {
  return { ms: new Float32Array(PROFILE_STEPS.length), raw: new Float32Array(PROFILE_STEPS.length), calls: 0, triangles: 0, geometries: 0, textures: 0, pixelRatio: 1, width: 0, height: 0, passes: Object.fromEntries(PASS_COST_NAMES.map((n) => [n, { calls: 0, triangles: 0 }])) as RenderProfile['passes'], gpuMs: null, bloomGpuMs: null }
}

/** markStep closes step `step` started at `start` (ms) and returns the closing instant, the start of the next one. */
export function markStep(profile: RenderProfile, step: number, start: number): number {
  const end = performance.now()
  profile.raw[step] = end - start
  profile.ms[step] += (end - start - profile.ms[step]) * SMOOTHING
  return end
}

/** formatProfile: a line "av 1.2 · act 0.4 · ... · 812 calls · 1.9M tri". */
export function formatProfile(profile: RenderProfile): string {
  const steps = PROFILE_STEPS.map((name, i) => `${name} ${profile.ms[i].toFixed(1)}`).join(' · ')
  return `${steps} · ${profile.calls} calls · ${(profile.triangles / 1e6).toFixed(2)}M tri`
}
