# Event drops: every branch that can lose an event the film records

Audit of 2026-12-01 (branch `onyx/nit-events`, from `onyx/pkg` 6ecc0f31). Shots (`replay/shots.go`,
the shot part of `coverage_decoder.go`, the fire-record grammar, continuous fire) belong to the
nit-shots builder and are left out, except where a shot counter is listed for completeness.

The rule this audit applies (Jordan, 2026-12-01): every event is in the film at its time, so any
event we do not show is our fault. No decoder, document or viewer rule may drop an event; missing
context (position, aim, target, actor, name) is filled from the best source and flagged.

Path of an event: film record, grammar (`third_party/film-decoder/internal/grammar`), replay
document (`third_party/film-decoder/replay`), served context (`cmd/infinite-theater-3d/serve_context*.go`,
kills, deaths, medals from the film's highlight chunk `events.json` and the document's
`killCauses`), ledger (`serve_ledger*.go`), viewer (`web/src`).

Line numbers are at 6ecc0f31 (before the fixes) unless a line says otherwise.

Status: **FIXED** (commit on this branch), **SCOPED** (needs a new decode or a visual change; not
built), **OK** (not a loss: a counter of a published kind, or a draw-time window).

## How it was measured

GETs only on Jordan's running app (`/api/matches`, `/replay`, `/ledger`), plus the stored
`events.json` (the film's highlight chunk, decoded at import) and `stats-full.json` (the API's
per-player totals) of each match. The decoder's own coverage counters were the leads: every bucket
that is not attached or published was traced to its branch. A scratch probe (not committed) ran the
fixed context and ledger code on the stored films.

Films: three solo films named in the brief (2b58d3c0, 41be1009, deb8c6b1), and the largest stored
multiplayer matches: e851e2ad (Refuge Heavies BTB Slayer, 28 players and 6 backfill bots),
a6f5464f (Refuge One Flag CTF, 27 players, 19 min), 7d798138 (Live Fire Oddball), 0d4244de
(Recharge Strongholds), f5454b2a (Streets KOTH), 9220185c (Recharge Slayer).

### Kills, deaths, medals: API, film, ledger

| film | API k / d / medals | film chunk k / d / medals / mode | ledger before (k / d / medals) | ledger after |
|---|---|---|---|---|
| 9220185c | 99 / 99 / 58 | 99 / 99 / 58 / 0 | 99 / 99 / 58 | 99 / 99 / 58 |
| e851e2ad | 161 / 163 / 77 | 160 / 160 / 77 / 13 | 160 (5 without victim) / 162 (2 phantom, 3 bot deaths missing) / 77 | 160 / 163 / 77, 13 mode, 2 life ends |
| 7d798138 | 168 / 169 / 89 | 168 / 169 / 89 / 71 | 168 (3 without victim) / 174 (5 phantom) / 89 | 168 / 169 / 89, 71 mode, 5 life ends |
| 0d4244de | 169 / 169 / 75 | 169 / 169 / 75 / 96 | 169 (1 without victim) / 169 / 75 | 169 / 169 / 75, 96 mode |
| a6f5464f | 424 / 426 / 220 | 424 / 426 / 220 / 54 | 424 / 501 (75 phantom) / 220 | 424 / 426 / 220, 54 mode, 75 life ends |
| f5454b2a | 158 / 158 / 76 | 158 / 158 / 76 / 128 | 158 / 158 / 76 | 158 / 158 / 76, 128 mode |
| 2b58d3c0, deb8c6b1 | 0 / 0 / 0 | no chunk | 0 / 1 (pre-game phantom) / 0 | 0 / 0 / 0, 1 life end |
| 41be1009 | 0 / 0 / 0 | no chunk | 0 / 1 / 0 | 0 / 1 / 0 (no T0: still a phantom, L5) |

The remaining gap, e851e2ad 160 kills against the API's 161: the one kill a bot made (`bid(46.0)`,
1 kill). Bots have no xuid, and the highlight parser keeps only xuids (G1, SCOPED).

