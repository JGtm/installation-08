// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { LEVEL_OVERRIDES, LEVEL_TRIAL_KEY, activeLevelOverrides, levelOverrideFor, levelTrialSignature, parseTrialRows, pinnedLevel, type LevelOverride } from './levelOverrides3d'

describe('levelOverrideFor', () => {
  const rows: LevelOverride[] = [
    { map: 'ctf_aquarius', category: 'foliage_decorators', level: 'coarsest', note: '', date: '2026-12-05' },
    { map: 'ctf_aquarius', rtgo: 0xabc, mesh: 2, level: 1, note: '', date: '2026-12-05' },
    { map: 'ctf_recharge', rtgo: 0xdef, level: 'coarsest', note: '', date: '2026-12-05' },
  ]
  it('matches by map, then category or rtgo (and mesh when the row names one)', () => {
    expect(levelOverrideFor('ctf_aquarius', { rtgo: 1, mesh: 0, foliage: true }, rows)).toBe(rows[0])
    expect(levelOverrideFor('ctf_aquarius', { rtgo: 0xabc, mesh: 2, foliage: false }, rows)).toBe(rows[1])
    expect(levelOverrideFor('ctf_aquarius', { rtgo: 0xabc, mesh: 3, foliage: false }, rows)).toBeNull()
    expect(levelOverrideFor('ctf_recharge', { rtgo: 0xdef, mesh: 7, foliage: false }, rows)).toBe(rows[2])
    expect(levelOverrideFor('ctf_recharge', { rtgo: 1, mesh: 0, foliage: true }, rows)).toBeNull()
    expect(levelOverrideFor(null, { rtgo: 1, mesh: 0, foliage: true }, rows)).toBeNull()
  })

  it('ships Jordan\'s Aquarius plant mark', () => {
    expect(levelOverrideFor('ctf_aquarius', { rtgo: 5, mesh: 0, foliage: true })?.level).toBe('coarsest')
    expect(LEVEL_OVERRIDES.every((r) => r.note.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date))).toBe(true)
  })
})

describe('pinnedLevel', () => {
  it('takes the last level that draws for coarsest, and clamps a level to it', () => {
    expect(pinnedLevel('coarsest', [0, 1, 2, -1])).toBe(2)
    expect(pinnedLevel('coarsest', [0, 1, 2])).toBe(2)
    expect(pinnedLevel('coarsest', [])).toBe(0)
    expect(pinnedLevel(1, [0, 1, 2, -1])).toBe(1)
    expect(pinnedLevel(3, [0, 1, 2, -1])).toBe(2)
    expect(pinnedLevel(9, [0, 1])).toBe(1)
    expect(pinnedLevel('coarsest', [-1, -1])).toBe(-1)
  })
})

describe('trial rows (it3d.levelMarks.trial)', () => {
  it('parses hex or numeric rtgo ids, an optional mesh and coarsest or k, and drops malformed rows', () => {
    const rows = parseTrialRows(JSON.stringify([
      { map: 'ctf_aquarius', rtgo: 'bfc38c84', mesh: 2, level: 'coarsest' },
      { map: 'ctf_aquarius', rtgo: 0x962b2b4d, level: 1 },
      { map: 'ctf_aquarius', rtgo: 'nothex', level: 'coarsest' },
      { rtgo: 'bfc38c84', level: 'coarsest' },
      { map: 'ctf_aquarius', rtgo: 'bfc38c84', level: -1 },
    ]))
    expect(rows.map((r) => [r.rtgo, r.mesh, r.level])).toEqual([[0xbfc38c84, 2, 'coarsest'], [0x962b2b4d, undefined, 1]])
    expect(levelOverrideFor('ctf_aquarius', { rtgo: 0xbfc38c84, mesh: 2, foliage: false }, rows)?.level).toBe('coarsest')
    expect(parseTrialRows(null)).toEqual([])
    expect(parseTrialRows('{not json')).toEqual([])
  })

  it('adds nothing and no cache tag while the key is empty, and tags the map once it is set', () => {
    localStorage.removeItem(LEVEL_TRIAL_KEY)
    expect(activeLevelOverrides()).toEqual([...LEVEL_OVERRIDES])
    expect(levelTrialSignature()).toBe('')
    localStorage.setItem(LEVEL_TRIAL_KEY, JSON.stringify([{ map: 'ctf_aquarius', rtgo: 'bfc38c84', level: 'coarsest' }]))
    try {
      expect(activeLevelOverrides()).toHaveLength(LEVEL_OVERRIDES.length + 1)
      expect(levelTrialSignature()).toMatch(/^[0-9a-f]+$/)
    } finally {
      localStorage.removeItem(LEVEL_TRIAL_KEY)
    }
  })
})