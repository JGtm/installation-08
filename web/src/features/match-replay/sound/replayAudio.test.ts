// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * replayAudio.test.ts — THE ENGINE, on a laboratory AudioContext.
 *
 * What is verified here is not heard by ear and breaks silently: that a sound goes out
 * properly (trigger), that it plays to the end of ITS file with an output fade
 * (the duration per category is carried by the asset since 2026-08-16; the player keeps
 * only a safety ceiling), that an absent file stays a MEMORIZED SILENCE (never a
 * re-attempt per kill, never a replacement sound), and that a sustained exchange does
 * not make a wall of voices.
 *
 * jsdom has no Web Audio: the context is an instrumented double that notes what is asked
 * of it. It does not judge the sound render — that is the listening gate that does it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  admitVoice,
  LOUDNESS_WINDOW_S,
  loudnessEnvelope,
  ReplayAudioPlayer,
  SOUND_CUT_MAX_S,
  SOUND_FADE_S,
  SOUND_MAX_VOICES,
  SOUND_STEAL_FADE_S,
  soundEnvelope,
  soundEnvelopeOf,
  voiceLevelAt,
  voiceLevelOf,
  VOLUME_RAMP_S,
} from './replayAudio'
import {
  type FakeContext,
  flushAudio,
  installFakeAudio,
  okAudioResponse,
} from '../test/fakeAudio'

let ctx: FakeContext
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  const fake = installFakeAudio()
  ctx = fake.ctx
  fetchMock = fake.fetchMock
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const flush = flushAudio
const okResponse = okAudioResponse

describe('ReplayAudioPlayer — trigger', () => {
  it('plays a loaded sound: a source started at the current instant', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/static/sounds/halo_infinite/hinf_br75.ogg'])
    await flush()
    p.play('/static/sounds/halo_infinite/hinf_br75.ogg')
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.sources[0].started).toBe(ctx.currentTime)
  })

  it('loads the SAME URL only ONCE, even preceded by several requests', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg', '/a.ogg'])
    p.preload(['/a.ogg'])
    await flush()
    p.preload(['/a.ogg'])
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('several SIMULTANEOUS sounds go out together (an exchange, not a queue)', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg', '/b.ogg', '/c.ogg'])
    await flush()
    p.play('/a.ogg')
    p.play('/b.ogg')
    p.play('/c.ogg')
    expect(ctx.sources).toHaveLength(3)
    expect(ctx.sources.every((s) => s.started === ctx.currentTime)).toBe(true)
  })
})

describe('ReplayAudioPlayer — cut', () => {
  it('plays a sound to the end of its file: fade on the end, not at the second', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/explosion.ogg']) // 3 s of source (a delivered grenade explosion)
    await flush()
    p.play('/explosion.ogg')
    const t0 = ctx.currentTime
    // The voice gain is the last created (the master is born with the player).
    const voice = ctx.gains[ctx.gains.length - 1]
    expect(voice.gain.calls).toEqual([
      ['set', 1, t0],
      ['set', 1, t0 + 3 - SOUND_FADE_S],
      ['ramp', 0, t0 + 3],
    ])
    expect(ctx.sources[0].stopped).toBe(t0 + 3)
  })

  it('a sound longer than the safety ceiling is cut there (asset delivered too long)', async () => {
    const p = new ReplayAudioPlayer(1)
    fetchMock.mockResolvedValueOnce(okResponse(30))
    p.preload(['/entier.ogg'])
    await flush()
    p.play('/entier.ogg')
    const t0 = ctx.currentTime
    const voice = ctx.gains[ctx.gains.length - 1]
    expect(voice.gain.calls).toEqual([
      ['set', 1, t0],
      ['set', 1, t0 + SOUND_CUT_MAX_S - SOUND_FADE_S],
      ['ramp', 0, t0 + SOUND_CUT_MAX_S],
    ])
    expect(ctx.sources[0].stopped).toBe(t0 + SOUND_CUT_MAX_S)
  })

  it('a very short sound plays whole, fade bounded to its half', async () => {
    const p = new ReplayAudioPlayer(1)
    fetchMock.mockResolvedValueOnce(okResponse(0.4))
    p.preload(['/court.ogg'])
    await flush()
    p.play('/court.ogg')
    expect(ctx.sources[0].stopped).toBeCloseTo(ctx.currentTime + 0.4, 6)
    expect(soundEnvelope(0.4).fadeStartS).toBeCloseTo(0.2, 6)
  })
})

