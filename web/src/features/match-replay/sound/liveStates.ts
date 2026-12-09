// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

/**
 * The live Wwise states: the ONE table (group id -> state id) the viewer's levels take a state from.
 * Every group starts at NONE (no state chunk applies) until the game sets it, so a group the game
 * never sets contributes nothing. Entries come only from the Library's census of the exe's SetState
 * calls (2026-12-07, CONFIRMED), never a guess or a recording:
 *
 * - global_gamemode (`5922bc5c`), set from the match's mode: arena `288be48a`, btb `2b99caab`
 *   (campaign `01d4e67b`, academy `1d23d2fd`, forge `00bcdbf2` are never a multiplayer match). The
 *   values differ by mode: the Bandit's main take's bus `41c67740` is +4.5 dB and the S7's main take's `5a880943` +4.0
 *   under both; the S7 fire leaf 02505c4d's bus `0dd329b0`
 *   -0.5 under arena and +0.5 under btb.
 * - efea00bf, 68453c02, 2d76c243: only data could set them (the Library is listing those setters):
 *   NONE. MainMenu d6da8d5b, TacMapOpen 33359fd3, live_theater_scrub 151cfd71: NONE in a match.
 * - player_perspective, splitscreen_num_listeners, kill_cam, cinematic_playing,
 *   player_environment_type: no chunk on the chains checked (own Bandit and S7 first-person fire,
 *   the ambience bed) names them; TODO set them when a chain that does is played.
 *
 * The bus offsets come from mix.json (version 3, `MixBus.states`); node-chain state offsets are read
 * in Go (`wwise.Bank.NodeStates`) and not exported: none of the groups above sits on a node of the
 * chains checked.
 */

/** A state offset a bus carries (mix.json 3, `audiomix.State`), property in the AkRTPC_ParameterID space. */
export interface MixState {
  group: string
  state: string
  property: string
  propertyId: number
  value: number
}

/** global_gamemode, FNV-1 of the lowercase name (matched against the bank's own chunks). */
export const GLOBAL_GAMEMODE = '5922bc5c'

/** The game's global_gamemode states (FNV-1 of the name, each found on bus 41c67740's chunk). */
export const GAMEMODE_STATES = {
  arena: '288be48a',
  campaign: '01d4e67b',
  academy: '1d23d2fd',
  forge: '00bcdbf2',
  btb: '2b99caab',
} as const

export type GlobalGamemode = keyof typeof GAMEMODE_STATES

/** What the live states are a function of: the match's mode (undefined: not known, NONE). */
export interface LiveStateInputs {
  gamemode?: GlobalGamemode
}

/**
 * gamemodeOfCategory — global_gamemode for a match. NONE for every match, for now.
 *
 * The exe takes this state from ONE field of the game variant, its game audio mix type
 * (`ManagedGameVariant_SetGameAudioMixType`, variant +0xe2ecc: 1 arena, 2 campaign, 3 academy,
 * 4 forge, 5 btb, anything else none), never from the lobby kind or a name. We do not read that
 * field yet. Guessing it from the mode category (BTB = btb, everything else = arena) was tried
 * in test.64 and moved the mix AWAY from the game: Jordan's reference (a custom game on the
 * "Ranked: Slayer" variant) has no +4.5 dB on the weapon and explosion buses; with the guess the
 * frag tails went from within 1 dB of the game to 2 to 5 dB hot (2026-12-07). So the state stays
 * NONE until the variant's field is read from the match's stored game variant; then this takes
 * that value and nothing else. The category argument is kept for that caller.
 */
export function gamemodeOfCategory(category: string | null | undefined): GlobalGamemode | undefined {
  void category
  return undefined
}

/** liveStatesOf — the live table for a match. */
export function liveStatesOf(inputs: LiveStateInputs): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  if (inputs.gamemode) out.set(GLOBAL_GAMEMODE, GAMEMODE_STATES[inputs.gamemode])
  return out
}

let current: ReadonlyMap<string, string> = new Map()

/** setLiveStates — the open match's live table (`useReplaySound`, from the match's mode category). */
export function setLiveStates(table: ReadonlyMap<string, string>): void {
  current = table
}

/** The live table now. */
export function liveStates(): ReadonlyMap<string, string> {
  return current
}

/** Volume properties a live state adds in dB on a bus: Volume, BusVolume, MakeUpGain, OutputBusVolume. */
const STATE_DB_PROPS = new Set([0x00, 0x05, 0x07, 0x2b])

/**
 * liveStateDb — the dB a bus's states add under the live table. MuteRatio (0x0e) and LPF/HPF are
 * exported, not applied. TODO: apply a live state's MuteRatio and LPF/HPF.
 */
export function liveStateDb(states: ReadonlyArray<MixState> | undefined, table: ReadonlyMap<string, string> = current): number {
  let db = 0
  for (const s of states ?? []) {
    if (table.get(s.group) === s.state && STATE_DB_PROPS.has(s.propertyId)) db += s.value
  }
  return db
}
