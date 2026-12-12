# The relaxed first-person stance and its switch rule (2026-12-10)

Decode only. No viewer code changed, no app opened. Every exe address is in the Library's
indexed exe, read with `go run ./cmd/libtool exe ...` from `P:\software\infinite-library`.

## Answer in one paragraph

`relaxed` is not a combat timer. It is one value of a unit's **weapon style**, an enum with four
values the exe spells `raised` (0), `lowered` (1), `relaxed` (2), `precision` (3). The animation
mode the unit's graphs are asked for is chosen from that style: raised asks for `combat`,
lowered and relaxed both ask for `relaxed`, precision asks for `precision` (or a weapon's own
mode). The style is set by **scripts** (`unit_set_weapon_style`, `PlayersSetWeaponRelaxed`,
`BipedSetWeaponRelaxed`) and by an AI request system; no gameplay rule found here lowers a
player's weapon after N seconds without firing. In a matchmade arena match nothing found sets
it, so a film's players are in `raised` (mode `combat`, which a first-person graph without a
`combat` mode answers from `any`) for the whole life. The viewer's current choice (play `any`)
is therefore right for normal play, and there is no per-frame rule to evaluate.

## 1. What `relaxed` is

- CONFIRMED: the style enum and its names. `exe func 0x1431ad568` is a string-to-enum parser
  looping 0..3 over `raised` (0x143e2b4c0), `lowered` (0x143e2b4b8), `relaxed` (0x143bfac08),
  `precision` (0x143bfabf8), `unknown` otherwise.
- CONFIRMED: the parser serves the HaloScript command `unit_set_weapon_style` (binding table at
  0x14201b0f0: handler `0x1431ac618` next to the name string 0x143ca1ad8). The handler takes
  (unit, style name, ticks), calls `0x1414fb690` when the style is `lowered` and `0x1414fb6f0`
  otherwise, then the setter `0x140c1ad1c(unit, style, ticks x [game globals 0x6c0]+0x78)`, so
  the blend time is script-given in ticks.
- CONFIRMED: style to animation mode. `exe func 0x1414f9bf0` reads the style at `[state+0x48]`:
  0 returns the StringID global 0x144c28330 (`combat`, set at 0x140214ec0), 1 and 2 return
  0x144c29e50 (`relaxed`, set at 0x1402182e0), 3 returns 0x144c29e58 (`precision`, set at
  0x140217e90) unless the held weapon names its own (weapon object `+0x24c`, or weapon tag block
  `+0xcbc` entry `+0x68`). Callers: `0x1414f7f2e`, `0x1414fdeb0` (the unit's animation update,
  INFERRED from their reads of `unit+0x92c`, `+0x938`, `+0x6f8`).
- CONFIRMED: the player-facing switches are script bindings, registered in `0x140a05d58`
  (`PlayersSetWeaponRelaxed` handler 0x142bd3350, `IsPlayersWeaponRelaxed` 0x142bd0b3c) and in
  `0x140dd44c8` (`BipedSetWeaponRelaxed` 0x1431ac6a8, `IsBipedWeaponRelaxed` 0x1431ac3f8).
  `PlayersSetWeaponRelaxed(bool)` walks every player, calls `0x140de2184(biped, bool)` on each,
  and stores the bool in a game-global byte (`[[tls]+0x2e0]+0x2`), which `IsPlayersWeaponRelaxed`
  returns. `IsBipedWeaponRelaxed` is a stub that always returns false.