describe('ReplayAudioPlayer — clean silence', () => {
  it('absent file (404): NO source, and no re-attempt at each passage', async () => {
    const p = new ReplayAudioPlayer(1)
    fetchMock.mockResolvedValue({ ok: false, status: 404 })
    p.preload(['/absent.ogg'])
    await flush()
    p.play('/absent.ogg')
    p.play('/absent.ogg')
    expect(ctx.sources).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('URL never requested: silence at that instant, loading for the following', async () => {
    const p = new ReplayAudioPlayer(1)
    p.play('/tard.ogg')
    expect(ctx.sources).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await flush()
    p.play('/tard.ogg')
    expect(ctx.sources).toHaveLength(1)
  })

  it('undecodable file: memorized silence, never an exception that breaks the reading', async () => {
    const p = new ReplayAudioPlayer(1)
    vi.spyOn(ctx, 'decodeAudioData').mockRejectedValue(new Error('bouillie'))
    p.preload(['/casse.ogg'])
    await flush()
    expect(() => p.play('/casse.ogg')).not.toThrow()
    expect(ctx.sources).toHaveLength(0)
  })
})

describe('ReplayAudioPlayer — voices and volume', () => {
  it('caps the simultaneous voices, and frees one when a sound ends', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    for (let i = 0; i < SOUND_MAX_VOICES; i++) p.play('/a.ogg')
    const quieter = { gain: 0.5, pan: 0 }
    for (let i = 0; i < 3; i++) p.play('/a.ogg', undefined, undefined, quieter)
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES)
    ctx.currentTime += 3 // they have ended on the audio clock
    p.play('/a.ogg', undefined, undefined, quieter)
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 1)
  })

  it('the CONCLUSION goes out of ceiling, with the normal envelope, without occupying a voice', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg', '/voix.ogg', '/fanfare.ogg'])
    await flush()
    for (let i = 0; i < SOUND_MAX_VOICES; i++) p.play('/a.ogg')
    p.playConclusion('/voix.ogg')
    p.playConclusion('/fanfare.ogg')
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 2)
    // Normal envelope: to the end of the file (3 s here), fade included.
    expect(ctx.sources[SOUND_MAX_VOICES].stopped).toBeCloseTo(ctx.currentTime + 3)
    // A quieter ordinary sound stays refused: the ceiling has not moved.
    const quieter = { gain: 0.5, pan: 0 }
    p.play('/a.ogg', undefined, undefined, quieter)
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 2)
    // The end of the conclusions does not return any voice they had not taken.
    ctx.sources[SOUND_MAX_VOICES].end()
    ctx.sources[SOUND_MAX_VOICES + 1].end()
    p.play('/a.ogg', undefined, undefined, quieter)
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 2)
  })

  it('stopAll (the PAUSE) turns off EVERYTHING in flight, the conclusion excepted', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg', '/voix.ogg'])
    await flush()
    p.play('/a.ogg')
    p.play('/a.ogg')
    p.playConclusion('/voix.ogg')
    p.stopAll()
    const rampEnd = ctx.currentTime + VOLUME_RAMP_S
    // The two ordinary sounds are stopped by the short ramp, not at the end of their file.
    expect(ctx.sources[0].stopped).toBeCloseTo(rampEnd)
    expect(ctx.sources[1].stopped).toBeCloseTo(rampEnd)
    // The conclusion, gone out at the end bound, keeps its normal envelope (3 s here).
    expect(ctx.sources[2].stopped).toBeCloseTo(ctx.currentTime + 3)
  })

  it('the ANNOUNCER voice (round ended) is out of ceiling AND cut by the pause: two distinct rules', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg', '/manche.ogg', '/voix.ogg'])
    await flush()
    for (let i = 0; i < SOUND_MAX_VOICES; i++) p.play('/a.ogg')
    p.playAnnouncer('/manche.ogg') // ceiling reached: the announcement goes out anyway
    p.playConclusion('/voix.ogg')
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 2)
    p.stopAll()
    const rampEnd = ctx.currentTime + VOLUME_RAMP_S
    expect(ctx.sources[SOUND_MAX_VOICES].stopped).toBeCloseTo(rampEnd) // the announcement stops at the pause
    expect(ctx.sources[SOUND_MAX_VOICES + 1].stopped).toBeCloseTo(ctx.currentTime + 3) // the conclusion survives
  })

  it('stopAll returns their voices to the sounds turned off (a finished sound is not cut twice)', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg')
    ctx.sources[0].end()
    p.stopAll()
    expect(ctx.sources[0].stopped).toBeCloseTo(ctx.currentTime + 3)
  })

  it('the initial volume is set at the construction (no first sound at full blast)', () => {
    new ReplayAudioPlayer(0.4)
    expect(ctx.gains[0].gain.value).toBe(0.4)
  })

  it('setVolume ramps (no click) and bounds within 0..1', () => {
    const p = new ReplayAudioPlayer(1)
    const master = ctx.gains[0]
    p.setVolume(0.5)
    p.setVolume(4)
    p.setVolume(-1)
    const t0 = ctx.currentTime
    expect(master.gain.calls.filter((c) => c[0] === 'ramp')).toEqual([
      ['ramp', 0.5, t0 + VOLUME_RAMP_S],
      ['ramp', 1, t0 + VOLUME_RAMP_S],
      ['ramp', 0, t0 + VOLUME_RAMP_S],
    ])
  })

  it('dispose closes the context (nothing runs after the unmount), once the compressors stopped', async () => {
    const p = new ReplayAudioPlayer(1)
    p.dispose()
    await flushAudio()
    expect(ctx.closed).toBe(1)
  })
})