### Decoder loss counters per film (non-zero only)

`.` is zero. Counters that are published kinds (`placements.dropped` = items a dead player dropped,
`weaponChanges.dropped` = weapon drops, `pickups.unknownFamilies` = published without a family,
`vehicles.turretRidesDropped` = rides kept on the turret) are not losses and are left out.

| counter | 9220185c | e851e2ad | 7d798138 | 0d4244de | a6f5464f | f5454b2a | 2b58d3c0 | 41be1009 | deb8c6b1 |
|---|---|---|---|---|---|---|---|---|---|
| playerActions.damagesNoTrack (D1) | 24 | 2987 | 31 | 24 | 2098 | 118 | . | . | . |
| playerActions.actionsNoTrack (D6) | . | . | 5 | . | . | . | . | . | . |
| playerActions.drawnNoTrack | . | . | 2 | . | . | . | . | . | . |
| grenades.noSlot (D3) | . | 6 | . | . | 13 | 1 | . | . | . |
| grapple.unpairedFires (D4) | 3 | 25 | . | 1 | 13 | . | . | . | . |
| grapple.itemUnresolved | . | 1 | . | . | . | . | . | . | . |
| abilityImpulses.noIdentity (D5) | 1 | . | . | 2 | . | . | . | . | . |
| abilityImpulses.otherFamily (D5) | . | . | . | . | . | . | 1 | . | . |
| knockbacks.noIdentity (D7) | . | 1 | . | . | . | . | . | . | . |
| flagCarries.noBridge (D8) | . | . | . | . | 7 | . | . | . | . |
| pickups.beforeOrigin (D9) | 1 | . | . | . | . | 7 | 1 | . | . |
| equipmentChanges.missedEstimate (D10) | . | 3 | . | . | 1 | . | . | . | . |
| vehicles.noPosition (D11) | . | 1 | 4 | . | . | . | . | 2 | 2 |
| vehicles.ambiguous (rides) | . | 16 | . | . | 29 | . | . | . | . |
| carriedEquipment.noIdentity | 11 | 74 | 30 | 22 | 149 | 25 | 3 | 4 | 6 |
| grenadeItems.unlinked | 4 | 865 | 196 | 5 | 778 | 162 | . | . | 64 |
| shots.noSlot (nit-shots) | 6 | 61 | 14 | 11 | 110 | . | . | . | . |
| continuousFire.ambiguous (nit-shots) | . | 6 | . | . | 38 | . | . | . | . |
| projectiles.shotAmbiguous (nit-shots) | 1 | 2 | . | . | 3 | . | . | . | . |

Not events, listed so the table is complete: `birthLoadouts.*`, `inventory.unpublished`,
`ammoReads.unpublished`, `grenadeReads.unpublished` (carried-state reads), `padDating.ambiguous` /
`uncovered` (a pad pickup keeps its interval instead of an instant), `groundWeapons.rejected` /
`unknown` (ground weapon objects, not pickups).

## Branches, ranked by risk in a normal match

### Kills, deaths, medals (served context and ledger)

**C3. A kill the killsource missed had no victim. FIXED.**
`serve_context_film.go:91-105` @6ecc0f31 joins each highlight kill (killer and instant only) to the
document's `killCauses` on the exact (killer, instant); no cause, no victim. Cases: e851e2ad 5,
7d798138 3, 0d4244de 1. Now `fillKillVictims` names the victim from the film's own death highlight at
the same instant (`victim_source: death_event`, `death_event_by_order` when several kills of one
instant pair in order); a joined cause without a victim is a bot (`victim_bot`); a kill with neither
is `victim_unread`. Guard: `TestContextFilmEventsKeepEveryKillAndMedal`.

**D2. Kill causes kept only for killers with a published life. FIXED.**
`replay/document_actions_joueur.go:175` @6ecc0f31 `keepKillCausesOfPublishedTracks`. The causes are
where the context reads victims, and the kills themselves for a film without its highlight chunk
(`serve_context.go` `contextDocumentEvents`). Every cause is now kept. Guard:
`TestKillCausesAreAllKept`.

