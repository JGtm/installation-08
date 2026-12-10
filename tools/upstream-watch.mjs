// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// upstream-watch.mjs — what the contributor's line holds that this fork has not merged yet.
//
//   node tools/upstream-watch.mjs [ref]          (ref defaults to origin/main; run `git fetch origin --tags` first)
//
// It takes the merge base of `ref` and the fork's integration branch (HEAD unless --into <branch>), then
// lists the commits of `ref` since that base in two groups:
//   1. commits that touch `third_party/film-decoder`: the decoder is published separately in this fork
//      (go.mod), so these are carried into the published decoder by hand, never merged here;
//   2. the other commits. For these it names the files of the reading boundary they touch (the Go that
//      reads the published document, the one web module that adapts it) and the OLD channel names found
//      on their added lines, since a read of an old name finds nothing in the published document.
// It writes nothing. `node tools/upstream-watch.mjs --self-test` runs the pure parts on a sample.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const DECODER_DIR = 'third_party/film-decoder/'

/** The files that read the published document: a change there can read a channel the fork does not publish. */
export const BOUNDARY = [
  /^cmd\/infinite-theater-3d\/serve_[^/]*\.go$/,
  /^internal\/build\/.*\.go$/,
  /^web\/src\/lib\/replay\/publishedDocument\.ts$/,
  /^web\/src\/lib\/api\/(types|generated)\.ts$/,
]

/** Channel names the contributor's decoder used and the published one renamed (docs: the decoder-reuse notes, 2.3). */
export const OLD_CHANNEL_NAMES = ['damages', 'actions', 'entityDamages', 'killCauses']

const OLD_RE = new RegExp(
  `\\b(${OLD_CHANNEL_NAMES.flatMap((n) => [n, n[0].toUpperCase() + n.slice(1)]).join('|')})\\b`,
  'g',
)

export const touchesDecoder = (files) => files.some((f) => f.startsWith(DECODER_DIR))
export const boundaryFiles = (files) => files.filter((f) => BOUNDARY.some((re) => re.test(f)))

/** Added lines of a `git show -U0` patch, with their file. */
export function addedLines(patch) {
  const out = []
  let file = ''
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '')
    else if (line.startsWith('+') && !line.startsWith('+++')) out.push({ file, text: line.slice(1) })
  }
  return out
}

/** The old channel names on added lines of the boundary files, one entry per line. */
export function oldNameHits(lines) {
  const hits = []
  for (const { file, text } of lines) {
    if (!BOUNDARY.some((re) => re.test(file))) continue
    const names = [...new Set(text.match(OLD_RE) ?? [])]
    if (names.length) hits.push({ file, names, text: text.trim().slice(0, 120) })
  }
  return hits
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 }).trimEnd()

/** Commits of `ref` not in `base`, oldest first, each with its files and its added lines. */
export function commitsSince(base, ref) {
  const shas = git('rev-list', '--reverse', '--no-merges', `${base}..${ref}`).split('\n').filter(Boolean)
  return shas.map((sha) => ({
    sha,
    subject: git('log', '-1', '--format=%s', sha),
    files: git('diff-tree', '--no-commit-id', '--name-only', '-r', sha).split('\n').filter(Boolean),
  }))
}

export function report(base, ref, commits, patchOf) {
  const dec = commits.filter((c) => touchesDecoder(c.files))
  const rest = commits.filter((c) => !touchesDecoder(c.files))
  const out = [`since ${base.slice(0, 8)} on ${ref}: ${commits.length} commits (${dec.length} touch the decoder, ${rest.length} other)`, '']
  out.push('== To carry into the published decoder (touch third_party/film-decoder) ==')
  for (const c of dec) out.push(`${c.sha.slice(0, 8)} ${c.subject}`, ...c.files.filter((f) => f.startsWith(DECODER_DIR)).map((f) => `    ${f}`))
  if (!dec.length) out.push('(none)')
  out.push('', '== Other commits ==')
  for (const c of rest) {
    const bf = boundaryFiles(c.files)
    const hits = bf.length ? oldNameHits(addedLines(patchOf(c.sha, bf))) : []
    out.push(`${c.sha.slice(0, 8)} ${c.subject}`)
    for (const f of bf) out.push(`    boundary: ${f}`)
    for (const h of hits) out.push(`    OLD NAME ${h.names.join(',')} in ${h.file}: ${h.text}`)
  }
  if (!rest.length) out.push('(none)')
  return out.join('\n')
}

function main(argv) {
  if (argv.includes('--self-test')) return selfTest()
  const into = argv.includes('--into') ? argv[argv.indexOf('--into') + 1] : 'HEAD'
  const ref = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--into') ?? 'origin/main'
  const base = git('merge-base', ref, into)
  const patchOf = (sha, files) => git('show', '--format=', '-U0', sha, '--', ...files)
  console.log(report(base, ref, commitsSince(base, ref), patchOf))
}

function selfTest() {
  const patch = [
    '+++ b/cmd/infinite-theater-3d/serve_x.go',
    '+\tfor _, d := range doc.Damages {',
    '+\tok := true',
    '+++ b/web/src/screens/Other.tsx',
    '+  doc.actions',
  ].join('\n')
  const hits = oldNameHits(addedLines(patch))
  console.log(JSON.stringify(hits))
  if (hits.length !== 1 || hits[0].names[0] !== 'Damages') process.exit(1)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