/**
 * SCHEDULED AHEAD ON THE AUDIO CLOCK (fix of 2026-11-16, "sounds come out late, jammed up"). A
 * sound started at the beat that read it came out as late as the frame was long, and every sound
 * of a long frame came out on one instant. What breaks silently: a `when` ignored (the sound starts
 * now, late again), a past `when` honored (a start in the past), a jump that leaves the sounds
 * scheduled ahead to play on the new moment.
 */
describe('ReplayAudioPlayer — scheduling ahead', () => {
  it('play(…, when) starts the source AT `when`, envelope included', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg', undefined, undefined, undefined, { when: ctx.currentTime + 0.08 })
    const at = ctx.currentTime + 0.08
    expect(ctx.sources[0].started).toBeCloseTo(at, 9)
    expect(ctx.sources[0].stopped).toBeCloseTo(at + 3, 9)
    const voice = ctx.gains[ctx.gains.length - 1]
    expect(voice.gain.calls[0]).toEqual(['set', 1, at])
  })

  it('a `when` already past starts now, never in the past', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg', undefined, undefined, undefined, { when: ctx.currentTime - 0.5 })
    expect(ctx.sources[0].started).toBe(ctx.currentTime)
  })

  it('timeAt maps a page moment onto the audio clock, a past one onto now', () => {
    const p = new ReplayAudioPlayer(1)
    expect(p.timeAt(1_080, 1_000)).toBeCloseTo(ctx.currentTime + 0.08, 9)
    expect(p.timeAt(900, 1_000)).toBe(ctx.currentTime)
  })

  it('cancelPending drops what has not started, and leaves what sounds', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg') // sounding
    p.play('/a.ogg', undefined, undefined, undefined, { when: ctx.currentTime + 0.05 }) // scheduled ahead
    p.cancelPending()
    expect(ctx.sources[0].stopped).toBeCloseTo(ctx.currentTime + 3, 9)
    // Stopped before its start: it never sounds.
    expect(ctx.sources[1].stopped!).toBeLessThanOrEqual(ctx.sources[1].started!)
  })

  it('the pause (stopAll) drops the sounds scheduled ahead too', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg', undefined, undefined, undefined, { when: ctx.currentTime + 0.05 })
    p.stopAll()
    expect(ctx.sources[0].stopped!).toBeLessThanOrEqual(ctx.sources[0].started!)
  })
})

