// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { selfUpdateLabel, shortNotes, updateDetail, type SelfUpdateState } from './useSelfUpdate'

const base: SelfUpdateState = { enabled: true, available: true, version: '0.2.0', notes: 'Faster loads', phase: 'idle', done: 0, total: 0 }

describe('selfUpdateLabel', () => {
  it('shows nothing without a channel or an update, or for an update not started', () => {
    expect(selfUpdateLabel(null)).toBeNull()
    expect(selfUpdateLabel({ ...base, enabled: false })).toBeNull()
    expect(selfUpdateLabel({ ...base, available: false })).toBeNull()
    expect(selfUpdateLabel(base)).toBeNull()
  })
  it('names the progress and the error', () => {
    expect(selfUpdateLabel({ ...base, phase: 'downloading', done: 50, total: 200 })).toBe('Downloading update 0.2.0: 25%')
    expect(selfUpdateLabel({ ...base, phase: 'failed', error: 'disk full' })).toBe('Update failed: disk full')
  })
})

describe('updateDetail', () => {
  it('keeps short notes whole', () => {
    expect(updateDetail('0.2.0', 'Faster loads')).toBe('0.2.0 · Faster loads')
    expect(updateDetail('0.2.0')).toBe('0.2.0')
  })
  it('cuts long notes after a few words, dropping the cut word\'s comma', () => {
    const notes = 'Strongholds zone colors, in-zone labels, capture ring and contested sound; threat sensor ping timing.'
    expect(shortNotes(notes)).toBe('Strongholds zone colors, in-zone labels…')
    expect(updateDetail('0.1.2-test.2', notes)).toBe('0.1.2-test.2 · Strongholds zone colors, in-zone labels…')
  })
})
