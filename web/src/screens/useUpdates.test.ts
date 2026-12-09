// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { SelfUpdateState } from './useSelfUpdate'
import { checksPending, keepWaiting, updateOffer, WAIT_CAP_MS, type ReleaseState } from './useUpdates'

const release: ReleaseState = {
  current: '0.2.2',
  latest: '0.2.3',
  url: 'https://github.com/llampwall/hindsight/releases/tag/v0.2.3',
  newer: true,
  checked: true,
  name: 'Hindsight 0.2.3',
  notes: '### Fixes\n- Faster loads',
}
const self: SelfUpdateState = {
  enabled: true,
  checked: true,
  available: true,
  version: '0.2.3',
  notes: 'Faster loads',
  phase: 'idle',
  done: 0,
  total: 0,
  download: 'https://github.com/llampwall/hindsight/releases/download/v0.2.3/hindsight.exe',
}
const noChannel: SelfUpdateState = { enabled: false, available: false, phase: 'idle', done: 0, total: 0 }

describe('checksPending / keepWaiting', () => {
  it('waits until the release check has answered and the channel (when on) has checked', () => {
    expect(checksPending(null, null)).toBe(true)
    expect(checksPending({ ...release, checked: false }, noChannel)).toBe(true)
    expect(checksPending(release, { ...self, checked: false })).toBe(true)
    expect(checksPending(release, noChannel)).toBe(false)
    expect(checksPending(release, self)).toBe(false)
  })
  it('counts a failed release check as answered', () => {
    expect(checksPending({ ...release, checked: false, error: 'status 403' }, noChannel)).toBe(false)
  })
  it('stops asking after the cap', () => {
    expect(keepWaiting(null, null, 0)).toBe(true)
    expect(keepWaiting(null, null, WAIT_CAP_MS)).toBe(false)
    expect(keepWaiting(release, noChannel, 1000)).toBe(false)
  })
})

describe('updateOffer', () => {
  it('offers nothing when neither check has a newer version', () => {
    expect(updateOffer(null, null)).toBeNull()
    expect(updateOffer({ ...release, newer: false }, noChannel)).toBeNull()
  })
  it('offers the release page without a channel, with the release notes', () => {
    expect(updateOffer(release, noChannel)).toEqual({
      version: '0.2.3',
      inPlace: false,
      url: release.url,
      notes: release.notes,
      title: 'Hindsight 0.2.3',
    })
  })
  it('offers the in-place update with the release notes when both name the same version', () => {
    expect(updateOffer(release, self)).toEqual({ version: '0.2.3', inPlace: true, url: release.url, notes: release.notes, title: 'Hindsight 0.2.3' })
  })
  it("falls back to the channel's one-line notes when the release names another version or has none", () => {
    expect(updateOffer({ ...release, latest: '0.2.4' }, self)?.notes).toBe('Faster loads')
    expect(updateOffer({ ...release, notes: undefined }, self)?.notes).toBe('Faster loads')
    expect(updateOffer(null, self)).toEqual({ version: '0.2.3', inPlace: true, url: self.download, notes: 'Faster loads', title: undefined })
  })
  it('offers the release page when the channel has no update but the release check does', () => {
    expect(updateOffer(release, { ...self, available: false })?.inPlace).toBe(false)
  })
})
