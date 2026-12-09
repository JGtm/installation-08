// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * MatchStoragePanel.test.tsx — what each state of the Match storage panel offers: Change only
 * when the app may change the folder, the right choices for a picked folder, the move's
 * progress and Cancel, and the missing folder's Retry.
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MatchStoreState, PickedFolder } from '../lib/api/matchStore'
import { MatchStoragePanel, type MatchStoragePanelProps } from './MatchStoragePanel'
import { formatBytes, moveFraction, moveLabel, pickOffer } from './matchStorageModel'

afterEach(cleanup)

function storeState(over: Partial<MatchStoreState> = {}): MatchStoreState {
  return {
    dir: 'D:\\halo\\matches',
    source: 'setting',
    fixed: false,
    available: true,
    defaultDir: 'C:\\data\\matches',
    pickerAvailable: true,
    matches: 1234,
    bytes: 56.7 * 1024 ** 3,
    freeBytes: 300 * 1024 ** 3,
    move: { state: 'idle', progress: { done: 0, total: 0, bytesDone: 0, bytesTotal: 0 } },
    restarting: false,
    ...over,
  }
}

function renderPanel(over: Partial<MatchStoragePanelProps> = {}) {
  const props: MatchStoragePanelProps = {
    state: storeState(),
    picked: null,
    busy: false,
    error: null,
    onChange: vi.fn(),
    onUse: vi.fn(),
    onMove: vi.fn(),
    onDismissPick: vi.fn(),
    onCancelMove: vi.fn(),
    onRetry: vi.fn(),
    onRestart: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  render(<MatchStoragePanel {...props} />)
  return props
}

describe('MatchStoragePanel', () => {
  it('shows the folder, its contents and free space, and Change opens the picker', async () => {
    const props = renderPanel()
    expect(screen.getByText('D:\\halo\\matches')).toBeTruthy()
    expect(screen.getByText('1,234 matches, 56.7 GB')).toBeTruthy()
    expect(screen.getByText('300.0 GB')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Change…' }))
    expect(props.onChange).toHaveBeenCalled()
  })

  it('disables Change and says why when the folder is set outside the app', () => {
    renderPanel({ state: storeState({ fixed: true, source: 'env', fixedBy: 'IT3D_MATCHES_DIR' }) })
    expect((screen.getByRole('button', { name: 'Change…' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/IT3D_MATCHES_DIR environment variable/)).toBeTruthy()
  })

  it('says another install holds the folder and disables Change', () => {
    const reason = 'The match folder is in use by another copy of Hindsight (data folder C:\\other\\data, since Dec 5 1:02 AM).'
    renderPanel({ state: storeState({ storeLockedBy: { pid: 42, exe: 'C:\\other\\hindsight.exe', dataDir: 'C:\\other\\data', since: '2026-12-05T09:02:00Z', reason } }) })
    expect(screen.getByRole('status').textContent).toContain(reason)
    expect((screen.getByRole('button', { name: 'Change…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the index rebuild in place of the numbers', () => {
    renderPanel({ state: storeState({ matches: undefined, bytes: undefined, indexing: { running: true, done: 10, total: 400 } }) })
    expect(screen.getByText('Reading the match store: 10 of 400 matches')).toBeTruthy()
  })

  it('offers a move or an empty store for an empty folder', async () => {
    const picked: PickedFolder = { path: 'E:\\matches', kind: 'empty', matches: 0 }
    const props = renderPanel({ picked })
    await userEvent.click(screen.getByRole('button', { name: 'Move matches here' }))
    expect(props.onMove).toHaveBeenCalledWith('E:\\matches')
    await userEvent.click(screen.getByRole('button', { name: 'Start empty here' }))
    expect(props.onUse).toHaveBeenCalledWith('E:\\matches')
    expect(screen.getAllByText(/restarts to use the new folder/).length).toBeGreaterThan(0)
  })

  it('offers an existing store as it is, and refuses a folder with other files', () => {
    renderPanel({ picked: { path: 'E:\\old', kind: 'store', matches: 12 } })
    expect(screen.getByRole('button', { name: 'Use this folder' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Move matches here' })).toBeNull()
    cleanup()
    renderPanel({ picked: { path: 'E:\\docs', kind: 'other', matches: 0 } })
    expect(screen.getByText(/has other files in it/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use this folder' })).toBeNull()
  })

  it('shows a running move with matches and bytes, and Cancel', async () => {
    const props = renderPanel({
      state: storeState({
        move: { state: 'running', target: 'E:\\matches', progress: { done: 3, total: 10, bytesDone: 3 * 1024 ** 3, bytesTotal: 10 * 1024 ** 3 } },
      }),
    })
    expect(screen.getByText('Moved 3 of 10 matches (copied 3.0 GB, checked 0 B of 10.0 GB)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change…' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel move' }))
    expect(props.onCancelMove).toHaveBeenCalled()
  })

  it('says where the matches are after a stopped move', () => {
    renderPanel({
      state: storeState({
        move: { state: 'failed', target: 'E:\\matches', error: 'disk full', progress: { done: 1, total: 3, bytesDone: 10, bytesTotal: 30 } },
      }),
    })
    expect(screen.getByText(/The move stopped: disk full/)).toBeTruthy()
    expect(screen.getByText(/the rest are still in D:\\halo\\matches/)).toBeTruthy()
  })

  it('offers Retry and another folder when the saved folder is missing', async () => {
    const props = renderPanel({ state: storeState({ available: false, matches: undefined, bytes: undefined }) })
    expect(screen.getByText('Match folder not found')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Choose another folder' }))
    expect(props.onChange).toHaveBeenCalled()
  })

  it('shows only the restart while restarting', () => {
    renderPanel({ state: storeState({ restarting: true }) })
    expect(screen.getByText('Restarting Hindsight to use the new folder')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  })

  it('asks for the restart after a move that kept some matches back', async () => {
    const props = renderPanel({
      state: storeState({
        move: { state: 'done', target: 'E:\\m', progress: { done: 2, total: 2, bytesDone: 5, bytesTotal: 5, kept: ['abc: already in the new folder with different files; both kept'] } },
      }),
    })
    expect(screen.getByText(/abc: already in the new folder/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }))
    expect(props.onRestart).toHaveBeenCalled()
  })

  it('says a finished move keeps the originals', () => {
    renderPanel({
      state: storeState({
        move: { state: 'done', target: 'E:\\m', progress: { done: 2, total: 2, bytesDone: 2048, bytesTotal: 2048, heldMatches: 2, heldBytes: 2048 } },
      }),
    })
    expect(screen.getByText(/originals \(2\.0 KB\) are kept in the old folder until you remove them/)).toBeTruthy()
  })

  it('offers to remove the originals an earlier move held', async () => {
    const props = renderPanel({
      onRemoveOriginals: vi.fn(),
      state: storeState({ originalsHeld: { dir: 'C:\\old', matches: 3, bytes: 2 * 1024 ** 3 } }),
    })
    expect(
      screen.getByText('The original copies of 3 matches (2.0 GB) are still in C:\\old. Remove them once you have checked the new folder.'),
    ).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Remove originals' }))
    expect(props.onRemoveOriginals).toHaveBeenCalled()
  })

  it('offers no removal while nothing is held', () => {
    renderPanel()
    expect(screen.queryByRole('button', { name: 'Remove originals' })).toBeNull()
  })
})

describe('matchStorageModel', () => {
  it('formats bytes in binary units', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(5 * 1024 ** 4)).toBe('5.0 TB')
  })
  it('measures a move by bytes, else by matches', () => {
    expect(moveFraction({ done: 1, total: 4, bytesDone: 50, bytesTotal: 100 })).toBe(0.25)
    expect(moveFraction({ done: 1, total: 4, bytesDone: 100, bytesVerified: 50, bytesTotal: 100 })).toBe(0.75)
    expect(moveFraction({ done: 1, total: 4, bytesDone: 0, bytesTotal: 0 })).toBe(0.25)
    expect(moveFraction({ done: 0, total: 0, bytesDone: 0, bytesTotal: 0 })).toBeNull()
    expect(moveLabel({ done: 1, total: 2, bytesDone: 0, bytesTotal: 2048 })).toBe('Moved 1 of 2 matches (copied 0 B, checked 0 B of 2.0 KB)')
  })
  it('starts a store in an empty folder when there is nothing to move', () => {
    expect(pickOffer({ path: 'E:\\x', kind: 'empty', matches: 0 }, 0, true).kind).toBe('use')
    expect(pickOffer({ path: 'E:\\x', kind: 'empty', matches: 0 }, 5, false).kind).toBe('use')
    expect(pickOffer({ path: 'E:\\x', kind: 'store', matches: 1, resume: true }, 5, true).kind).toBe('resume')
  })
})
