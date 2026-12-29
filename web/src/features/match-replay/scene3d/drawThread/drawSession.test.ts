// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { beforeEach, expect, it, vi } from 'vitest'

import { DrawClient } from './drawClient'
import { drawSession, dropDrawSession } from './drawSession'
import type { FromWorker, ToWorker } from './protocol'

const newThread = () => {
  const sent: ToWorker[] = []
  return { sent, onmessage: null as ((e: { data: FromWorker }) => void) | null, onerror: null as ((e: ErrorEvent) => void) | null, terminate: vi.fn(), postMessage: (m: ToWorker) => { sent.push(m) } }
}
let threads: ReturnType<typeof newThread>[] = []
const start = () => { const t = newThread(); threads.push(t); return t as unknown as Worker }
const say = (t: ReturnType<typeof newThread>, m: unknown) => t.onmessage?.({ data: m as FromWorker })
const opened = (t: ReturnType<typeof newThread>) => t.sent.filter((m) => m.type === 'open')
const match = { match: {}, view: {}, inputs: {}, film: 0 } as never

beforeEach(() => {
  threads = []
  dropDrawSession()
  document.body.replaceChildren()
  HTMLCanvasElement.prototype.transferControlToOffscreen = function () { return {} as OffscreenCanvas }
})

it('ends the thread with its match, and gives the next match a new one with a canvas of its own', () => {
  const host = document.createElement('div')
  const first = drawSession(start)
  const a = new DrawClient(host, {}, first)
  a.open(match)
  a.close()
  // Ended with its match open: a thread closing its own workers as it is ended may never go away.
  expect(threads[0]!.terminate).toHaveBeenCalledTimes(1)
  expect(threads[0]!.sent.some((m) => m.type === 'close')).toBe(false)
  expect(host.childElementCount).toBe(0)
  expect(document.body.childElementCount).toBe(0)

  const onReady = vi.fn()
  const second = drawSession(start)
  const b = new DrawClient(host, { onReady }, second)
  b.open(match)
  expect(threads).toHaveLength(2)
  expect(second.canvas).not.toBe(first.canvas)
  expect(opened(threads[1]!).map((m) => m.canvas !== null)).toEqual([true])
  // A view closed twice, or late, neither speaks nor touches the next match's thread and picture.
  a.close()
  a.film(5)
  expect(threads[0]!.sent.some((m) => m.type === 'film')).toBe(false)
  expect(threads[1]!.terminate).not.toHaveBeenCalled()
  expect(host.contains(second.canvas)).toBe(true)
  say(threads[1]!, { type: 'ready', match: 1 })
  expect(onReady).toHaveBeenCalledTimes(1)
})

it('leaves nothing on the page that points at an ended thread', () => {
  const removed = vi.spyOn(window, 'removeEventListener')
  const session = drawSession(start)
  const a = new DrawClient(document.createElement('div'), {}, session)
  a.open(match)
  a.close()
  expect([threads[0]!.onmessage, threads[0]!.onerror, session.hear, session.failed]).toEqual([null, null, null, null])
  expect(removed.mock.calls.some(([type]) => type === 'pagehide')).toBe(true)
  removed.mockRestore()
  threads[0]!.terminate.mockClear()
  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }))
  expect(threads[0]!.terminate).not.toHaveBeenCalled()
})

it('gives the first match the thread started before it, and a match beside an open one its own', () => {
  const ahead = drawSession(start)
  expect(drawSession(start)).toBe(ahead)
  new DrawClient(document.createElement('div'), {}, ahead).open(match)
  expect(drawSession(start)).not.toBe(ahead)
  expect(threads).toHaveLength(2)
})

it('starts anew after a thread whose script did not load', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const onLoad = vi.fn()
  const session = drawSession(start)
  new DrawClient(document.createElement('div'), { onLoad }, session)
  threads[0]!.onerror!({ message: 'no script' } as ErrorEvent)
  expect(onLoad).toHaveBeenCalledWith({ kind: 'error' })
  expect(threads[0]!.terminate).toHaveBeenCalled()
  expect(drawSession(start)).not.toBe(session)
  quiet.mockRestore()
})

it('plays the labels the thread asks for', () => {
  const session = drawSession(start)
  new DrawClient(document.createElement('div'), {}, session)
  say(threads[0]!, { type: 'labels', match: 1, dom: [['new', 5, 'div', null], ['text', 5, 'Ann'], ['kids', 0, [5]]] })
  expect(session.labels.textContent).toBe('Ann')
  say(threads[0]!, { type: 'labels', match: 1, dom: [['kids', 0, []]] })
  expect(session.labels.textContent).toBe('')
})

it('ends the thread when the page goes away, not when the page is only set aside', () => {
  drawSession(start)
  const hide = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }))
  hide(true)
  expect(threads[0]!.terminate).not.toHaveBeenCalled()
  hide(false)
  expect(threads[0]!.terminate).toHaveBeenCalled()
})

it('a question asked after its view closed fails, as one waiting at the close does, and settle ends', async () => {
  const client = new DrawClient(document.createElement('div'), {}, drawSession(start))
  client.open(match)
  const waiting = expect(client.call('exportFrame')).rejects.toThrow('the draw thread closed')
  client.close()
  await waiting
  await expect(client.call('exportFrame')).rejects.toThrow('the draw thread closed')
  client.tell('setFilm', 1)
  expect(client.orders).toBe(0)
  await client.settle(2)
})
