// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * layerFilters.ts — A LAYER'S OWN LOW-PASS AND HIGH-PASS OVER DISTANCE: the attenuation curves an
 * event sound's layer carries (`internal/eventsounds`, events.json 23: `falloffs[*].lowPass` and
 * `highPass`, Wwise filter values 0..100 by distance) read at the listener's distance and turned
 * into biquad cutoffs by the game's own map (`wwiseMath.filterCutoffHz`, CONFIRMED from the exe).
 *
 * No Web Audio here: pure numbers, testable (layerFilters.test.ts). The player
 * (`replayAudio.ts`) builds one Butterworth biquad per curve a voice has, when the voice is made.
 */
import { curveValueAt, type SoundFalloff, type SoundListener, type SoundSource } from './soundSpatial'
import { filterCutoffHz } from './wwiseMath'

/** The filter curves a voice follows; a voice with neither has no filter of its own. */
export interface VoiceFilterCurves {
  lowPass?: SoundFalloff
  highPass?: SoundFalloff
}

/** The cutoffs at one distance, Hz; null when that filter is bypassed there (value <= 0.1) or absent. */
export interface VoiceCutoffs {
  lowpassHz: number | null
  highpassHz: number | null
}

/** hasFilterCurves — whether a layer carries a low-pass or high-pass curve of its own. */
export function hasFilterCurves(c: VoiceFilterCurves): boolean {
  return (c.lowPass?.length ?? 0) > 0 || (c.highPass?.length ?? 0) > 0
}

/** voiceCutoffsAt — a voice's low-pass and high-pass cutoffs at a distance in world units. */
export function voiceCutoffsAt(c: VoiceFilterCurves, distance: number): VoiceCutoffs {
  return {
    lowpassHz: c.lowPass && c.lowPass.length > 0 ? filterCutoffHz('lowpass', curveValueAt(c.lowPass, distance)) : null,
    highpassHz: c.highPass && c.highPass.length > 0 ? filterCutoffHz('highpass', curveValueAt(c.highPass, distance)) : null,
  }
}

/**
 * listenerDistance — the distance the attenuation curves are read at: in 3D when both ends have a
 * height, else in the ground plane (the same distance `spatialOf` reads the volume falloff at).
 */
export function listenerDistance(listener: SoundListener, source: SoundSource): number {
  const dz = source.z !== undefined && listener.z !== undefined ? source.z - listener.z : 0
  return Math.hypot(source.x - listener.x, source.y - listener.y, dz)
}
