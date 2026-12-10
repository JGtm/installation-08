// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * dispositionPalette: the game's own team colors, the UI globals' Disposition Colors catalog
 * (`wigl 000038cb -> dcgd a8677112`, read with the Library's `libtool tag`; Library
 * docs/research/shield-break.md "The Disposition Colors palette"). Halo stores the friend and foe
 * colors as player settings, indices into these lists (`FriendlyColorIndex`, `EnemyColorIndex`,
 * exe 0x143ba76f0 / 0x143ba7830, the getter defaulting to 0); the viewer's settings do the same.
 *
 * Each entry is one of 16 named colors with one color per consumer: the in-world, outline and fx
 * colors are linear RGB (each in-world color is its bitmap color decoded from sRGB, so the
 * catalog's "sRGB" and "Linear" group labels are swapped: INFERRED from that identity), and the
 * HUD's bitmap, kill feed, motion tracker, text and navpoint colors are sRGB. Friendly and Enemy
 * hold the same 16 names in different orders, and a few fx values differ between the two lists by
 * up to 0.004, so each list keeps its own values. Generated from the tag (2026-12-01).
 */

/** A linear RGB color. */
export type LinearRgb = readonly [number, number, number]

/** One entry of a disposition list: a named color, one color per consumer. */
export interface DispositionEntry {
  /** The entry's StringID name (`libtool hash` resolves all 16). */
  name: string
  /** The color of things in the world (flag banners, objective zones, crowns), linear. */
  inWorld: LinearRgb
  /** The player outline's color, linear. */
  outline: LinearRgb
  /** The effects' Team Color slot (shields, their arcs and break, sparks, thrusters), linear. */
  fx: LinearRgb
  /** The HUD's colors, sRGB hex: identical on every entry of the catalog. */
  bitmap: string
  killFeed: string
  motionTracker: string
  text: string
  navpoint: string
}

const FRIENDLY_ENTRIES: readonly DispositionEntry[] = [
  { name: 'light_blue', inWorld: [0.06662595, 0.4793202, 0.9911021], outline: [0.06666259, 0.4793202, 0.9911021], fx: [0.06662595, 0.4793202, 0.9911021],
    bitmap: '#49b8fe', killFeed: '#49b8fe', motionTracker: '#49b8fe', text: '#49b8fe', navpoint: '#49b8fe' },
  { name: 'blue', inWorld: [0.04373503, 0.3371637, 1], outline: [0.04373503, 0.3371637, 1], fx: [0.04373503, 0.3371637, 1],
    bitmap: '#3b9dff', killFeed: '#3b9dff', motionTracker: '#3b9dff', text: '#3b9dff', navpoint: '#3b9dff' },
  { name: 'light_mint', inWorld: [0.2541521, 1, 0.5149177], outline: [0.2541521, 1, 0.5149177], fx: [0.2541521, 1, 0.5149177],
    bitmap: '#8affbe', killFeed: '#8affbe', motionTracker: '#8affbe', text: '#8affbe', navpoint: '#8affbe' },
  { name: 'mint', inWorld: [0.01680738, 0.8468732, 0.2050787], outline: [0.01680738, 0.8468732, 0.2050787], fx: [0.01680738, 0.8468732, 0.2050787],
    bitmap: '#23ed7d', killFeed: '#23ed7d', motionTracker: '#23ed7d', text: '#23ed7d', navpoint: '#23ed7d' },
  { name: 'light_green', inWorld: [0.3613068, 0.7011019, 0.1221388], outline: [0.3613068, 0.7011019, 0.1221388], fx: [0.3613068, 0.7011019, 0.1221388],
    bitmap: '#a2da62', killFeed: '#a2da62', motionTracker: '#a2da62', text: '#a2da62', navpoint: '#a2da62' },
  { name: 'green', inWorld: [0.2746773, 0.8468732, 0.01680738], outline: [0.2746773, 0.8468732, 0.01680738], fx: [0.2746773, 0.8468732, 0.01680738],
    bitmap: '#8fed23', killFeed: '#8fed23', motionTracker: '#8fed23', text: '#8fed23', navpoint: '#8fed23' },
  { name: 'light_yellow', inWorld: [0.9734453, 0.9130986, 0.1070231], outline: [0.9734453, 0.9130986, 0.1070231], fx: [0.8468732, 0.791298, 0.09305897],
    bitmap: '#fcf55c', killFeed: '#fcf55c', motionTracker: '#fcf55c', text: '#fcf55c', navpoint: '#fcf55c' },
  { name: 'yellow', inWorld: [1, 0.8227857, 0], outline: [1, 0.8227857, 0], fx: [1, 0.8227857, 0],
    bitmap: '#ffea00', killFeed: '#ffea00', motionTracker: '#ffea00', text: '#ffea00', navpoint: '#ffea00' },
  { name: 'light_orange', inWorld: [0.7156935, 0.09758735, 0.0409152], outline: [0.7156935, 0.09758735, 0.0409152], fx: [0.838799, 0.1169707, 0.04970657],
    bitmap: '#dc5839', killFeed: '#dc5839', motionTracker: '#dc5839', text: '#dc5839', navpoint: '#dc5839' },
  { name: 'orange', inWorld: [0.7011019, 0.04231141, 0.001214108], outline: [0.7011019, 0.04231141, 0.001214108], fx: [0.9386857, 0.05612849, 0.001517635],
    bitmap: '#da3a04', killFeed: '#da3a04', motionTracker: '#da3a04', text: '#da3a04', navpoint: '#da3a04' },
  { name: 'light_red', inWorld: [0.9911021, 0.0409152, 0.0409152], outline: [0.9911021, 0.0409152, 0.0409152], fx: [0.9911021, 0.1499598, 0.1499598],
    bitmap: '#fe3939', killFeed: '#fe3939', motionTracker: '#fe3939', text: '#fe3939', navpoint: '#fe3939' },
  { name: 'red', inWorld: [0.6866853, 0.05286065, 0.05286065], outline: [0.6866853, 0.05286065, 0.05286065], fx: [0.838799, 0.05780544, 0.05780544],
    bitmap: '#d84141', killFeed: '#d84141', motionTracker: '#d84141', text: '#d84141', navpoint: '#d84141' },
  { name: 'light_pink', inWorld: [0.9386857, 0.3231432, 0.7991027], outline: [0.9386857, 0.3231432, 0.7991027], fx: [0.9386857, 0.3231432, 0.7991027],
    bitmap: '#f89ae7', killFeed: '#f89ae7', motionTracker: '#f89ae7', text: '#f89ae7', navpoint: '#f89ae7' },
  { name: 'pink', inWorld: [0.5520114, 0.04231141, 0.4125426], outline: [0.5520114, 0.04231141, 0.4125426], fx: [0.8307699, 0.07818743, 0.6239604],
    bitmap: '#c43aac', killFeed: '#c43aac', motionTracker: '#c43aac', text: '#c43aac', navpoint: '#c43aac' },
  { name: 'light_purple', inWorld: [0.2746773, 0.1356333, 0.4019778], outline: [0.2746773, 0.1356333, 0.4019778], fx: [0.4232677, 0.1559265, 0.6653873],
    bitmap: '#8f67aa', killFeed: '#8f67aa', motionTracker: '#8f67aa', text: '#8f67aa', navpoint: '#8f67aa' },
  { name: 'purple', inWorld: [0.2663556, 0.04231141, 0.5520114], outline: [0.2663556, 0.04231141, 0.5520114], fx: [0.3712377, 0.05780544, 0.7681512],
    bitmap: '#8d3ac4', killFeed: '#8d3ac4', motionTracker: '#8d3ac4', text: '#8d3ac4', navpoint: '#8d3ac4' },
]

const ENEMY_ENTRIES: readonly DispositionEntry[] = [
  { name: 'light_red', inWorld: [0.9911021, 0.0409152, 0.0409152], outline: [0.9911021, 0.0409152, 0.0409152], fx: [0.9911021, 0.1499598, 0.1499598],
    bitmap: '#fe3939', killFeed: '#fe3939', motionTracker: '#fe3939', text: '#fe3939', navpoint: '#fe3939' },
  { name: 'red', inWorld: [0.6866853, 0.05286065, 0.05286065], outline: [0.6866853, 0.05286065, 0.05286065], fx: [0.8424228, 0.05794421, 0.05794421],
    bitmap: '#d84141', killFeed: '#d84141', motionTracker: '#d84141', text: '#d84141', navpoint: '#d84141' },
  { name: 'light_pink', inWorld: [0.9386857, 0.3231432, 0.7991027], outline: [0.9386857, 0.3231432, 0.7991027], fx: [0.9386857, 0.3231432, 0.7991027],
    bitmap: '#f89ae7', killFeed: '#f89ae7', motionTracker: '#f89ae7', text: '#f89ae7', navpoint: '#f89ae7' },
  { name: 'pink', inWorld: [0.5520114, 0.04231141, 0.4125426], outline: [0.5520114, 0.04231141, 0.4125426], fx: [0.8306996, 0.07729081, 0.624545],
    bitmap: '#c43aac', killFeed: '#c43aac', motionTracker: '#c43aac', text: '#c43aac', navpoint: '#c43aac' },
  { name: 'light_purple', inWorld: [0.2746773, 0.1356333, 0.4019778], outline: [0.2746773, 0.1356333, 0.4019778], fx: [0.4237627, 0.1569583, 0.6680328],
    bitmap: '#8f67aa', killFeed: '#8f67aa', motionTracker: '#8f67aa', text: '#8f67aa', navpoint: '#8f67aa' },
  { name: 'purple', inWorld: [0.2663556, 0.04231141, 0.5520114], outline: [0.2663556, 0.04231141, 0.5520114], fx: [0.3691872, 0.05864655, 0.7651259],
    bitmap: '#8d3ac4', killFeed: '#8d3ac4', motionTracker: '#8d3ac4', text: '#8d3ac4', navpoint: '#8d3ac4' },
  { name: 'light_blue', inWorld: [0.06662595, 0.4793202, 0.9911021], outline: [0.06662595, 0.4793202, 0.9911021], fx: [0.06662595, 0.4793202, 0.9911021],
    bitmap: '#49b8fe', killFeed: '#49b8fe', motionTracker: '#49b8fe', text: '#49b8fe', navpoint: '#49b8fe' },
  { name: 'blue', inWorld: [0.04373503, 0.3371637, 1], outline: [0.04373503, 0.3371637, 1], fx: [0.04373503, 0.3371637, 1],
    bitmap: '#3b9dff', killFeed: '#3b9dff', motionTracker: '#3b9dff', text: '#3b9dff', navpoint: '#3b9dff' },
  { name: 'light_mint', inWorld: [0.2541521, 1, 0.5149177], outline: [0.2541521, 1, 0.5149177], fx: [0.2541521, 1, 0.5149177],
    bitmap: '#8affbe', killFeed: '#8affbe', motionTracker: '#8affbe', text: '#8affbe', navpoint: '#8affbe' },
  { name: 'mint', inWorld: [0.01680738, 0.8468732, 0.2050787], outline: [0.01680738, 0.8468732, 0.2050787], fx: [0.01680738, 0.8468732, 0.2050787],
    bitmap: '#23ed7d', killFeed: '#23ed7d', motionTracker: '#23ed7d', text: '#23ed7d', navpoint: '#23ed7d' },
  { name: 'light_green', inWorld: [0.3613068, 0.7011019, 0.1221388], outline: [0.3613068, 0.7011019, 0.1221388], fx: [0.3613068, 0.7011019, 0.1221388],
    bitmap: '#a2da62', killFeed: '#a2da62', motionTracker: '#a2da62', text: '#a2da62', navpoint: '#a2da62' },
  { name: 'green', inWorld: [0.2746773, 0.8468732, 0.01680738], outline: [0.2746773, 0.8468732, 0.01680738], fx: [0.2746773, 0.8468732, 0.01680738],
    bitmap: '#8fed23', killFeed: '#8fed23', motionTracker: '#8fed23', text: '#8fed23', navpoint: '#8fed23' },
  { name: 'light_yellow', inWorld: [0.9734453, 0.9130986, 0.1070231], outline: [0.9734453, 0.9130986, 0.1070231], fx: [0.8468732, 0.791298, 0.09305897],
    bitmap: '#fcf55c', killFeed: '#fcf55c', motionTracker: '#fcf55c', text: '#fcf55c', navpoint: '#fcf55c' },
  { name: 'yellow', inWorld: [1, 0.8227857, 0], outline: [1, 0.8227857, 0], fx: [1, 0.8227857, 0],
    bitmap: '#ffea00', killFeed: '#ffea00', motionTracker: '#ffea00', text: '#ffea00', navpoint: '#ffea00' },
  { name: 'light_orange', inWorld: [0.7156935, 0.09758735, 0.0409152], outline: [0.7156935, 0.09758735, 0.0409152], fx: [0.8392157, 0.1157023, 0.04936562],
    bitmap: '#dc5839', killFeed: '#dc5839', motionTracker: '#dc5839', text: '#dc5839', navpoint: '#dc5839' },
  { name: 'orange', inWorld: [0.7011019, 0.04231141, 0.001214108], outline: [0.7011019, 0.04231141, 0.001214108], fx: [0.9347082, 0.05640953, 0.001618684],
    bitmap: '#da3a04', killFeed: '#da3a04', motionTracker: '#da3a04', text: '#da3a04', navpoint: '#da3a04' },
]

/**
 * The catalog's third list, "Observer Team Colors" (`dcgd a8677112`, read with `libtool tag
 * a8677112 -grep "Observer Team Colors"`, 2026-12-09): the colors the game gives the two teams
 * when a spectator sees a match by team (Observer Team 1 / Team 2 Color, `observer_team_1_color` /
 * `observer_team_2_color` in SpecControlSettings.json, indices into this list; registrations
 * `0x1410c985c` default 7 and `0x1410c9758` default 15, infinite-library
 * docs/research/player-settings.md). The same 16 names (each StringID checked with `libtool hash`),
 * in their own order; a value can differ from the Friendly/Enemy lists' in the last digits (light
 * blue's in-world red is 0.06666259 here, 0.06662595 in Friendly), so this list keeps its own values.
 */
const OBSERVER_TEAM_ENTRIES: readonly DispositionEntry[] = [
  { name: 'light_orange', inWorld: [0.7156935, 0.09758735, 0.0409152], outline: [0.7156935, 0.09758735, 0.0409152], fx: [0.838799, 0.1169707, 0.04970657],
    bitmap: '#dc5839', killFeed: '#dc5839', motionTracker: '#dc5839', text: '#dc5839', navpoint: '#dc5839' },
  { name: 'orange', inWorld: [0.7011019, 0.04231141, 0.001214108], outline: [0.7011019, 0.04231141, 0.001214108], fx: [0.9386857, 0.05612849, 0.001517635],
    bitmap: '#da3a04', killFeed: '#da3a04', motionTracker: '#da3a04', text: '#da3a04', navpoint: '#da3a04' },
  { name: 'light_red', inWorld: [0.9911021, 0.0409152, 0.0409152], outline: [0.9911021, 0.0409152, 0.0409152], fx: [0.9911021, 0.1499598, 0.1499598],
    bitmap: '#fe3939', killFeed: '#fe3939', motionTracker: '#fe3939', text: '#fe3939', navpoint: '#fe3939' },
  { name: 'red', inWorld: [0.6866853, 0.05286065, 0.05286065], outline: [0.6866853, 0.05286065, 0.05286065], fx: [0.838799, 0.05780544, 0.05780544],
    bitmap: '#d84141', killFeed: '#d84141', motionTracker: '#d84141', text: '#d84141', navpoint: '#d84141' },
  { name: 'light_pink', inWorld: [0.9386857, 0.3231432, 0.7991027], outline: [0.9386857, 0.3231432, 0.7991027], fx: [0.9386857, 0.3231432, 0.7991027],
    bitmap: '#f89ae7', killFeed: '#f89ae7', motionTracker: '#f89ae7', text: '#f89ae7', navpoint: '#f89ae7' },
  { name: 'pink', inWorld: [0.5520114, 0.04231141, 0.4125426], outline: [0.5520114, 0.04231141, 0.4125426], fx: [0.8307699, 0.07818743, 0.6239604],
    bitmap: '#c43aac', killFeed: '#c43aac', motionTracker: '#c43aac', text: '#c43aac', navpoint: '#c43aac' },
  { name: 'light_purple', inWorld: [0.2746773, 0.1356333, 0.4019778], outline: [0.2746773, 0.1356333, 0.4019778], fx: [0.4232677, 0.1559265, 0.6653873],
    bitmap: '#8f67aa', killFeed: '#8f67aa', motionTracker: '#8f67aa', text: '#8f67aa', navpoint: '#8f67aa' },
  { name: 'purple', inWorld: [0.2663556, 0.04231141, 0.5520114], outline: [0.2663556, 0.04231141, 0.5520114], fx: [0.3712377, 0.05780544, 0.7681512],
    bitmap: '#8d3ac4', killFeed: '#8d3ac4', motionTracker: '#8d3ac4', text: '#8d3ac4', navpoint: '#8d3ac4' },
  { name: 'light_blue', inWorld: [0.06666259, 0.4793202, 0.9911021], outline: [0.06666259, 0.4793202, 0.9911021], fx: [0.06662595, 0.4793202, 0.9911021],
    bitmap: '#49b8fe', killFeed: '#49b8fe', motionTracker: '#49b8fe', text: '#49b8fe', navpoint: '#49b8fe' },
  { name: 'blue', inWorld: [0.04373503, 0.3371637, 1], outline: [0.04373503, 0.3371637, 1], fx: [0.04373503, 0.3371637, 1],
    bitmap: '#3b9dff', killFeed: '#3b9dff', motionTracker: '#3b9dff', text: '#3b9dff', navpoint: '#3b9dff' },
  { name: 'light_mint', inWorld: [0.2541521, 1, 0.5149177], outline: [0.2541521, 1, 0.5149177], fx: [0.2541521, 1, 0.5149177],
    bitmap: '#8affbe', killFeed: '#8affbe', motionTracker: '#8affbe', text: '#8affbe', navpoint: '#8affbe' },
  { name: 'mint', inWorld: [0.01680738, 0.8468732, 0.2050787], outline: [0.01680738, 0.8468732, 0.2050787], fx: [0.01680738, 0.8468732, 0.2050787],
    bitmap: '#23ed7d', killFeed: '#23ed7d', motionTracker: '#23ed7d', text: '#23ed7d', navpoint: '#23ed7d' },
  { name: 'light_green', inWorld: [0.3613068, 0.7011019, 0.1221388], outline: [0.3613068, 0.7011019, 0.1221388], fx: [0.3613068, 0.7011019, 0.1221388],
    bitmap: '#a2da62', killFeed: '#a2da62', motionTracker: '#a2da62', text: '#a2da62', navpoint: '#a2da62' },
  { name: 'green', inWorld: [0.2746773, 0.8468732, 0.01680738], outline: [0.2746773, 0.8468732, 0.01680738], fx: [0.2746773, 0.8468732, 0.01680738],
    bitmap: '#8fed23', killFeed: '#8fed23', motionTracker: '#8fed23', text: '#8fed23', navpoint: '#8fed23' },
  { name: 'light_yellow', inWorld: [0.9734453, 0.9130986, 0.1070231], outline: [0.9734453, 0.9130986, 0.1070231], fx: [0.8468732, 0.791298, 0.09305897],
    bitmap: '#fcf55c', killFeed: '#fcf55c', motionTracker: '#fcf55c', text: '#fcf55c', navpoint: '#fcf55c' },
  { name: 'yellow', inWorld: [1, 0.8227857, 0], outline: [1, 0.8227857, 0], fx: [1, 0.8227857, 0],
    bitmap: '#ffea00', killFeed: '#ffea00', motionTracker: '#ffea00', text: '#ffea00', navpoint: '#ffea00' },
]

/** observerTeamEntries: the game's Observer Team list, in its own index order. */
export function observerTeamEntries(): readonly DispositionEntry[] {
  return OBSERVER_TEAM_ENTRIES
}

/** The game's observer defaults, Team 1 index 7 (Aubergine) and Team 2 index 15 (Pineapple). */
export const OBSERVER_TEAM_DEFAULT: readonly [string, string] = [OBSERVER_TEAM_ENTRIES[7].name, OBSERVER_TEAM_ENTRIES[15].name]

/** observerTeamEntry: the Observer Team list's entry named `name`, null for an unknown name. */
export function observerTeamEntry(name: string): DispositionEntry | null {
  return OBSERVER_TEAM_ENTRIES.find((e) => e.name === name) ?? null
}

/** Which list a setting picks from. */
export type Disposition = 'friendly' | 'enemy'

const ENTRIES: Readonly<Record<Disposition, readonly DispositionEntry[]>> = {
  friendly: FRIENDLY_ENTRIES,
  enemy: ENEMY_ENTRIES,
}

/** dispositionEntries: the game's list for `d`, in its own index order (index 0 is the default). */
export function dispositionEntries(d: Disposition): readonly DispositionEntry[] {
  return ENTRIES[d]
}

/** The game's defaults, index 0 of each list: light blue for friends, light red for foes. */
export const DISPOSITION_DEFAULT: Readonly<Record<Disposition, string>> = {
  friendly: FRIENDLY_ENTRIES[0].name,
  enemy: ENEMY_ENTRIES[0].name,
}

/**
 * The game's display name of each entry: the English text the string tables (`uslg`) give the
 * entry's own name StringID (murmur3 of "light_red" = d7d917d6 reads "Salmon"), as the game's
 * Outlines & Colors settings show them (Jordan's screens: Cerise, Sky, Mint). `blue` also reads
 * "Blue Planet" in one other table; the color's name is "Cerulean". Read with the Library's
 * `ReadStringTables` (infinite-library shield-break.md, "The Disposition Colors palette").
 */
const DISPLAY_NAMES: Readonly<Record<string, string>> = {
  light_red: 'Salmon',
  red: 'Vermilion',
  light_pink: 'Cotton Candy',
  pink: 'Cerise',
  light_purple: 'Lavender',
  purple: 'Aubergine',
  light_blue: 'Sky',
  blue: 'Cerulean',
  light_mint: 'Jade',
  mint: 'Mint',
  light_green: 'Grass',
  green: 'Lime',
  light_yellow: 'Sunshine',
  yellow: 'Pineapple',
  light_orange: 'Carrot',
  orange: 'Tangelo',
}

/** dispositionLabel: an entry as the game's settings name it ("light_blue" -> "Sky"). */
export function dispositionLabel(name: string): string {
  const shown = DISPLAY_NAMES[name]
  if (shown) return shown
  const s = name.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** isDispositionName: whether `name` names an entry of the lists. */
export function isDispositionName(name: string): boolean {
  return FRIENDLY_ENTRIES.some((e) => e.name === name)
}

/** dispositionEntry: list `d`'s entry named `name`, its default entry for an unknown name. */
export function dispositionEntry(d: Disposition, name: string): DispositionEntry {
  const list = ENTRIES[d]
  return list.find((e) => e.name === name) ?? list[0]
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** oklab: an sRGB hex color in OKLab (Ottosson's matrices), for a perceptual distance. */
function oklab(hex: string): [number, number, number] {
  const [r, g, b] = hexRgb(hex).map(srgbToLinear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/**
 * nearestDisposition: the entry of list `d` closest to a `#rrggbb` color in OKLab, measured on its
 * HUD color (the old free picker's value was the HUD's color too). Maps a custom color saved
 * before the settings offered the game's list.
 */
export function nearestDisposition(d: Disposition, hex: string): DispositionEntry {
  const p = oklab(hex)
  let best = ENTRIES[d][0]
  let bestD = Infinity
  for (const e of ENTRIES[d]) {
    const q = oklab(e.bitmap)
    const dist = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2
    if (dist < bestD) {
      bestD = dist
      best = e
    }
  }
  return best
}

/** linearToSrgbHex: a linear color as an sRGB `#rrggbb` (the inks' CSS form). */
export function linearToSrgbHex(c: LinearRgb): string {
  const to = (v: number) => {
    const x = Math.min(1, Math.max(0, v))
    const s = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055
    return Math.round(s * 255).toString(16).padStart(2, '0')
  }
  return `#${to(c[0])}${to(c[1])}${to(c[2])}`
}