/**
 * THE CEILING ON THE AUDIO CLOCK, AND WHO KEEPS A SLOT. A slot used to be returned when the
 * browser delivered `onended`, which a busy main thread delays; and a full ceiling refused
 * whatever came last, so the far footsteps of seven Spartans held the slots against the followed
 * player's own shots (measured on d01ba030: 20-29% of his sounds refused).
 */
describe('ReplayAudioPlayer — the ceiling keeps the loudest', () => {
  const far = { gain: 0.1, pan: 0 }

  it('a slot frees at its sound\'s END on the audio clock, without waiting for `onended`', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    for (let i = 0; i < SOUND_MAX_VOICES; i++) p.play('/a.ogg')
    ctx.currentTime += 3 // the eight have ended; no `onended` delivered yet
    p.play('/a.ogg')
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 1)
  })

  it('full of far sounds, a louder one takes the quietest slot, which fades out without a click', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    for (let i = 0; i < SOUND_MAX_VOICES - 1; i++) p.play('/a.ogg', undefined, undefined, { gain: 0.3, pan: 0 })
    p.play('/a.ogg', undefined, undefined, far) // the quietest, the last one in
    const victim = ctx.sources[SOUND_MAX_VOICES - 1]
    const victimGain = ctx.gains[ctx.gains.length - 1]
    p.play('/a.ogg') // the followed player's own sound: full level
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 1)
    const t0 = ctx.currentTime
    expect(victim.stopped).toBeCloseTo(t0 + SOUND_STEAL_FADE_S, 9)
    expect(victimGain.gain.calls.slice(-2)).toEqual([['set', 0.1, t0], ['ramp', 0, t0 + SOUND_STEAL_FADE_S]])
    // The others keep their whole file.
    expect(ctx.sources[0].stopped).toBeCloseTo(t0 + 3, 9)
  })

  it('a placed sound strictly quieter than every voice in flight is refused', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    for (let i = 0; i < SOUND_MAX_VOICES; i++) p.play('/a.ogg', undefined, undefined, far)
    p.play('/a.ogg', undefined, undefined, { gain: 0.05, pan: 0 })
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES)
    expect(ctx.sources.every((s) => s.stopped === ctx.currentTime + 3)).toBe(true)
  })

  it('a tie goes to the NEWER sound: it takes the oldest of the equal voices', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    const t0 = ctx.currentTime
    for (let i = 0; i < SOUND_MAX_VOICES; i++) {
      p.play('/a.ogg', undefined, undefined, far)
      ctx.currentTime += 0.01
    }
    p.play('/a.ogg', undefined, undefined, far) // same level as all
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 1)
    expect(ctx.sources[0].stopped).toBeCloseTo(ctx.currentTime + SOUND_STEAL_FADE_S, 9)
    expect(ctx.sources[1].stopped).toBeCloseTo(t0 + 0.01 + 3, 9)
  })
})

/**
 * EVERY SHOT SOUNDS (measured 2026-12-07 on dfc00732 against the real-game recording: the followed
 * player fires 8 Bandit shots 396 ms apart, film 69.498 to 72.633 s; the ledger has all 8, our mix
 * played 7). A first-person shot is several layers of 1.3 to 5 s at about one level, so a burst
 * fills the ceiling with its own equal-level tails, and a "strictly quieter" rule refused the rest.
 */
