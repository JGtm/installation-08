// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * introSound.ts — THE INTRO MUSIC of the replay (item 7 of the backlog, decision D-8 of 2026-09-26).
 *
 * THE WHOLE MULTIPLAYER THEME, FROM THE INSTALL, OR SILENCE. The source is the theme's own rise
 * (`402178411`, `sb_130_mus_multiplayer_global`, 16 s in 4 channels, `FootstepManifest.intro`,
 * `internal/footstepsounds/intro.go`), entered at R − 1 s (`INTRO_THEME_START_S`), where R is
 * the RESOLUTION of the rise, its last strong attack (3.19 s in the source, measured
 * 2026-09-27), so it lands that resolution on the kickoff and rings out on the game's own decay.
 * The replay preamble lasts one second (`LEAD_IN_MS`): launched at the start of playback, the
 * theme therefore lands its resolution on the kickoff, at 1x. AN INSTALL WHOSE BANK LACKS THE
 * THEME (`footstepsounds.SilentNoIntro`) IS SILENT: there is no shipped stand-in any more (the
 * three-second excerpt this file used to fall back to was removed, 2026-12-07).
 *
 * WHEN IT GOES OUT, AND WHEN IT STAYS SILENT:
 *  - only at THE START FROM THE PREAMBLE ("Play" at open, "Restart",
 *    "Play" on a finished replay) — that is playback that knows it (`useReplayPlayback`,
 *    option `onStarted`). Never on a resume, a drag, a jump, a tactical link or an
 *    automatic playback;
 *  - through the ORDINARY PATH of the player (`playFrom`, voice ceiling included): sound off or
 *    speed beyond SOUND_MAX_SPEED, it stays silent like everything else;
 *  - NO THEME IN THE INSTALL'S MANIFEST: silent, same as sound off;
 *  - ABSENT FROM THE EXPORT: a clip starts where the user frames it, not at the preamble. It is
 *    nonetheless shelved as MUSIC in the export families (`exportSoundFamilies.ts`, by
 *    `INTRO_MUSIC_STEM`, kept only as that classification's name), so that the classification
 *    stays true the day it would enter.
 *
 * A LATE BUFFER STAYS ALIGNED (A4.9, DA-9). At the first "Play" after a reload, the
 * audio player is born in that click and the theme is not yet decoded: the ordinary path
 * was skipping it. `playIntroAligned` therefore waits for the decoding, then enters the buffer with an
 * OFFSET equal to the wall time elapsed since the gesture. The buffer plays in real time, without
 * acceleration, so that offset is also that of the buffer, and the resolution stays where it
 * would have landed. If the wait exceeds what was left of the on-screen preamble
 * (`introLateBoundS`), the kickoff is past: silence, never a rise offset from its
 * image.
 */
import { LEAD_IN_MS } from '../model/replayWindow'
import { MUSIC_STAND_IN } from './gameAudioSettings'
import type { ReplayAudioPlayer } from './replayAudio'

/**
 * The export's classification name for the intro theme (`exportSoundFamilies.ts`'s "music"
 * family): no longer a playable file (the shipped excerpt it once named is removed), kept only
 * as the label the export's voice/music toggle recognizes.
 */
export const INTRO_MUSIC_STEM = 'intro_music_01'


/** The admitted delay, in seconds: the duration of the preamble ON SCREEN at that speed (1 s at 1x). */
export function introLateBoundS(speed: number): number {
  return LEAD_IN_MS / 1000 / speed
}

/**
 * Where in the whole theme the intro starts (`FootstepManifest.intro`, `internal/footstepsounds/
 * intro.go`): the theme's own resolution R minus one second, so its resolution lands on the
 * kickoff and it rings out after on the game's own decay (-17 dB at 4 s, -36 dB at 12.5 s,
 * silent by 14 s, measured 2026-11-19).
 */
export const INTRO_THEME_START_S = 3.19 - 1

/** One file the intro can play, and where in it the intro starts. */
export interface IntroSource {
  url: string
  startS: number
}

/**
 * playIntroAligned plays the given source immediately if it is decoded, otherwise as soon as it
 * is, entered at the moment it should have gone out, or not at all beyond the bound (cf. the
 * header). `nowMs` is the wall clock, injected by the tests.
 */
export async function playIntroAligned(
  player: Pick<ReplayAudioPlayer, 'isLoaded' | 'whenLoaded' | 'playFrom'>,
  url: string,
  speed: number,
  nowMs: () => number = () => performance.now(),
): Promise<void> {
  return playIntroFrom(player, [{ url, startS: 0 }], speed, nowMs)
}

/**
 * playIntroFrom is playIntroAligned over SOURCES in order of preference: the first that decodes
 * plays, entered at its start plus the wait, within the same bound; one that fails to load hands
 * over to the next. The app calls it with exactly one source today (the whole theme, when the
 * install's manifest has it) — the fallback-over-several-sources shape stays general rather than
 * collapsed to one, since it costs nothing and `playIntroFrom`'s own test exercises it.
 */
export async function playIntroFrom(
  player: Pick<ReplayAudioPlayer, 'isLoaded' | 'whenLoaded' | 'playFrom'>,
  sources: readonly IntroSource[],
  speed: number,
  nowMs: () => number = () => performance.now(),
): Promise<void> {
  const first = sources[0]
  if (!first) return
  if (player.isLoaded(first.url)) return player.playFrom(first.url, first.startS, MUSIC_STAND_IN)
  const geste = nowMs()
  for (const s of sources) {
    await player.whenLoaded(s.url)
    if (!player.isLoaded(s.url)) continue
    const retardS = (nowMs() - geste) / 1000
    if (retardS <= introLateBoundS(speed)) player.playFrom(s.url, s.startS + retardS, MUSIC_STAND_IN)
    return
  }
}
