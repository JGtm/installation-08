// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package footstepsounds

// flybys.go finds the sound a weapon's projectile makes passing close to the listener (its
// "flyby") and extracts it with the same take, volume and falloff reading as the shots.
//
// What the game stores (infinite-library decode notes, 2026-11-26; checked here on every weapon by
// the reference groups): the projectile tag (`proj`, the weapon's barrel projectile,
// weaponicons.ReadBarrelShot) references a flyby tag (`prjf`) at root +0x968 (measured on the live
// tags, not the community layout's +0x944 + 0x28); the flyby tag's root +0x10 is its "flyby enter
// sound" and its root +0x2c its "flyby exit sound", each a sound tag (`snd!`) or a looping sound
// (`lsnd`). 113 of the game's 290 projectile tags set one. A reference of another group is refused
// (the weapon gets no flyby, counted in Result.Silent), not read. The flyby tag itself holds no
// trigger distance; the round's speed is the projectile's own initial velocity, written into
// Manifest.FlybySpeeds for the viewer to time the pass by.

import (
	"fmt"
	"sort"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
	"github.com/llampwall/infinite-theater-3d/internal/refdata"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// The measured offsets (see the header).
const (
	projOffFlyby     = 0x968
	flybyOffEnterSnd = 0x10
	flybyOffExitSnd  = 0x2c
)

// Reasons a weapon gets no flyby, counted in Result.Silent as "flyby_<reason>".
const (
	FlybyNone   = "flyby_none"   // its projectile references no flyby, or the flyby no sound
	FlybyLayout = "flyby_layout" // a reference of an unexpected group: the layout moved
)

// flybys extracts the flyby of every weapon key whose barrel projectile has one, into the manifest.
func (b *builder) flybys() error {
	byKey := map[string][]uint32{}
	for id, key := range refdata.WeaponKeys() {
		byKey[key] = append(byKey[key], id)
	}
	keys := make([]string, 0, len(byKey))
	for key := range byKey {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		ids := byKey[key]
		sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
		enter, exit, speed, reason := uint32(0), uint32(0), float32(0), FlybyNone
		for _, id := range ids {
			s, x, v, r := b.flybySound(id)
			if s != 0 {
				enter, exit, speed = s, x, v
				break
			}
			if r == FlybyLayout {
				reason = r
			}
		}
		if enter == 0 {
			b.res.Silent[reason] = append(b.res.Silent[reason], key)
			continue
		}
		f, err := b.soundTakes(enter)
		if err != nil && b.loops[enter] {
			b.res.Silent[ShotLoopUnreadable] = append(b.res.Silent[ShotLoopUnreadable], fmt.Sprintf("flyby %s:%v", key, err))
			continue
		}
		if err != nil {
			return err
		}
		if len(f.Takes) == 0 {
			continue
		}
		if b.res.Manifest.Flybys == nil {
			b.res.Manifest.Flybys = map[string]Footstep{}
		}
		b.res.Manifest.Flybys[key] = f
		if speed > 0 {
			if b.res.Manifest.FlybySpeeds == nil {
				b.res.Manifest.FlybySpeeds = map[string]float32{}
			}
			b.res.Manifest.FlybySpeeds[key] = speed
		}
		if exit == 0 {
			continue
		}
		ex, err := b.soundTakes(exit)
		if err != nil && b.loops[exit] {
			b.res.Silent[ShotLoopUnreadable] = append(b.res.Silent[ShotLoopUnreadable], fmt.Sprintf("flyby exit %s:%v", key, err))
			continue
		}
		if err != nil {
			return err
		}
		if len(ex.Takes) == 0 {
			continue
		}
		if b.res.Manifest.FlybyExits == nil {
			b.res.Manifest.FlybyExits = map[string]Footstep{}
		}
		b.res.Manifest.FlybyExits[key] = ex
	}
	return nil
}

// flybySound returns the flyby enter sound (a looping sound marked in b.loops), the flyby exit
// sound (marked too, 0 when the flyby holds none), the projectile's initial speed (world units a
// second, 0 when it is not readable) of weapon tag `weapon`'s barrel projectile, or 0 and the
// reason there is no enter sound.
func (b *builder) flybySound(weapon uint32) (enter, exit uint32, speed float32, reason string) {
	raw, err := b.tags.Extract(weapon)
	if err != nil {
		return 0, 0, 0, FlybyNone
	}
	shot, err := weaponicons.ReadBarrelShot(raw)
	if err != nil || shot.Projectile == 0 {
		return 0, 0, 0, FlybyNone
	}
	proj, err := b.tag(shot.Projectile)
	if err != nil {
		return 0, 0, 0, FlybyNone
	}
	if p, err := b.tags.Extract(shot.Projectile); err == nil {
		if v, err := weapons.ProjectileSpeed(p); err == nil {
			speed = v
		}
	}
	flyby, group, ok := rootRef(proj, projOffFlyby)
	if !ok {
		return 0, 0, 0, FlybyNone
	}
	if group != "prjf" {
		return 0, 0, 0, FlybyLayout
	}
	ft, err := b.tag(flyby)
	if err != nil {
		return 0, 0, 0, FlybyNone
	}
	snd, group, ok := rootRef(ft, flybyOffEnterSnd)
	switch {
	case !ok:
		return 0, 0, speed, FlybyNone
	case group == "lsnd":
		b.loops[snd] = true
	case group != "snd!":
		return 0, 0, speed, FlybyLayout
	}
	enter = snd
	if x, group, ok := rootRef(ft, flybyOffExitSnd); ok {
		switch group {
		case "lsnd":
			b.loops[x] = true
			exit = x
		case "snd!":
			exit = x
		}
	}
	return enter, exit, speed, ""
}

// rootRef returns the tag a reference at `off` of a tag's root names, and its group; false when
// the field holds none.
func rootRef(t *announcer.Tag, off int) (uint32, string, bool) {
	root := -1
	for _, s := range t.Structs {
		if s.FieldBlock == -1 && s.Target >= 0 {
			root = s.Target
			break
		}
	}
	if root < 0 {
		return 0, "", false
	}
	for _, r := range t.Refs {
		if r.FieldBlock != root || r.FieldOffset != off || r.Dep < 0 || r.Dep >= len(t.Deps) {
			continue
		}
		d := t.Deps[r.Dep]
		if d.GlobalID == 0 {
			return 0, "", false
		}
		return d.GlobalID, d.Group, true
	}
	return 0, "", false
}
