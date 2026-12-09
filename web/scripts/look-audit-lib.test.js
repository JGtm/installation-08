// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { AUDIT_COLUMNS, auditMarkdown, auditRow, auditRowDelta, formatCell } from './look-audit-lib.mjs'

// A small excerpt of one real metrics.json's shape (streets_tour's fable-standin run,
// compare/streets_tour/fable-standin/metrics.json): only the map average fields the audit reads.
const streets = {
  map: {
    game: {
      luminance: { mean: 0.08726, p5: 0.00674, p50: 0.0395, p95: 0.37011 },
      saturation: 0.3203,
      sunlit: { luminance: 0.29126, saturation: 0.2833 },
      shadow: { luminance: 0.0092, saturation: 0.3743 },
    },
    i08: {
      luminance: { mean: 0.12572, p5: 0.001, p50: 0.02779, p95: 0.59847 },
      saturation: 0.3458,
      sunlit: { luminance: 0.46974, saturation: 0.256 },
      shadow: { luminance: 0.0021, saturation: 0.4716 },
    },
  },
}

describe('look audit', () => {
  it('turns a metrics.json map average into one row of I08-vs-game deltas', () => {
    const row = auditRow(streets)
    expect(Object.keys(row).sort()).toEqual(AUDIT_COLUMNS.map((c) => c.key).sort())
    expect(row.mean).toBeCloseTo(Math.log2(0.12572 / 0.08726), 5)
    expect(row.p95).toBeCloseTo(Math.log2(0.59847 / 0.37011), 5)
    expect(row.p5).toBeCloseTo(Math.log2(0.001 / 0.00674), 5)
    expect(row.sunlit).toBeCloseTo(Math.log2(0.46974 / 0.29126), 5)
    expect(row.shadow).toBeCloseTo(Math.log2(0.0021 / 0.0092), 5)
    expect(row.frameSat).toBeCloseTo(0.3458 - 0.3203, 5)
    expect(row.shadowSat).toBeCloseTo(0.4716 - 0.3743, 5)
  })

  it('deltas a run row against an earlier run row, cell by cell', () => {
    const a = auditRow(streets)
    const b = { ...a, mean: a.mean + 0.1, frameSat: a.frameSat - 0.02 }
    const d = auditRowDelta(a, b)
    expect(d.mean).toBeCloseTo(-0.1, 5)
    expect(d.frameSat).toBeCloseTo(0.02, 5)
    expect(d.p95).toBe(0)
  })

  it('formats cells in their units', () => {
    expect(formatCell(0.693378, 'stops')).toBe('+0.69 stops')
    expect(formatCell(-2.130937, 'stops')).toBe('-2.13 stops')
    expect(formatCell(0.0973, 'pts')).toBe('+0.097 pts')
    expect(formatCell(-0.0123, 'pts')).toBe('-0.012 pts')
  })

  it('writes one row per map, dashes a failed row, and the against table as per-cell deltas', () => {
    const streetsRow = auditRow(streets)
    const rows = [
      { map: 'streets_tour', row: streetsRow, exit: 0 },
      { map: 'solitude_tour', row: null, exit: 2 },
    ]
    const against = {
      label: 'prev',
      rows: [
        { map: 'streets_tour', row: { ...streetsRow, mean: streetsRow.mean - 0.2 } },
        { map: 'solitude_tour', row: null },
      ],
    }
    const md = auditMarkdown({ label: 'now', samples: 12, rows, against })
    const lines = md.split('\n')
    expect(lines[0]).toBe('# Look audit: now')
    expect(lines).toContain('| map | frame mean | highlights p95 | shadows p5 | sunlit luminance | shadow luminance | frame saturation | shadow saturation | exit |')
    const failed = lines.find((l) => l.startsWith('| solitude_tour '))
    expect(failed).toContain('—')
    expect(failed.endsWith('| exit 2 |')).toBe(true)
    expect(lines).toContain('## Against prev (per-cell delta, now minus prev)')
    // The streets delta row carries the per-cell change (mean was 0.2 stops smaller before).
    expect(md).toContain('+0.20 stops')
  })
})
