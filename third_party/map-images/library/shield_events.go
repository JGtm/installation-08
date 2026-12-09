// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, The Library's ShieldEvents and the shield
// generators of each event's effect (infinite-library c8fdc47 shield_overlay.go, ShieldEvents and
// shieldPlay; 2026-11-22), cut: an event's generators are returned as the `efge` tags whose
// generators are shield generators, for the view's own generator reader (internal/weapons
// shield_hit.go); the `cmoe` part is not read.
package library

import "fmt"

// ShieldEvent is one look a biped's shield or body plays, the effect that draws it and where.
type ShieldEvent struct {
	Name   string
	Effect uint32
	Marker uint32
}

// Event names (ShieldEvents).
const (
	ShieldEventBreak    = "break"
	ShieldEventDepleted = "depleted"
	ShieldEventRecharge = "recharge"
	ShieldEventDespawn  = "despawn"
	// ShieldEventOvershield is the full-body property effect whose property the model's
	// overshield modifiers set.
	ShieldEventOvershield = "overshield"
	// ShieldEventProperty prefixes any other full-body property effect's event, followed by the
	// property's StringID in hex.
	ShieldEventProperty = "property."
)

// ShieldEvents lists the looks of biped b drawn with the damage sections `sections` of its model,
// each with its effect (The Library's docs/SOLVED.md "Shield overlay", the trigger table): the
// break, the instant response of the "shield" section that fires at a damage threshold of 0 (its
// generic transition effect, else its specific one); the recharge, that section's recharging
// effect; the depleted loop, the biped's attachment gated by shield_depleted; the rez out; and the
// full-body property effects, the overshield's the one whose property is among `overshield` (the
// model's overshield modifiers, Game.OvershieldProperties). An event the biped or its model does
// not carry is left out.
func ShieldEvents(b *BipedShieldEffects, sections []ModelDamageSection, overshield map[uint32]bool) []ShieldEvent {
	var out []ShieldEvent
	add := func(name string, effect, marker uint32) {
		if effect != 0 {
			out = append(out, ShieldEvent{Name: name, Effect: effect, Marker: marker})
		}
	}
	if s := ShieldDamageSection(sections); s != nil {
		for _, r := range s.Responses {
			if r.DamageThreshold != 0 {
				continue
			}
			if r.GenericEffect != 0 {
				add(ShieldEventBreak, r.GenericEffect, r.GenericMarker)
			} else {
				add(ShieldEventBreak, r.SpecificEffect, r.SpecificMarker)
			}
			break
		}
		add(ShieldEventRecharge, s.RechargingEffect, 0)
	}
	if b == nil {
		return out
	}
	add(ShieldEventDepleted, b.Depleted.Effect, b.Depleted.Marker)
	add(ShieldEventDespawn, b.RezOut, 0)
	named := false
	for _, p := range b.Properties {
		if overshield[p.Property] && !named {
			named = true
			add(ShieldEventOvershield, p.Effect, 0)
			continue
		}
		add(fmt.Sprintf("%s%08x", ShieldEventProperty, p.Property), p.Effect, 0)
	}
	return out
}

// ShieldEvents reads the looks of biped `biped` drawn with render model `model` (its `hlmt`, 0 for
// none; ShieldEvents), the model's damage sections, and why a part of the model was not read.
func (gm *Game) ShieldEvents(biped, model uint32) ([]ShieldEvent, []ModelDamageSection, []string, error) {
	b, err := gm.BipedShieldEffects(biped)
	if err != nil {
		return nil, nil, nil, err
	}
	var sections []ModelDamageSection
	var overshield map[uint32]bool
	var skipped []string
	if model != 0 {
		if sections, err = gm.DamageSections(model); err != nil {
			skipped = append(skipped, fmt.Sprintf("shield sections: %v", err))
		}
		if overshield, err = gm.OvershieldProperties(model); err != nil {
			skipped = append(skipped, fmt.Sprintf("overshield modifiers: %v", err))
		}
	}
	return ShieldEvents(b, sections, overshield), sections, skipped, nil
}

// ShieldEventGenerators is what an event's effect draws on the biped's own meshes: the generator
// systems (`efge`) among its parts that hold a shield generator, and the delay and duration
// bounds (seconds) of the effect event that holds the first of them. None when no part is one.
type ShieldEventGenerators struct {
	Generators      []uint32
	Delay, Duration [2]float32
}

// ShieldEventGenerators reads the shield generator parts of effect `effect` (The Library's
// shieldPlay); `skipped` names each part left out and why.
func (gm *Game) ShieldEventGenerators(effect uint32) (ShieldEventGenerators, []string, error) {
	var out ShieldEventGenerators
	var skipped []string
	e, err := gm.ParticleEffect(effect)
	if e == nil {
		return out, nil, err
	}
	for _, part := range e.Parts {
		if part.Group != groupGenerator {
			continue
		}
		ok, why := gm.holdsShieldGenerator(part.ID)
		if !ok {
			skipped = append(skipped, why...)
			continue
		}
		if len(out.Generators) == 0 {
			out.Delay, out.Duration = part.Delay, part.Duration
		}
		out.Generators = append(out.Generators, part.ID)
	}
	return out, skipped, nil
}

// holdsShieldGenerator reports whether generator system `id` holds a generator whose shader is a
// shield generator, and why each other generator of it is not one.
func (gm *Game) holdsShieldGenerator(id uint32) (bool, []string) {
	bs, err := gm.BeamSystem(id)
	if err != nil {
		return false, []string{err.Error()}
	}
	var why []string
	found := false
	for k, g := range bs.Generators {
		shader, err := gm.idx.Extract(g.Shader)
		if err != nil {
			why = append(why, fmt.Sprintf("generator %08x/%d: shader %08x: %v", id, k, g.Shader, err))
			continue
		}
		ok, err := IsShieldShader(shader)
		switch {
		case err != nil:
			why = append(why, fmt.Sprintf("generator %08x/%d: shader %08x: %v", id, k, g.Shader, err))
		case !ok:
			why = append(why, fmt.Sprintf("generator %08x/%d: shader %08x is not a shield generator", id, k, g.Shader))
		default:
			found = true
		}
	}
	return found, why
}