describe('ReplayAudioPlayer — the followed player\'s burst', () => {
  const LAYERS = ['/crack.ogg', '/body.ogg', '/tail.ogg']

  async function burstPlayer(): Promise<ReplayAudioPlayer> {
    const p = new ReplayAudioPlayer(1)
    fetchMock
      .mockResolvedValueOnce(okResponse(1.3))
      .mockResolvedValueOnce(okResponse(3))
      .mockResolvedValueOnce(okResponse(5))
    p.preload(LAYERS)
    await flush()
    return p
  }

  it('8 own shots of equal level, 396 ms apart, three layers of 1.3 to 5 s: every layer of every shot starts', async () => {
    const p = await burstPlayer()
    const t0 = ctx.currentTime
    for (let shot = 0; shot < 8; shot++) {
      for (const url of LAYERS) p.play(url, undefined, undefined, undefined, { own: true })
      ctx.currentTime += 0.396
    }
    expect(ctx.sources).toHaveLength(8 * LAYERS.length)
    for (let shot = 0; shot < 8; shot++) {
      for (let l = 0; l < LAYERS.length; l++) {
        const s = ctx.sources[shot * LAYERS.length + l]
        expect(s.started).toBeCloseTo(t0 + shot * 0.396, 9)
        // Audible at its onset: not cut there.
        expect(s.stopped!).toBeGreaterThan(s.started! + SOUND_STEAL_FADE_S)
      }
    }
  })

  it('a full ceiling of louder world sounds never refuses the followed player\'s own sound', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    const loud = { gainDb: 6, playbackRate: 1 }
    for (let i = 0; i < SOUND_MAX_VOICES; i++) p.play('/a.ogg', loud)
    p.play('/a.ogg', undefined, undefined, undefined, { own: true }) // level 1 against 2
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 1)
    expect(ctx.sources[SOUND_MAX_VOICES].stopped).toBeCloseTo(ctx.currentTime + 3, 9)
    // Exactly one of the louder voices gave its slot, with the short fade.
    expect(ctx.sources.filter((s) => s.stopped === ctx.currentTime + SOUND_STEAL_FADE_S)).toHaveLength(1)
  })

  it('ranks by the level NOW: a 4 s old tail gives its slot before a fresh quieter voice', async () => {
    const p = new ReplayAudioPlayer(1)
    // A decaying file (a gunshot's tail): the peak halves every 0.5 s over 6 s.
    const rate = 1000
    const data = Float32Array.from({ length: 6 * rate }, (_, i) => 0.5 ** (i / rate / 0.5))
    const decaying = { duration: 6, length: data.length, sampleRate: rate, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer
    vi.spyOn(ctx, 'decodeAudioData').mockResolvedValueOnce(decaying)
    p.preload(['/tail.ogg', '/a.ogg'])
    await flush()
    p.play('/tail.ogg') // authored level 1
    ctx.currentTime += 4
    for (let i = 0; i < SOUND_MAX_VOICES - 1; i++) p.play('/a.ogg', undefined, undefined, { gain: 0.5, pan: 0 })
    p.play('/a.ogg', undefined, undefined, { gain: 0.4, pan: 0 }) // quieter than every fresh voice
    expect(ctx.sources).toHaveLength(SOUND_MAX_VOICES + 1)
    expect(ctx.sources[0].stopped).toBeCloseTo(ctx.currentTime + SOUND_STEAL_FADE_S, 9)
  })
})

