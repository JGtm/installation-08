// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. One vehicle's model chain, composed of The
// Library's own steps (objects.go readObject for one object: the root's `hlmt` at +0x78, the
// render model it names, the variant the object is drawn in; vehicle_mounts.go: every variant's
// mounts), for I08's vehicle library, which decodes the render model it names with himap.
package library

import "fmt"

// VehicleChain is what a vehicle's tags say of the model it is drawn with.
type VehicleChain struct {
	ID uint32
	// Model is the `hlmt` the vehicle's root names (+0x78); RenderModel the `mode` that model
	// names (0 when the model names none the modules hold).
	Model, RenderModel uint32
	// NamedVariant is the variant the vehicle's root names (+0x70, 0 for none); Variant the one it
	// is drawn in (drawnVariant: the named one when its model carries it, else 0).
	NamedVariant, Variant uint32
	// Variants are the model's named variants, each with the child objects it mounts.
	Variants []ModelVariant
}

// MountsOf returns the mounts of the variant named `name`; name 0, or a name the model does not
// carry, reads the first variant (as readVariantObjects does).
func (c *VehicleChain) MountsOf(name uint32) []ModelMount {
	for _, v := range c.Variants {
		if name != 0 && v.Name == name {
			return v.Mounts
		}
	}
	if len(c.Variants) == 0 {
		return nil
	}
	return c.Variants[0].Mounts
}

// HasVariant reports whether the model carries a variant named `name`.
func (c *VehicleChain) HasVariant(name uint32) bool {
	for _, v := range c.Variants {
		if v.Name == name {
			return true
		}
	}
	return false
}

// VehicleChain reads the model chain of the vehicle `id`.
func (gm *Game) VehicleChain(id uint32) (*VehicleChain, error) {
	return gm.ObjectChain(id, GroupVehicle)
}

// ObjectChain reads the model chain of object `id` of group `group` (a vehicle, or a child
// object a model variant mounts: a `vehi` turret, a `bloc` piece).
func (gm *Game) ObjectChain(id uint32, group string) (*VehicleChain, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != group {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, group)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: object %08x: %w", id, err)
	}
	root, err := rootRecord(tag)
	if err != nil {
		return nil, fmt.Errorf("library: object %08x: %w", id, err)
	}
	_, model, ok := objectRoot(root)
	if !ok {
		return nil, fmt.Errorf("library: object %08x: root record of %d bytes is not an object's", id, len(root))
	}
	out := &VehicleChain{ID: id, NamedVariant: uint32(u32(root, objOffDefaultVariant))}
	if g, _, ok := gm.idx.Lookup(model); !ok || g != groupModel {
		return out, nil
	}
	out.Model = model
	refs := gm.readModelRefs(model)
	if refs.err != nil {
		return nil, fmt.Errorf("library: object %08x model %08x: %w", id, model, refs.err)
	}
	out.RenderModel = refs.renderModel
	out.Variant = drawnVariant(Object{ID: id, Group: group, NamedVariant: out.NamedVariant}, refs.tag)
	if out.Variants, err = readModelVariants(refs.tag); err != nil {
		return nil, fmt.Errorf("library: object %08x model %08x variants: %w", id, model, err)
	}
	return out, nil
}
