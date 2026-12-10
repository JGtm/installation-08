// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// upstream-watch.test.mjs — node --test tools/upstream-watch.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addedLines, boundaryFiles, oldNameHits, report, touchesDecoder } from './upstream-watch.mjs'

test('a commit that touches the contributor decoder copy is a decoder commit', () => {
  assert.equal(touchesDecoder(['web/src/a.ts', 'third_party/film-decoder/replay/x.go']), true)
  assert.equal(touchesDecoder(['third_party/map-images/a.go']), false)
})

test('boundary files are the Go serve files, internal/build and the web adapter', () => {
  const files = ['cmd/infinite-theater-3d/serve_ledger.go', 'cmd/infinite-theater-3d/main.go', 'internal/build/filmkills.go', 'web/src/lib/replay/publishedDocument.ts', 'web/src/screens/X.tsx']
  assert.deepEqual(boundaryFiles(files), [files[0], files[2], files[3]])
})

test('old channel names count on added boundary lines only, in both spellings', () => {
  const patch = [
    '+++ b/cmd/infinite-theater-3d/serve_ledger.go',
    '+\tfor _, d := range b.doc.Damages {',
    '+\tvar killCauses []int',
    '+\tdamage := 1',
    '+++ b/web/src/screens/X.tsx',
    '+  doc.damages',
    '--- a/web/src/lib/replay/publishedDocument.ts',
    '+++ b/web/src/lib/replay/publishedDocument.ts',
    '-  doc.actions',
  ].join('\n')
  const hits = oldNameHits(addedLines(patch))
  assert.deepEqual(hits.map((h) => h.names), [['Damages'], ['killCauses']])
})

test('the report names the decoder commits apart from the others', () => {
  const commits = [
    { sha: 'a'.repeat(40), subject: 'fix(film-decoder): x', files: ['third_party/film-decoder/replay/a.go'] },
    { sha: 'b'.repeat(40), subject: 'feat: y', files: ['internal/build/filmkills.go'] },
  ]
  const text = report('c'.repeat(40), 'origin/main', commits, () => '+++ b/internal/build/filmkills.go\n+x := doc.EntityDamages')
  assert.match(text, /1 touch the decoder, 1 other/)
  assert.match(text, /boundary: internal\/build\/filmkills\.go/)
  assert.match(text, /OLD NAME EntityDamages/)
})
