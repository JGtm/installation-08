// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ReplaySettingsTeamColors — the "Team colors" section of the settings drawer: the friendly and
 * enemy colors, each picked from the game's own list of 16 (`dispositionPalette.ts`, the
 * Disposition Colors catalog, in the game's index order), and a reset to the game's defaults
 * (light blue, light red).
 *
 * The choices live in `useTeamColors` (persisted, shared by key): the drawer changes them, every
 * reader of the colors (canvas inks, 3D effects and outlines, HUD, export) follows at once, each
 * with its own column of the chosen entry. Control styles match the drawer (`SettingsControls.tsx`
 * `SettingsChoice`: a `role="radio"` group, primary ring on the chosen one).
 */
import { dispositionEntries, dispositionLabel, type Disposition, type DispositionEntry } from './dispositionPalette'
import { HaloSourceMark } from './SettingsControls'
import { TEAM_COLOR_KEYS, useTeamColors } from './useTeamColors'

/** The team colors section has no locale of its own (its labels are English): the Halo mark's text. */
const FROM_HALO = 'Halo'
const FROM_HALO_HINT = 'From your Halo Infinite settings on this PC. Change it here to override.'

export function TeamColorsSection() {
  const { ally, enemy, setAlly, setEnemy, reset } = useTeamColors()
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium text-muted-foreground">Team colors</h3>
      <div className="grid grid-cols-1 gap-y-1">
        <PaletteRow label="Friendly" disposition="friendly" value={ally} onChange={setAlly} />
        <PaletteRow label="Enemy" disposition="enemy" value={enemy} onChange={setEnemy} />
      </div>
      <button
        type="button"
        onClick={reset}
        className="rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        Reset
      </button>
    </section>
  )
}

/**
 * One side's row: the label and the chosen entry's name, then the game's 16 swatches (their HUD
 * color) as a radio group.
 */
function PaletteRow({
  label,
  disposition,
  value,
  onChange,
}: {
  label: string
  disposition: Disposition
  value: DispositionEntry
  onChange: (name: string) => void
}) {
  return (
    <div className="w-full rounded px-2 py-1 text-xs text-muted-foreground">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <span className="min-w-0 break-words">{label}</span>
        <span className="flex shrink-0 items-center gap-1 text-foreground"><HaloSourceMark prefKey={TEAM_COLOR_KEYS[disposition]} label={FROM_HALO} hint={FROM_HALO_HINT} />{dispositionLabel(value.name)}</span>
      </div>
      <div role="radiogroup" aria-label={label} className="mt-1 grid grid-cols-8 gap-1">
        {dispositionEntries(disposition).map((e) => {
          const chosen = e.name === value.name
          return (
            <button
              key={e.name}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={dispositionLabel(e.name)}
              title={dispositionLabel(e.name)}
              onClick={() => onChange(e.name)}
              style={{ backgroundColor: e.bitmap }}
              className={`h-5 w-full cursor-pointer rounded border transition-shadow ${
                chosen ? 'border-primary ring-2 ring-primary' : 'border-border hover:ring-1 hover:ring-foreground'
              }`}
            />
          )
        })}
      </div>
    </div>
  )
}
