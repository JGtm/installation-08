// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * updateNotes — the update dialog's release notes: the GitHub release's markdown body read as
 * simple blocks, with no markdown library. `#` to `######` lines are small headings, `- ` and
 * `* ` lines are list items, other lines join into paragraphs (a blank line ends one). Inside a
 * line, `**x**` is bold, `[text](url)` is its text, and backticks are dropped. Anything else
 * stays as plain text (React escapes it; nothing is parsed as HTML).
 */

/** A run of text, bold or not. */
export interface NotesSpan {
  text: string
  bold?: boolean
}

export type NotesBlock =
  | { kind: 'heading'; spans: NotesSpan[] }
  | { kind: 'list'; items: NotesSpan[][] }
  | { kind: 'para'; spans: NotesSpan[] }

/** The spans of one line: `**bold**`, links as their text, no backticks. */
export function notesSpans(line: string): NotesSpan[] {
  const plain = line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`/g, '')
  const spans: NotesSpan[] = []
  const re = /\*\*([^*]+)\*\*/g
  let at = 0
  for (let m = re.exec(plain); m; m = re.exec(plain)) {
    if (m.index > at) spans.push({ text: plain.slice(at, m.index) })
    spans.push({ text: m[1], bold: true })
    at = m.index + m[0].length
  }
  if (at < plain.length) spans.push({ text: plain.slice(at) })
  return spans
}

/** The notes as blocks, in order. */
/** The marker in a release's notes (an HTML comment, so GitHub does not show it) after which the
 *  app's update window starts: what comes before it is for the release page only (the download
 *  link and first-install help). docs/RELEASING.md, step 5. */
export const IN_APP_MARKER = '<!-- app -->'

/** The part of a release's notes the app shows: everything after IN_APP_MARKER, or the whole
 *  notes when there is none. */
export function inAppNotes(markdown: string): string {
  const at = markdown.indexOf(IN_APP_MARKER)
  return at < 0 ? markdown : markdown.slice(at + IN_APP_MARKER.length)
}

export function notesBlocks(markdown: string): NotesBlock[] {
  markdown = inAppNotes(markdown)
  const blocks: NotesBlock[] = []
  let para: string[] = []
  let list: NotesSpan[][] | null = null
  const endPara = () => {
    if (para.length > 0) blocks.push({ kind: 'para', spans: notesSpans(para.join(' ')) })
    para = []
  }
  const endList = () => {
    if (list) blocks.push({ kind: 'list', items: list })
    list = null
  }
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (line === '') {
      endPara()
      endList()
      continue
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) {
      endPara()
      endList()
      blocks.push({ kind: 'heading', spans: notesSpans(heading[1].replace(/\s+#+$/, '')) })
      continue
    }
    const item = /^[-*+]\s+(.*)$/.exec(line)
    if (item) {
      endPara()
      if (!list) list = []
      list.push(notesSpans(item[1]))
      continue
    }
    // A horizontal rule (---, ***) carries nothing to show.
    if (/^([-*_])\1{2,}$/.test(line)) {
      endPara()
      endList()
      continue
    }
    endList()
    para.push(line)
  }
  endPara()
  endList()
  return blocks
}
