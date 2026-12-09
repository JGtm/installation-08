// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * soundDebugHook.ts — `window.__it3dSound`, following the `window.__it3dLateLinks` /
 * `window.__it3dLateLinks` pattern (lateLinks3d.ts): whether each master bus's
 * game compressor (masterBus.ts) is running, bypassed (Dynamic Mode) or never loaded, its current
 * and peak gain reduction, and the game's own audio settings.
 *
 * Before this hook nobody could tell, on a running app, whether the compressor actually loaded: it
 * lives in `ReplayAudioPlayer`'s closure and a failed `audioWorklet.addModule` only logged a
 * `console.warn` (Jordan, 2026-12-07, hearing a mix that could equally be compressed or not).
 */
import type { MasterCompressor } from './masterBus'
import type { GameAudioSettings } from './gameAudioSettings'

/** One master bus's compressor state, read live (the fields are getters onto the live compressor). */
export interface SoundBusDebug {
  /** 'loading' until the worklet module settles, then 'worklet' (running) or 'passthrough'
   *  (addModule failed, or this context has no AudioWorklet support). */
  compressor: 'loading' | 'worklet' | 'passthrough'
  /** Dynamic Mode: the compressor is wired but bypassed (gameAudioSettings.compressorRuns). */
  bypassed: boolean
  /** Current gain reduction in dB (0 or negative; 0 when idle or not running). */
  reductionDb: number
  /** The most negative reductionDb seen since this compressor was created. */
  maxReductionDb: number
  /** Set when `compressor` is 'passthrough' because the worklet module failed to load. */
  error?: string
}

export interface SoundDebugHook {
  own: SoundBusDebug
  world: SoundBusDebug
  /** The game's own audio settings (Dynamic Range and the sliders), null before any have loaded. */
  settings: GameAudioSettings | null
  /**
   * The live mix as the speakers get it (zone reverb included), as one audio track: the same
   * recording faucet the viewer's Record uses (`ReplayAudioPlayer.recordingTrack`). For measuring the
   * mix against a real game recording over the dev port; null where the browser cannot make one.
   */
  recordingTrack(): MediaStreamTrack | null
}

declare global {
  interface Window {
    __it3dSound?: SoundDebugHook
  }
}

function busDebug(c: MasterCompressor): SoundBusDebug {
  return {
    get compressor() {
      return c.status()
    },
    get bypassed() {
      return c.bypassed()
    },
    get reductionDb() {
      return c.reductionDb()
    },
    get maxReductionDb() {
      return c.maxReductionDb()
    },
    get error() {
      return c.error()
    },
  }
}

/**
 * installSoundDebugHook publishes `window.__it3dSound`, reading `world` and `own` live (their
 * getters call straight through to the compressors, so the hook never goes stale) and `getSettings`
 * for the current game audio settings. Called once per `ReplayAudioPlayer`.
 */
export function installSoundDebugHook(world: MasterCompressor, own: MasterCompressor, getSettings: () => GameAudioSettings | null, recordingTrack: () => MediaStreamTrack | null = () => null): () => void {
  if (typeof window === 'undefined') return () => {}
  const hook: SoundDebugHook = {
    world: busDebug(world),
    own: busDebug(own),
    get settings() {
      return getSettings()
    },
    recordingTrack,
  }
  window.__it3dSound = hook
  // The player's dispose takes its hook down (it holds the player), unless a newer player's
  // replaced it already.
  return () => {
    if (window.__it3dSound === hook) delete window.__it3dSound
  }
}