**L1. A bot's death was never a ledger death. FIXED.**
`serve_ledger.go:651,668` @6ecc0f31: the life-end join required a xuid. Bot lives have none (e851e2ad:
8 lives without xuid, 3 bot deaths in the API). A bot life end now takes the victimless kill nearest
it in its window; the kill gets that life as target (`victimFrom: lifeEnd`), the death says
`victimBot`. Guard: `TestLedgerKeepsEveryDeath`.

**L2. A death event no life end claimed vanished. FIXED.**
`serve_ledger.go:631-676` @6ecc0f31 emitted deaths only from life ends; a death highlight outside
every window (a life the document does not hold, a feed lag over a second) was lost. Zero on the
measured films, but nothing guarded it. Now each unclaimed death event is a death at its own instant
(`lifeUnmatched`). Guard: `TestLedgerKeepsEveryDeath`.

**C2 / L3 / W1. A medal whose film code the name table lacks was dropped three times. FIXED.**
`serve_context_film.go:69-73` @6ecc0f31 left `medal_name` empty for a code missing from
`internal/build/medal_names.go`; `serve_ledger.go:548` and `web/.../killFeedLogic.ts:110` then
dropped any medal without a name (and without an actor). Zero on the measured films (every code was
known), but the table is LevelUp's measured subset and any new code is lost. Now the context names it
`Medal <typeHint>/<medalType>` with `medal_unknown` and `medal_code`; the ledger keeps a nameless
medal as `unknown`; the feed shows `Unknown medal`. Guards: `TestContextFilmEventsKeepEveryKillAndMedal`,
`TestLedgerFacts`, `killFeedMedals.test.ts`.

**C4 / L4. The film's mode events were never listed. FIXED (listed, meaning SCOPED).**
The highlight chunk holds `mode` events (type hint 10, code 2 on every measured film: 13 on a BTB
Slayer, 71 Oddball, 96 Strongholds, 128 KOTH, 54 One Flag). The context passed them through, the
ledger's `contextEvents` switch (`serve_ledger.go:539`) ignored them. They are now `modeEvent`
(type `code2`) in the ledger and the event finder. Their meaning is not decoded: on f5454b2a (KOTH)
each player's count is about a fifth of his API zone scoring ticks (22 for 102, 28 for 153), which
suggests a scoring milestone; confirming it is a decode task (SCOPED, G2).

**C1. Highlight events before T0 were dropped. FIXED.**
`serve_context_film.go:53` and `serve_context.go:404` @6ecc0f31 skipped any event dated before the
match's T0 (ported from LevelUp, no reason recorded in `b0938b79`). T0 comes from a detector
(`t0FilmMs`) or the API join times, and the document starts before it; a late T0 hid the first
kills. Zero on the measured films. Events keep their negative match time with `before_t0`. Guard:
`TestContextFilmEvents`.

**L5. Phantom deaths: a life end with no death evidence counted as a death. FIXED (over-report).**
`serve_ledger.go:668` @6ecc0f31: a life followed by a later life of the same player was a death
(`unread`). Round resets and the pre-game spawn are such life ends: 75 phantom deaths on a6f5464f,
5 on 7d798138, 2 on e851e2ad, 1 on each solo film. Not a drop, but a broadcast would show deaths that
never happened. When the film's death highlights were read (they matched the API on every measured
film), or the life ends before T0, such a life end is now `lifeEnd` (listed, flagged `preGame` when
before T0), unless a document neutral death claims it. Without a highlight chunk and without T0
(41be1009) it stays an `unread` death. Guard: `TestLedgerFacts`.

**L6. No `originMs`: every kill, death and medal unplaced. SCOPED.** `serve_ledger.go:258`: only a
note. Placing them needs an origin; a document without one is a decode failure upstream.

**W2. Kill feed: a kill whose killer is off the scoreboard is skipped. OK (left).**
`web/.../_momentum.ts:125` `collectKillEvents` (shared with the momentum chart, deliberately). The
scoreboard is the API player list, which holds every xuid the highlight chunk can name.