describe('admitVoice — the single rule of the ceiling', () => {
  const slot = (level: number, endS = 10, fadeStartS = 9) => ({ level, endS, fadeStartS })

  it('under the ceiling: admitted, nothing taken', () => {
    expect(admitVoice([slot(1)], 0, 0.01)).toEqual({ admit: true })
  })

  it('ended slots do not count', () => {
    const full = Array.from({ length: SOUND_MAX_VOICES }, () => slot(1, 2))
    expect(admitVoice(full, 2, 0.01)).toEqual({ admit: true })
  })

  it('full: takes the QUIETEST when the newcomer is at least as loud; a tie goes to the newer', () => {
    const full = [...Array.from({ length: SOUND_MAX_VOICES - 2 }, () => slot(0.5)), slot(0.2), slot(0.05)]
    expect(admitVoice(full, 0, 0.3)).toEqual({ admit: true, steal: full[SOUND_MAX_VOICES - 1] })
    expect(admitVoice(full, 0, 0.05)).toEqual({ admit: true, steal: full[SOUND_MAX_VOICES - 1] })
    expect(admitVoice(full, 0, 0.04)).toEqual({ admit: false })
  })

  it('the followed player\'s own sound is never refused, even quieter than every voice', () => {
    const full = Array.from({ length: SOUND_MAX_VOICES }, (_, i) => slot(i === 5 ? 1.5 : 2))
    expect(admitVoice(full, 0, 0.1, false, true)).toEqual({ admit: true, steal: full[5] })
    // An own footstep too, though only shots hold the slots.
    expect(admitVoice(full, 0, 0.1, true, true)).toEqual({ admit: true, steal: full[5] })
  })

  it('ranks by the level NOW: the loudness envelope and the fade, not the start level', () => {
    // A loud voice started 4 s ago whose file has decayed to 2% there.
    const env = Float32Array.from({ length: 100 }, (_, w) => (w * LOUDNESS_WINDOW_S < 4 ? 1 : 0.02))
    const tail = { level: 1, startS: 0, endS: 5, fadeStartS: 4.75, loudness: env }
    expect(voiceLevelAt(tail, 1)).toBe(1)
    expect(voiceLevelAt(tail, 4.1)).toBeCloseTo(0.02, 6)
    const full = [...Array.from({ length: SOUND_MAX_VOICES - 1 }, () => ({ ...slot(0.5), startS: 4 })), tail]
    expect(admitVoice(full, 4.1, 0.3)).toEqual({ admit: true, steal: tail })
  })

  it('loudnessEnvelope: peak per window, 1 at the loudest', () => {
    const rate = 1000
    const data = Float32Array.from({ length: rate }, (_, i) => (i < rate / 2 ? 0.8 : 0.2))
    const env = loudnessEnvelope({ length: rate, sampleRate: rate, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer)!
    expect(env).toHaveLength(Math.ceil(1 / LOUDNESS_WINDOW_S))
    expect(env[0]).toBe(1)
    expect(env[env.length - 1]).toBeCloseTo(0.25, 6)
  })

  it('a FOOTSTEP takes only a footstep\'s slot, never a shot\'s, even a quieter one', () => {
    const shots = Array.from({ length: SOUND_MAX_VOICES - 1 }, () => slot(0.1))
    const withFoot = [...shots, { ...slot(0.2), footstep: true }]
    // Louder than every shot, but a step: it may only take the step's slot, and only if louder.
    expect(admitVoice([...shots, slot(0.1)], 0, 0.7, true)).toEqual({ admit: false })
    expect(admitVoice(withFoot, 0, 0.7, true)).toEqual({ admit: true, steal: withFoot[SOUND_MAX_VOICES - 1] })
    // A shot takes any quieter slot, a step's included.
    expect(admitVoice(withFoot, 0, 0.5)).toEqual({ admit: true, steal: shots[0] })
  })

  it('a voice already in its fade ranks at its faded level, so it goes first', () => {
    const fading = slot(0.6, 10, 1)
    const full = [...Array.from({ length: SOUND_MAX_VOICES - 1 }, () => slot(0.5)), fading]
    expect(admitVoice(full, 9, 0.3)).toEqual({ admit: true, steal: fading })
  })

  it('voiceLevelOf: event gain x distance, the level the voice plays at', () => {
    expect(voiceLevelOf()).toBe(1)
    expect(voiceLevelOf({ gainDb: -6 }, { gain: 0.5 })).toBeCloseTo(0.5 * 10 ** (-6 / 20), 9)
  })

  it('a taken slot cuts the envelope where it is taken (the export writes it into the shape)', () => {
    expect(soundEnvelopeOf(3, { stealS: 1 })).toEqual({ fadeStartS: 1, stopS: 1 + SOUND_STEAL_FADE_S, loop: false })
    // Taken during its own fade: nothing changes.
    expect(soundEnvelopeOf(3, { stealS: 2.9 })).toEqual(soundEnvelopeOf(3))
    expect(soundEnvelopeOf(1, { holdS: 5, stealS: 2 }).loop).toBe(true)
  })
})

/**
 * THE STEREO PAN — a spatialized sound sounds lower according to its distance and to one side.
 * What breaks silently: a centered sound that would still open a panner (one more node, a
 * cost for nothing), or a sound to one side that would pass without it (no error raised, the
 * sound would sound at the center).
 */
describe('ReplayAudioPlayer — the stereo pan', () => {
  it('without a place: a mono take is 2D, one panner at center (0.7071 per side), the gain unchanged', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg')
    expect(ctx.panners).toHaveLength(1)
    expect(ctx.panners[0].pan.value).toBe(0)
    const voice = ctx.gains[ctx.gains.length - 1]
    expect(voice.gain.calls[0]).toEqual(['set', 1, ctx.currentTime])
  })

  it('a place to one side: a panner on the right side, and the gain multiplied', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg', undefined, undefined, { gain: 0.5, pan: 0.6 })
    expect(ctx.panners).toHaveLength(1)
    // The game's 3D law: lateral 0.6 in front is about 37 degrees right, power 0.98 to R.
    expect(ctx.panners[0].pan.value).toBeGreaterThan(0.6)
    const voice = ctx.gains[ctx.gains.length - 1]
    expect(voice.gain.calls[0]).toEqual(['set', 0.5, ctx.currentTime])
  })

  it('a CENTERED place (pan 0): the panner at center (3D mono dead ahead, 0.7071 per side), the gain multiplied', async () => {
    const p = new ReplayAudioPlayer(1)
    p.preload(['/a.ogg'])
    await flush()
    p.play('/a.ogg', undefined, undefined, { gain: 0.5, pan: 0 })
    expect(ctx.panners).toHaveLength(1)
    expect(ctx.panners[0].pan.value).toBeCloseTo(0, 9)
    const voice = ctx.gains[ctx.gains.length - 1]
    expect(voice.gain.calls[0]).toEqual(['set', 0.5, ctx.currentTime])
  })
})

