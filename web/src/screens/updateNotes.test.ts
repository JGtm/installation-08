// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { notesBlocks, notesSpans } from './updateNotes'

describe('notesSpans', () => {
  it('reads **bold**, keeps a link as its text and drops backticks', () => {
    expect(notesSpans('**Faster** loads, see [the notes](https://example.com) for `hindsight.exe`')).toEqual([
      { text: 'Faster', bold: true },
      { text: ' loads, see the notes for hindsight.exe' },
    ])
  })
  it('leaves plain text whole', () => {
    expect(notesSpans('Nothing special')).toEqual([{ text: 'Nothing special' }])
  })
})

describe('notesBlocks', () => {
  it('turns headings, lists and paragraphs into blocks', () => {
    const md = '## Hindsight 0.2.3\r\n\r\nUpdates install from inside the app.\nNo download needed.\n\n### Fixes\n- **Oddball** marker\n* Faster loads\n\n---\nThanks.'
    expect(notesBlocks(md)).toEqual([
      { kind: 'heading', spans: [{ text: 'Hindsight 0.2.3' }] },
      { kind: 'para', spans: [{ text: 'Updates install from inside the app. No download needed.' }] },
      { kind: 'heading', spans: [{ text: 'Fixes' }] },
      { kind: 'list', items: [[{ text: 'Oddball', bold: true }, { text: ' marker' }], [{ text: 'Faster loads' }]] },
      { kind: 'para', spans: [{ text: 'Thanks.' }] },
    ])
  })
  it('answers no blocks for empty notes', () => {
    expect(notesBlocks('  \n\n')).toEqual([])
  })
})