### Damage

**D1. Damage on an entity without a published life was dropped. FIXED.**
`replay/document_actions_joueur.go:151` @6ecc0f31 `buildDamages`: `!m.HasActor || !published[slot]`
counted `damagesNoTrack` and dropped the message. 2987 on e851e2ad and 2098 on a6f5464f (inferred: vehicles and objects; the
ledger types each one ehicle when a document vehicle holds the slot), 24 to 118 elsewhere. They are now `entityDamages` (`t`, `ent`, `by`,
`src`), counted `damagesToEntities` (always equal to `damagesNoTrack`), and ledger damage events typed
`vehicle` (with `facts.vehicle` and the vehicle's position when a vehicle holds the slot),
`entity` or `unnamed`. Schema 138. The viewer does not draw them (SCOPED, V1). Guards:
`TestEveryDamageMessageIsPublished`, `TestLedgerListsEntityDamage`.

`damagesWithoutAuthor` (2238 on a6f5464f) is published with no `by`: flagged, not lost.

### Grenades, projectiles, detonations

**D3. A throw neither the projectile birth nor the thrower's biped places was dropped. FIXED.**
`replay/grenades.go:125-128` @6ecc0f31 `locateThrow`: no author position within 120 ms and either no
birth in the 200 ms window or several with no author to choose. 6 on e851e2ad, 13 on a6f5464f, 1 on
f5454b2a. Now the thrower's nearest replicated sample (`s: biped_nearest`) or the birth nearest in
time (`s: projectile_nearest`) places it. A throw with neither (no bridge to the thrower and no
birth) still drops, counted noSlot (SCOPED, G3). Guard: `TestSansAuteurDeuxCandidatesSAbstient`
(rewritten).

**D3b. A throw of an unknown grenade tag is dropped. SCOPED.** `grenades.go:117-124`: a tag outside
the rank table is counted noSlot rather than drawn as a frag. Publishing it needs a rank the viewer
can show (`rank: -1` breaks every `GrenadeLabels[rank]` consumer).

**G-grenades. Dispenser grenades (`grenadeItems.unlinked`, 865 on e851e2ad).** Published; `unlinked`
counts grenades whose holder is not a dispenser pad. OK.

Ledger detonations: a shot projectile detonates only when its weapon declares `impact`
(`serve_ledger.go:461`); the film's own detonation message is read only for throws and dispenser
grenades. A rocket whose weapon label is missing has no detonation event. SCOPED (G4, read the
projectile detonation message for every projectile).

### Grapple, equipment, abilities

**D4. A grapple shot that never hooked is counted, never published. SCOPED.**
`replay/grapple_lines.go:177,187,196` (`unpairedFires`): 25 on e851e2ad, 13 on a6f5464f. A missed
grapple is a real shot. Publishing it needs a grapple line without an anchor, and the viewer's cable
draws only anchored lines (`equipment3d.ts:259` also drops a line whose release equals its start).
Visual work, needs the live loop.

**D5. Thruster uses without identity or of an unmeasured family. SCOPED.**
`replay/document_ability_impulses.go:224-227,261-267` (`noIdentity`, `otherFamily`, `noResolver`):
1 to 2 per film. The family comes from the carried ability rank; without it the impulse cannot be
named. The viewer draws only `thruster` (`layers/thrusterDashFx.ts:43,130`) and skips an impulse
whose life has no track (`:132`).

**D6. Player actions (melee, throw start, reload) on an unpublished life.** `document_gestes.go:55`
(`actionsNoTrack`, 5 on 7d798138). Same shape as D1; not fixed here (the life is not in the
document, so the action has no one to belong to). SCOPED.

**D7. Repulsor push on an unpublished life.** `replay/document_knockbacks.go:80-82` (`noIdentity`, 1
on e851e2ad). SCOPED with D6. The viewer also skips a push without a horizontal impulse
(`scene3d/equipment3d.ts:144,261`): published, listed in the ledger, not drawn in 3D (V2).

**D10. Equipment pickups the rotation counter says were missed.** `equipmentChanges.missedEstimate`
(3 on e851e2ad): emissions the channel never carried. Needs another source. SCOPED.

### Objectives

**D8. Flag carry openings without a carrier xuid.** `replay/flag_carries.go:264-267` (`noBridge`, 7
on a6f5464f): the carry is skipped when the carrier is not named. Same branch shape in
`skull_carries.go:199`, `vip_crown.go:166`, `bomb_carries.go:84`, and their `outOfWindow` twins.
Fill: publish the carry with an unnamed carrier and the flag's own position. SCOPED (objective
layers draw by carrier; visual).