/**
 * THE RECORDING TAP — the parallel output that feeds the captured video.
 *
 * WHAT BREAKS SILENTLY HERE, and that is the reason for these three cases: a mute clip
 * raises no error. If the tap is plugged somewhere other than the real output — on the
 * master while the distance chain is in place — the sound continues out of the speakers and
 * the file, for its part, contains nothing. Nothing in the interface would say it.
 */
describe('ReplayAudioPlayer — the recording track', () => {
  it('plugs the MASTER on the tap, IN ADDITION to the speakers', () => {
    const p = new ReplayAudioPlayer(1)
    const master = ctx.gains[0]
    expect(ctx.streamDests).toHaveLength(0) // nothing until we film
    const track = p.recordingTrack()
    expect(ctx.streamDests).toHaveLength(1)
    expect(track).toBe(ctx.streamDests[0].track)
    // The TWO outputs, not one in place of the other: filming does not cut the listening.
    expect(master.connections).toContain(ctx.destination)
    expect(master.connections).toContain(ctx.streamDests[0])
  })

  it('opens only ONE tap, even requested several times', () => {
    // A following clip reuses the same track; recreating one per recording would leave
    // nodes behind it, and the graph would grow at each button press.
    const p = new ReplayAudioPlayer(1)
    const a = p.recordingTrack()
    const b = p.recordingTrack()
    expect(ctx.streamDests).toHaveLength(1)
    expect(a).toBe(b)
  })

  it('follows the DISTANCE CHAIN: it is the last node that feeds the tap', () => {
    const p = new ReplayAudioPlayer(1)
    p.recordingTrack()
    p.setDistance({ gainDb: -6, cutoffHz: 4_000 })
    const filtre = ctx.filters[0]
    expect(filtre.connections).toContain(ctx.destination)
    expect(filtre.connections).toContain(ctx.streamDests[0])
    // And the master no longer doubles the output: it passes through the chain.
    expect(ctx.gains[0].connections).not.toContain(ctx.streamDests[0])
  })

  it('a browser without an audio stream returns `null` rather than raising', () => {
    ;(ctx as unknown as Record<string, unknown>).createMediaStreamDestination = undefined
    const p = new ReplayAudioPlayer(1)
    expect(p.recordingTrack()).toBeNull()
  })
})

