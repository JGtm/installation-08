// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * preload3d.ts — WORK STARTED BEFORE THE VIEW EXISTS, TAKEN OVER BY IT.
 *
 * A host page can mount the scene before it holds the replay document. What does not depend on
 * the document (the map's download and decoding, the variant layer's download) starts then, as a
 * task registered under the key the view will look for. When the view loads, it TAKES the task
 * (`takePreload`): the work is neither started a second time nor restarted, and the view awaits
 * the same promise. A task nobody takes is cancelled by its owner (`startPreload`'s returned
 * function): its request is aborted and what it produced is handed to `dispose`, so an abandoned
 * preload leaves nothing but the session cache's entries.
 *
 * A task is registered under a key the view knows before any answer of the server. Its `file` names what
 * it really loads when the server gives that its own address (the map's file, shared by every match on the
 * map): `preloadedFile` reads it without taking the task.
 *
 * A task holds no scene, no React state and no timer: only the paths and the signal it was given.
 */

/** What a task reports while it runs: an event name and its last two numbers (bytes loaded and total, a step's done and total). */
export type PreloadWatcher = (event: string, a: number, b: number) => void

export class PreloadTask<T> {
  readonly promise: Promise<T>
  private readonly controller = new AbortController()
  private readonly last = new Map<string, [number, number]>()
  private readonly watchers = new Set<PreloadWatcher>()
  /** The address of the file the task loads, when it is not its key. */
  readonly file?: string

  constructor(run: (report: PreloadWatcher, signal: AbortSignal) => Promise<T>, file?: string) {
    this.file = file
    this.promise = run((event, a, b) => this.report(event, a, b), this.controller.signal)
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  private report(event: string, a: number, b: number): void {
    this.last.set(event, [a, b])
    for (const watcher of this.watchers) watcher(event, a, b)
  }

  /** Calls `watcher` with the last value of each event so far, then with each new one; returns the function that stops it. */
  watch(watcher: PreloadWatcher): () => void {
    for (const [event, [a, b]] of this.last) watcher(event, a, b)
    this.watchers.add(watcher)
    return () => { this.watchers.delete(watcher) }
  }

  abort(): void {
    this.controller.abort()
    this.watchers.clear()
  }
}

const tasks = new Map<string, PreloadTask<unknown>>()

/**
 * startPreload runs `run` under `key` unless a task is already registered there, and returns the owner's
 * cancel function: while the task is still registered (nobody took it), it aborts it and gives its result,
 * once it settles, to `dispose`. After a take it does nothing. `file`: see `PreloadTask.file`.
 */
export function startPreload<T>(
  key: string,
  run: (report: PreloadWatcher, signal: AbortSignal) => Promise<T>,
  dispose?: (value: T) => void,
  file?: string,
): () => void {
  let task = tasks.get(key) as PreloadTask<T> | undefined
  if (!task) {
    task = new PreloadTask(run, file)
    tasks.set(key, task as PreloadTask<unknown>)
    const started = task
    started.promise.catch((err) => {
      if (!started.signal.aborted) console.warn('3D replay: preload failed', key, err)
    })
  }
  const mine = task
  return () => {
    if (tasks.get(key) !== mine) return
    tasks.delete(key)
    mine.abort()
    if (dispose) void mine.promise.then(dispose, () => undefined)
  }
}

/** takePreload hands the task registered under `key` to the caller, who now owns it (and aborts it with `abort`); undefined when there is none. */
export function takePreload<T>(key: string): PreloadTask<T> | undefined {
  const task = tasks.get(key) as PreloadTask<T> | undefined
  if (task) tasks.delete(key)
  return task
}

/** preloadedFile: the address of the file loaded by the task waiting under `key`, which stays registered; undefined when there is none. */
export function preloadedFile(key: string): string | undefined {
  return tasks.get(key)?.file
}

/** preloadKeys: the keys of the tasks nobody has taken (tests read the registry's emptiness). */
export function preloadKeys(): string[] {
  return [...tasks.keys()]
}