Objective actions (`objectives.go:119,126`, `noSlot`, `outOfWindow`): zero on every measured film.

### Pickups, weapon changes

**D9. Pickups and weapon changes before the document's origin.** `document_pickups.go:212`,
`document_weapon_changes.go:110` (7 on f5454b2a): events before frame 0, which no seek can reach.
They could be clamped to frame 0 and flagged. SCOPED (low value).

`document_pickups.go:218` and `document_weapon_changes.go:117` (`unarmedGrants`) and `:106`
(`restated`): the game's own grant of the unarmed weapon and the re-announce of a held weapon at
spawn. Not pickups. OK.

`pickups.multiEvent` (52 to 391 per film): event lists that carry another event after the pickup;
the scan decodes only the head. Pickups in second position are invisible to the counter itself.
SCOPED (G5, needs the event list grammar beyond its head).

### Vehicles

**D11. Vehicle lives without a position.** `replay/vehicle_tracks.go:137` (`noPosition`, 1 to 4).
The vehicle is not published, so its spawn, rides and destruction are lost. SCOPED.

`vehicles.ambiguous` (rides read by proximity with two candidates) and the turret fallback
`repli_tourelle_montee_loin_du_porteur` (a gunner ride whose boarding is not near the carrier is
discarded, `document_vehicles.go:470`). SCOPED.

### Pings

**L7. A ping without its game event or pinger is not a ledger event.** `serve_ledger_places.go:316`:
`!p.Event || p.Pinger == nil`. Zero on the measured films (every ping came from its event). SCOPED.

### Highlight chunk grammar

**G1. Bots have no highlight events.** `internal/grammar/highlight_events.go:169`: XUIDs outside
[2e15, 3e15] are skipped, and a bot has no xuid. A bot's kills (e851e2ad: 1) are lost unless the
kill feed (`killsource`) names the bot killer. SCOPED (needs the bot record layout in the chunk).

**G2. Mode event meaning.** See C4.

**Unrecognized records.** `highlight_events.go:173-177`: a record whose type hint is not kill,
death, mode or a medal weight is skipped silently, with no counter. Zero is not provable without
one. SCOPED (add a counter to the parser).

### Viewer (draw-time)

Draw-time windows (`replayDraw.ts`, `explosionFx.ts`, `knockbackFx.ts` age guards) only end an
effect's life; the event still draws at its time. OK. The branches that hide an event entirely:

- V1. `entityDamages` are not drawn (new; damage on vehicles has no visual).
- V2. `scene3d/equipment3d.ts:144,261`: a push without `vx`/`vy` has no arrow.
- V3. `scene3d/equipment3d.ts:259`: a grapple line whose release equals its start is not drawn.
- V4. `layers/thrusterDashFx.ts:130,132`: only `thruster` impulses, and only with a track.
- V5. `layers/equipmentPlacementsLayer.ts:350,529`: a placement of an unclassified kind is not drawn.
- V6. `lib/replay/replayNormalize.ts:368,375`: a detonation or attach missing one field is dropped
  at normalization.
- V7. `screens/eventFinder.ts:144`: the finder offers only its listed kinds; the per-shot kinds
  (shot, damage, projectile, weaponChange, melee, throwStart) are left out by design. `modeEvent`
  and `lifeEnd` were added.

All are visual changes and follow the live loop (CLAUDE.md); none was changed here.