- CONFIRMED: `0x140de2184` keeps the per-biped flag in bit 32 of the qword at `biped+0x8b8`
  (byte `+0x8bc` bit 0). On clearing it, when the unit's current style (`[unit + word +0x576 +
  0x5bc]`) is 2 (relaxed), it sets style 3 (precision, blend from the weapon tag's block `+0xca4`
  entry `+0x30`) when the weapon object's `+0x3c8` bit 0 is set, else style 0 with blend 0.
- INFERRED: `0x1407184ac` (calls the setter after `test [r14+0x8b8], rax`) is the per-tick
  application of that flag, setting the style while the flag is up. Confirm by reading the value
  of `edi` there (`exe func 0x1407184ac`).
- CONFIRMED: an AI-side request counter. `0x142c55c34` (called from `0x142c16d40`) keeps four
  word counters (raised `+0`, lowered `+2`, relaxed `+4`, precision `+6`) and sets the
  highest-priority non-zero one: precision > raised > relaxed > lowered, blend `[+0xc]`.
- CONFIRMED: `musketeer_time_until_relaxed` (0x143bbabb8, registered at 0x1401bd1f0) is the
  only "time until relaxed" string in the exe; `musketeer` is the AI ally system, not players.
- INFERRED: no gameplay rule relaxes a player automatically. Of the 14 call sites of the setter
  `0x140c1ad1c` (`exe callers 0x140c1ad1c`), the explicit style constants are 0, 1, 3 or a
  register; 2 appears only in the request counter above and through the script parser. The
  register-valued sites (`0x1408a6974` r12d, `0x14318e364` r14d, `0x1407184ac` edi) were not
  traced to their source; confirm each with `exe func`.
- Not a weapon-tag flag and not a game-mode setting in any tag field found: the only tag reads
  on these paths are blend times (weap block `+0xca4` entry `+0x30` / `+0x34`) and the precision
  mode override (`+0xcbc`).

## 2. Triggers and timers

- No idle timer, no "seconds since last shot or damage" constant exists for players on these
  paths (INFERRED from the setter's call sites above, and the absence of any other
  `*relaxed*` exe string: `exe strings relaxed` gives exactly six).
- What snaps back: clearing the biped flag returns the style to raised (or precision for a
  weapon object with `+0x3c8` bit 0) at once, with the weapon tag's blend (CONFIRMED, above).
  Fire, zoom, melee or damage snapping back is not on any path read here (UNKNOWN; would need
  the precision setters `0x14318e59c`, `0x1431ef944`, `0x140c1ac84` traced).
- Blend: script call = its tick argument x a game-globals scale (`[0x6c0]+0x78`, value not
  read); flag clear = weap `+0xca4` entry `+0x30`; AI request = request record `+0xc`.

## 3. Third-person graph

- CONFIRMED: the Spartan's third-person graphs have no `relaxed` (or `lowered`, `precision`)
  mode. `libtool clips 000033ce` and `clips 6514a7e3`: modes are `combat` (659 clips),
  `crouch` (379), `sprint`, `any`, seats, plus `menu`/`mp`/`lobby` in `6514a7e3`. The only
  `*_relaxed` names there are `menu:stance:*:*_relaxed` armory-menu poses.
- So the same style would drive the third-person body only through its `combat` fallback; a
  relaxed state would change the first-person arms alone (INFERRED).
- CONFIRMED: the BR75 first-person graph `6d609d45` has no `combat` mode either; its default set
  is `any` (`clips 6d609d45`), so `raised` resolves to `any` there (INFERRED fallback rule).

## 4. Does the film record it

- CONFIRMED: the film decoder publishes per-life movement states only: `crouch` (i29), `slide`
  (i62), `clamber` (i54), `sprint` (i57) and a derived `jumpDerived`
  (`third_party/film-decoder/replay/document_stances.go`). Nothing in `third_party/film-decoder`
  reads a weapon style or relaxed flag (grep `relax|weapon.?style|lowered`: no decoder hit).
- INFERRED: the biped flag may be replicated; `0x140de2184` calls `0x1404bc3c8(object, 0x34)`
  after a change when `0x1404f1ca4` is true, which looks like a network dirty mark. If so it
  would sit in the biped's state component in the film, unread. Confirm by finding the
  component that serializes `biped+0x8b8` in the film's archetype tables.
- In practice the question is moot for matchmade films if no MP script calls these bindings.
  UNKNOWN: whether a matchmade mode's Lua (pregame, round intro, postgame) calls
  `PlayersSetWeaponRelaxed` or `unit_set_weapon_style`. Confirm by searching the indexed `hsc*`
  script sets for those names (the CTF and Oddball mode scripts are not indexed).

## Still unknown

- Which, if any, matchmade scripts call the three bindings (decides whether a film ever needs it).
- The register-valued setter sites listed in section 1.
- Whether the flag is in the film (section 4).
- The game-globals tick scale value.

## To build it (only if a matchmade script turns out to set it)

1. Export the `relaxed` set beside `any` in the first-person rig build
   (`third_party/map-images/himap/premiere_personne_rig.go`, `ActionsPremierePersonne`,
   `clipsDuMode`): `relaxed` idle, idle variant 2, jump, fall, land_soft, land_hard, posing,
   put_away, ready, ready_initial (Oddball also crouch). A rig schema bump rebuilds the FP
   library, so do it only with a proven consumer.
2. The state: a per-player interval list `{slot, t0, t1}` of relaxed spans, either read from the
   film (if section 4 finds the bit) or written from the script's known moments (for example
   "relaxed until round start" if that is what the mode script does). Nothing is computed from
   shots, damage or velocity: the game does not use them for this.
3. Play: `web/src/features/match-replay/scene3d/clipSelect3d.ts` picks the mode (`relaxed` over
   `any` inside a span, falling back to `any` for a clip the relaxed set lacks), and
   `firstPersonActions3d.ts` plays the relaxed `ready` / `put_away` at the span's edges where
   the game blends (blend from weap `+0xca4` entry `+0x30` on the way out).