describe('ReplayAudioPlayer — the reverb send of a sound', () => {
  const URL_ = '/static/sounds/halo_infinite/foot_00000001.ogg'
  /** The voice's output after its fold (`panLaw.ts`: a mono take leaves through its panner). */
  const outOf = <T extends { connections: unknown[] }>(g: T): { connections: unknown[] } => {
    const first = g.connections[0] as { connections: unknown[] }
    return ctx.panners.includes(first as never) ? first : g
  }
  const voiceOf = (p: ReplayAudioPlayer, reverbDb?: number) => {
    const before = ctx.gains.length
    p.play(URL_, undefined, undefined, undefined, { reverbDb })
    return ctx.gains.slice(before).map((g, i) => (i === 0 ? Object.assign(Object.create(g), { connections: outOf(g).connections }) : g))
  }
  it('feeds the send directly at the reference, through its own level with one, not at all when dry or without data', async () => {
    const p = new ReplayAudioPlayer(1)
    const { send } = p.reverbBus()
    p.preload([URL_])
    await flush()
    voiceOf(p) // the first play makes the output bus's node (the game's Audio settings)
    const plain = voiceOf(p) // no send data: dry (the announcer, a grenade blast layer)
    expect(plain).toHaveLength(1)
    expect(plain[0].connections).not.toContain(send)
    const [atRef] = voiceOf(p, 0) // a chain whose 0x17 sum is 0 dB sends at 1
    expect(atRef.connections).toContain(send)
    const [voice, sendGain] = voiceOf(p, 14)
    expect(voice.connections).not.toContain(send)
    expect(voice.connections).toContain(sendGain)
    expect(sendGain.gain.value).toBeCloseTo(10 ** (14 / 20), 3)
    expect(sendGain.connections).toContain(send)
    const dry = voiceOf(p, -90)
    expect(dry).toHaveLength(1)
    expect(dry[0].connections).not.toContain(send)
    // Slot 31's far frag tail at 16.7 units (Library wwise-runtime-math.md section 6): dry 0.1121,
    // game aux curve 0.308, +15 dB of 0x17: the send is 10^(15/20) x 0.308, whatever the dry level.
    const before = ctx.gains.length
    p.play(URL_, undefined, undefined, { gain: 0.1121, pan: 0, aux: 0.308 }, { reverbDb: 15 })
    const [, placedSend] = ctx.gains.slice(before)
    expect(placedSend.gain.value * 0.1121).toBeCloseTo(10 ** (15 / 20) * 0.308, 3)
    // A far tail whose dry curve is silent there but whose game aux curve is not: played, dry 0,
    // the send alive at 10^(15/20) x 0.2.
    const before2 = ctx.gains.length
    p.play(URL_, undefined, undefined, { gain: 0, pan: 0, aux: 0.2 }, { reverbDb: 15 })
    const [tailVoice, tailSend] = ctx.gains.slice(before2)
    expect(outOf(tailVoice).connections).toEqual([tailSend]) // no dry connection
    expect(tailSend.gain.value).toBeCloseTo(10 ** (15 / 20) * 0.2, 3)
    expect(tailSend.connections).toContain(send)
    // Silent on both: not played.
    const before3 = ctx.gains.length
    p.play(URL_, undefined, undefined, { gain: 0, pan: 0, aux: 0 }, { reverbDb: 15 })
    expect(ctx.gains.length).toBe(before3)  })
})