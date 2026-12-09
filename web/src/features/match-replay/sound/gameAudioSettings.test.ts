// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

import { describe, expect, it } from 'vitest';
import { busIndex, chainGain, chainGainBelowMaster, compressorRuns, defaultSettings, masterGain, withHaloDefaults, type MixManifest } from './gameAudioSettings';
import { masterCompressor } from './masterBus';

const lin: [number, number, number][] = [
  [0, -1, 4],
  [1, 0, 4],
];
const vol = (param: string, propertyId = 0) => ({ param, paramId: '', property: 'volume', propertyId, scaling: 2, accum: 2, points: lin });
const trim = (y: number) => ({ param: 'dynamic_range', paramId: 'b122cc8a', property: 'bus_volume', propertyId: 5, scaling: 2, accum: 2, points: [[0, 0, 4], [1, y, 4]] as [number, number, number][] });

// A slice of the game's graph (mix.json, the installed init bank): the Bandit's first-person bus
// 41c67740 (sfx, -2 dB trim) under 2b3a6b8c under the own master 624ab2d3; an ambience bus; the
// reverb group 14ba04a5 under the world master 44148a3c.
const manifest: MixManifest = {
  version: 1,
  params: [
    { name: 'audiooptions_sfx_volume', id: '70ebab46', setting: 'spec_control_sfx_volume', default: 1, hasDefault: true },
    { name: 'dynamic_range', id: 'b122cc8a', setting: 'spec_control_dynamic_range', default: 0, hasDefault: true },
  ],
  buses: [
    { id: '44148a3c', volumeDb: -2, isMaster: true, rtpcs: [vol('audiooptions_master_volume', 5), { param: 'dynamic_range', paramId: 'b122cc8a', property: 'bypass_fx1', propertyId: 30, scaling: 0, accum: 4, points: [[0, 1, 9], [1, 0, 9]] }] },
    { id: '624ab2d3', volumeDb: -2, isMaster: true, rtpcs: [vol('audiooptions_master_volume', 5)] },
    { id: '2b3a6b8c', parent: '624ab2d3', volumeDb: 0 },
    { id: '41c67740', parent: '2b3a6b8c', volumeDb: 0, rtpcs: [vol('audiooptions_sfx_volume'), trim(-0.205672)] },
    { id: '14ba04a5', parent: '44148a3c', volumeDb: 2, rtpcs: [vol('audiooptions_sfx_volume')] },
    { id: 'aaaa0001', parent: '14ba04a5', volumeDb: 0, rtpcs: [vol('audiooptions_sfx_volume'), vol('audiooptions_ambience_volume')] },
  ],
};
const buses = busIndex(manifest);
const base = defaultSettings(manifest);

describe('chainGain', () => {
  it('defaults to slider 10 and Dynamic Mode from the manifest', () => {
    expect(base).toMatchObject({ master: 10, sfx: 10, dynamicRange: 0 });
    expect(chainGain(buses, '41c67740', base)).toBeCloseTo(1, 9);
  });
  it('gives the Bandit bus its -2 dB trim in Compressed Mode', () => {
    expect(chainGain(buses, '41c67740', { ...base, dynamicRange: 1 })).toBeCloseTo(1 - 0.205672, 6);
  });
  it('halves a sound at sfx 5', () => {
    expect(chainGain(buses, '41c67740', { ...base, sfx: 5 })).toBeCloseTo(0.5, 9);
  });
  it('multiplies ambience and sfx on an ambience bus only', () => {
    const s = { ...base, ambience: 3 };
    expect(chainGain(buses, 'aaaa0001', s)).toBeCloseTo(0.3, 9);
    expect(chainGain(buses, '14ba04a5', s)).toBeCloseTo(1, 9);
  });
  it('scales every chain by the master slider', () => {
    expect(chainGain(buses, '41c67740', { ...base, master: 5 })).toBeCloseTo(0.5, 9);
  });
  it('treats a sound without a bus id as sfx under the world master', () => {
    expect(chainGain(buses, undefined, { ...base, sfx: 5, dynamicRange: 1 })).toBeCloseTo(0.5, 9);
  });
});

describe('compressorRuns', () => {
  it('bypasses the master compressor in Dynamic Mode and runs it in Compressed Mode', () => {
    expect(compressorRuns(buses.get('44148a3c'), base)).toBe(false);
    expect(compressorRuns(buses.get('44148a3c'), { ...base, dynamicRange: 1 })).toBe(true);
  });
});

describe('live graph split', () => {
  it('keeps the master fader out of the chain node and on the master', () => {
    const s = { ...base, master: 5, sfx: 5, dynamicRange: 1 as const };
    expect(chainGainBelowMaster(buses, '41c67740', s)).toBeCloseTo(0.5 * (1 - 0.205672), 6);
    expect(masterGain(buses, '624ab2d3', s)).toBeCloseTo(0.5, 9);
    expect(chainGainBelowMaster(buses, '41c67740', s) * masterGain(buses, '624ab2d3', s)).toBeCloseTo(chainGain(buses, '41c67740', s), 9);
    // The reverb return: the reverb group bus's sfx fader.
    expect(chainGainBelowMaster(buses, '14ba04a5', s)).toBeCloseTo(0.5, 9);
  });
});

describe('withHaloDefaults', () => {
  // useReplaySound calls this only when hasStoredSettings() is false (the stored, user-set object
  // otherwise wins outright and this function is never reached), so "a stored override wins" is a
  // property of that caller, not of this merge; these two cases are the ones it can see.
  it("is the Halo file's values with nothing stored", () => {
    expect(withHaloDefaults(base, { sfx: 3, dynamicRange: 1 })).toMatchObject({ ...base, sfx: 3, dynamicRange: 1 });
  });
  it('is the bank defaults with no Halo file (null)', () => {
    expect(withHaloDefaults(base, null)).toEqual(base);
  });
});

describe('masterCompressor bypass', () => {
  it('drops the output level when bypassed and restores it when it runs', () => {
    const node = () => ({ gain: { value: 1 }, connect() {}, disconnect() {} });
    const ctx = { createGain: node } as unknown as BaseAudioContext;
    const c = masterCompressor(ctx);
    const level = 10 ** (0.5 / 20);
    expect((c.output as unknown as { gain: { value: number } }).gain.value).toBeCloseTo(level, 9);
    c.setBypass(true);
    expect((c.output as unknown as { gain: { value: number } }).gain.value).toBe(1);
    c.setBypass(false);
    expect((c.output as unknown as { gain: { value: number } }).gain.value).toBeCloseTo(level, 9);
  });
});