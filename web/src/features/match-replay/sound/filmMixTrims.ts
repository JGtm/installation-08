// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * filmMixTrims.ts — BY-EAR MIX TRIMS against the real-game recording, in one table. NOT GAME DATA.
 *
 * Every other level in the sound system is read from the game's own Wwise data. These four are
 * not: they are mix choices made against the real-game recording `origin_sound_testing_clean.mp4`
 * of match 3c1ee069-25dd-41f2-9392-5bc2b0df2e15, measured 2026-12-07 on build test.57 at Dynamic
 * Range Compressed with all sliders at the recording rig's values (ours minus real, relative to
 * the Bandit, `comparison57.txt`). Requested by Jordan on 2026-12-07 ("mix against that film a
 * bit") for the four level differences a day of decoding found no cause for in the data.
 *
 * Each entry names its measured difference and the open data question it stands in for. DELETE AN
 * ENTRY WHEN ITS CAUSE IS DECODED. An empty table restores exactly the behavior without trims.
 *
 * Each trim is added to the sound's (or the layer's) gain in dB before the bus chain and the
 * master compressor, at ONE place per kind:
 *  - `firstPersonShot`: `gameShotSound.withGameShots`, on every layer of the weapon's first-person
 *    event (the followed player's own shot). Third-person and other players' shots are untouched:
 *    only first person was measured. Live and export (both play the built track).
 *  - `layer`: `useReplaySound`'s layered play, on the layers of `stem` whose first take is longer
 *    than `minDurationMs` (the manifest's own `durationMs`, read at load). Live only: the export
 *    does not expand layered stems.
 *  - `event`: `grenadeSound.grenadeBounceEvents`, on the event's own gain. Live and export.
 */

/** One trim: its target, its dB, and why it exists. */
export type FilmMixTrim = (
  | { kind: 'firstPersonShot'; weapon: string }
  | { kind: 'layer'; stem: string; minDurationMs: number }
  | { kind: 'event'; stems: readonly string[] }
) & {
  /** Name for logs and tests. */
  name: string
  /** The trim, dB. */
  db: number
  /** What was measured on the recording, ours minus real. */
  measured: string
  /** The undecoded data question this trim stands in for. */
  openQuestion: string
}

/** THE TABLE. Empty = no trim anywhere. */
export const FILM_MIX_TRIMS: readonly FilmMixTrim[] = [
  {
    name: 's7-first-person-fire',
    kind: 'firstPersonShot',
    weapon: 'hinf_s7_sniper',
    db: 2,
    measured: '-2.2 dB at 0-150 ms (-1.8 to -4.1 across windows), 7 shots',
    openQuestion:
      'loudness normalization via the WEM `akd ` chunk is not decoded; the Bandit chain has normalization on, the S7 chain does not',
  },
  {
    name: 'm41-first-person-fire',
    kind: 'firstPersonShot',
    weapon: 'hinf_m41_spnkr',
    db: 2,
    measured: '-2.0 dB at 0-150 ms, 2 launches',
    openQuestion:
      'loudness normalization via the WEM `akd ` chunk is not decoded; the Bandit chain has normalization on, the M41 chain does not',
  },
  {
    name: 'rocket-blast-debris',
    kind: 'layer',
    stem: 'explosion_rocket',
    // The two long debris layers (takes 2.9 to 7.1 s); every other layer of the blast, the
    // shared 0.92 s tail included, is under 2.5 s.
    minDurationMs: 2500,
    db: -6,
    measured: '+5.2 dB at 1-2 s and +11.1 dB at 2-3 s after the blast (near rocket RX2)',
    openQuestion: 'unexplained; the switch branch and the unit were checked and are right',
  },
  {
    name: 'grenade-bounces',
    kind: 'event',
    stems: ['bounce_frag', 'bounce_plasma', 'bounce_dynamo', 'bounce_spike'],
    db: -4,
    measured: '+10.8, +1.5, +5.5, -2.3 dB on four bounces (mean +3.9)',
    openQuestion: 'the game scales a bounce by impact strength (impulse_scale); not decoded, we play the full authored level',
  },
]

/** What identifies a sound where a trim is applied. Each kind of trim matches only its own site. */
export type FilmMixTarget =
  | { at: 'shot'; weapon: string; firstPerson: boolean }
  | { at: 'layer'; stem: string; durationMs: number | undefined }
  | { at: 'event'; stem: string }

/** filmMixTrimDb — the extra dB the table gives a sound at its site; 0 when no entry matches. */
export function filmMixTrimDb(target: FilmMixTarget, trims: readonly FilmMixTrim[] = FILM_MIX_TRIMS): number {
  let db = 0
  for (const t of trims) {
    if (t.kind === 'firstPersonShot') {
      if (target.at === 'shot' && target.firstPerson && target.weapon === t.weapon) db += t.db
    } else if (t.kind === 'layer') {
      if (target.at === 'layer' && target.stem === t.stem && (target.durationMs ?? 0) > t.minDurationMs) db += t.db
    } else if (target.at === 'event' && t.stems.includes(target.stem)) {
      db += t.db
    }
  }
  return db
}
