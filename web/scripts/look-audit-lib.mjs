// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * look-audit-lib.mjs — the pure part of look-audit.mjs: a footage-compare metrics.json to a row
 * of I08-vs-game deltas, two run rows to a per-cell delta, rows to the audit markdown.
 */

/** Stops, log2 of I08 over game (footage-compare's own convention, clamped the same way). */
export const stopDelta = (game, i08) => Math.log2(Math.max(i08, 1e-5) / Math.max(game, 1e-5))

/** The audit table's columns, in order: luminance in stops, saturation in points. */
export const AUDIT_COLUMNS = [
  { key: 'mean', label: 'frame mean', unit: 'stops' },
  { key: 'p95', label: 'highlights p95', unit: 'stops' },
  { key: 'p5', label: 'shadows p5', unit: 'stops' },
  { key: 'sunlit', label: 'sunlit luminance', unit: 'stops' },
  { key: 'shadow', label: 'shadow luminance', unit: 'stops' },
  { key: 'frameSat', label: 'frame saturation', unit: 'pts' },
  { key: 'shadowSat', label: 'shadow saturation', unit: 'pts' },
]

/** One footage-compare metrics.json (the run's `map` average) to a row of raw deltas. */
export function auditRow(metrics) {
  const { game, i08 } = metrics.map
  return {
    mean: stopDelta(game.luminance.mean, i08.luminance.mean),
    p95: stopDelta(game.luminance.p95, i08.luminance.p95),
    p5: stopDelta(game.luminance.p5, i08.luminance.p5),
    sunlit: stopDelta(game.sunlit.luminance, i08.sunlit.luminance),
    shadow: stopDelta(game.shadow.luminance, i08.shadow.luminance),
    frameSat: i08.saturation - game.saturation,
    shadowSat: i08.shadow.saturation - game.shadow.saturation,
  }
}

/** The per-cell delta of two run rows, a minus b. */
export function auditRowDelta(a, b) {
  return Object.fromEntries(AUDIT_COLUMNS.map(({ key }) => [key, a[key] - b[key]]))
}

/** A raw cell to its table text: stops signed to two decimals, saturation points to three. */
export function formatCell(value, unit) {
  const s = value >= 0 ? '+' : ''
  return unit === 'stops' ? `${s}${value.toFixed(2)} stops` : `${s}${value.toFixed(3)} pts`
}

const exitText = (exit) => (exit === 0 ? 'ok' : `exit ${exit}`)

function entry(map, row, exit) {
  return { map, cells: row ? AUDIT_COLUMNS.map(({ key, unit }) => formatCell(row[key], unit)) : AUDIT_COLUMNS.map(() => '—'), exit }
}

function auditTable(entries) {
  const L = []
  L.push(`| map | ${AUDIT_COLUMNS.map((c) => c.label).join(' | ')} | exit |`)
  L.push(`|---|${AUDIT_COLUMNS.map(() => '---').join('|')}|---|`)
  for (const e of entries) L.push(`| ${e.map} | ${e.cells.join(' | ')} | ${e.exit} |`)
  return L
}

/**
 * The audit markdown. `rows`: [{ map, row, exit }], row null when that run failed;
 * `against`: { label, rows: [{ map, row }] } aligned to `rows` for the per-cell delta
 * table, else null.
 */
export function auditMarkdown({ label, samples, rows, against }) {
  const L = []
  L.push(`# Look audit: ${label}`)
  L.push('')
  L.push(`- ${rows.length} map tours; ${samples} samples per map; rendered in the open app by footage-compare`)
  L.push('- Units: luminance is stops, log2 of I08 over the game; saturation is points, I08 minus the game')
  L.push('')
  L.push(...auditTable(rows.map((r) => entry(r.map, r.row, exitText(r.exit)))))
  if (against) {
    L.push('')
    L.push(`## Against ${against.label} (per-cell delta, ${label} minus ${against.label})`)
    L.push('')
    L.push(...auditTable(rows.map((r, i) => {
      const a = against.rows[i]?.row ?? null
      return entry(r.map, r.row && a ? auditRowDelta(r.row, a) : null, exitText(r.exit))
    })))
  }
  return L.join('\n')
}
