package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library 15758dab
// (mapextractor/internal/filesreader/mapvar/item_options.go): the game variant's item manager
// override sets for equipment, weapons and vehicles. The Library's raw-field dump (the `pads -raw`
// verb) is left out.
//
// Field path, CONFIRMED by the Library 2026-12-07 against the ranked Live Fire engine game variant
// (Competitive.bin): the engine game variant `.bin` is Bond compact binary with map.mvar's framing;
// root[1].Items[0] is the variant struct, whose Fields[1] is the VariantGameOptions property bag,
// whose Fields[10] is m_mp_item_options (MPItemManagementOptions: weapons id 0, equipment id 1,
// vehicles id 2, useSecondaryItemSpawnerPresets id 3). Equipment carries perChannelOverrides (id 1),
// globalOverrides (id 8) and perClassOverrides (id 9); weapons perClassOverrides (id 0),
// perTierOverrides (id 1), perChannelOverrides (id 2) and globalOverrides (id 11); vehicles
// perClassOverrides (id 0), perChannelOverrides (id 1) and globalOverrides (id 10).

import "fmt"

const (
	fmpPropertyBag  = 1
	fmpItemOptions  = 10
	femWeapons      = 0
	femEquipment    = 1
	femVehicles     = 2
	femUseSecondary = 3
	femPerChannel   = 1
	femGlobal       = 8
	femPerClass     = 9
	fwpPerClass     = 0
	fwpPerTier      = 1
	fwpPerChannel   = 2
	fwpGlobal       = 11
	fvpPerClass     = 0
	fvpPerChannel   = 1
	fvpGlobal       = 10
	fwkClass        = 0
	fwkChannel      = 1
	fwkWeapon       = 2
	fwkForceRandom  = 11
	fvkClass        = 0
	fvkChannel      = 1
	fvkVehicle      = 2
	fvkForceRandom  = 10
	feqClassKey     = 0
	feqChannelKey   = 1
	feqEquipment    = 2
	feqSpawnDelay   = 7
	feqRespawnTime  = 8
	feqEquipClass   = 11
	feqForceRandom  = 12
)

// EquipmentOverride is one MPEquipmentOverrideData entry. The set flags mark the two fields with
// no documented default.
type EquipmentOverride struct {
	ClassKey          uint32 // id 0, the per-class entry key (INFERRED by the Library)
	ChannelKey        uint32 // id 1, the per-channel entry key (INFERRED by the Library)
	Equipment         uint32 // id 2, replaces the pad's item; 0 = None
	InitialSpawnDelay float32
	SpawnDelaySet     bool
	RespawnTime       float32
	RespawnSet        bool
	EquipClass        uint32 // id 11, retypes the pad's class; 0 = None
	ForceRandom       bool   // id 12, forceRandomEquipment
}

// EquipmentOverrides is the equipment item manager's three data sets plus the preset flag.
type EquipmentOverrides struct {
	PerChannel          []EquipmentOverride
	PerClass            []EquipmentOverride
	Global              *EquipmentOverride
	UseSecondaryPresets bool
}

// WeaponOverride is one MPWeaponOverrideData entry, as far as the weapon rule reads it.
type WeaponOverride struct {
	ClassKey    uint32
	ChannelKey  uint32
	Weapon      uint32
	ForceRandom bool
}

// VehicleOverride is one MPVehicleOverrideData entry, as far as the vehicle rule reads it.
type VehicleOverride struct {
	ClassKey    uint32
	ChannelKey  uint32
	Vehicle     uint32
	ForceRandom bool
}

// WeaponOverrideSets is the weapon item manager's data sets.
type WeaponOverrideSets struct {
	PerClass   []WeaponOverride
	PerTier    []WeaponOverride // keyed by ClassKey (a tier id)
	PerChannel []WeaponOverride
	Global     *WeaponOverride
}

// VehicleOverrideSets is the vehicle item manager's data sets (no per-tier set).
type VehicleOverrideSets struct {
	PerClass   []VehicleOverride
	PerChannel []VehicleOverride
	Global     *VehicleOverride
}

// AllItemOverrides is a game variant's item manager sets for all three kinds.
type AllItemOverrides struct {
	Equipment EquipmentOverrides
	Weapons   WeaponOverrideSets
	Vehicles  VehicleOverrideSets
}

// AllItemOverrideSets reads the equipment, weapon and vehicle override sets out of a stored engine
// game variant. A variant that declares no m_mp_item_options yields the zero value, no error.
func AllItemOverrideSets(buf []byte) (AllItemOverrides, error) {
	all := AllItemOverrides{}
	root, err := DecodeRoot(buf)
	if err != nil {
		return all, err
	}
	container, ok := root.Field(1)
	if !ok || container.Type != btList || len(container.Items) == 0 {
		return all, fmt.Errorf("mapvar: game variant without its container (field 1 absent)")
	}
	variant := container.Items[0]
	bag := variant
	bagged := false
	if b, ok := variant.Field(fmpPropertyBag); ok {
		bag, bagged = b, true
	}
	itemOpts, ok := bag.Field(fmpItemOptions)
	if !ok && bagged {
		itemOpts, ok = variant.Field(fmpItemOptions)
	}
	if !ok {
		return all, nil
	}
	if b, ok := itemOpts.Field(femUseSecondary); ok {
		all.Equipment.UseSecondaryPresets = b.Uint != 0
	}
	if eq, ok := itemOpts.Field(femEquipment); ok {
		if l, ok := eq.Field(femPerChannel); ok {
			all.Equipment.PerChannel = listOf(l, equipmentEntry)
		}
		if g, ok := eq.Field(femGlobal); ok {
			e := equipmentEntry(g)
			all.Equipment.Global = &e
		}
		if l, ok := eq.Field(femPerClass); ok {
			all.Equipment.PerClass = listOf(l, equipmentEntry)
		}
	}
	if w, ok := itemOpts.Field(femWeapons); ok {
		if l, ok := w.Field(fwpPerClass); ok {
			all.Weapons.PerClass = listOf(l, weaponEntry)
		}
		if l, ok := w.Field(fwpPerTier); ok {
			all.Weapons.PerTier = listOf(l, weaponEntry)
		}
		if l, ok := w.Field(fwpPerChannel); ok {
			all.Weapons.PerChannel = listOf(l, weaponEntry)
		}
		if g, ok := w.Field(fwpGlobal); ok {
			e := weaponEntry(g)
			all.Weapons.Global = &e
		}
	}
	if v, ok := itemOpts.Field(femVehicles); ok {
		if l, ok := v.Field(fvpPerClass); ok {
			all.Vehicles.PerClass = listOf(l, vehicleEntry)
		}
		if l, ok := v.Field(fvpPerChannel); ok {
			all.Vehicles.PerChannel = listOf(l, vehicleEntry)
		}
		if g, ok := v.Field(fvpGlobal); ok {
			e := vehicleEntry(g)
			all.Vehicles.Global = &e
		}
	}
	return all, nil
}

// listOf reads a counted array; a missing or non-list field is an empty set.
func listOf[T any](v Value, read func(Value) T) []T {
	if v.Type != btList {
		return nil
	}
	out := make([]T, 0, len(v.Items))
	for _, it := range v.Items {
		out = append(out, read(it))
	}
	return out
}

// u32 reads field id as a uint32 (0 when absent: the writer omits default-valued fields).
func u32(v Value, id uint16) uint32 {
	if f, ok := v.Field(id); ok {
		return uint32(f.Uint)
	}
	return 0
}

func equipmentEntry(v Value) EquipmentOverride {
	e := EquipmentOverride{ClassKey: u32(v, feqClassKey), ChannelKey: u32(v, feqChannelKey),
		Equipment: u32(v, feqEquipment), EquipClass: u32(v, feqEquipClass), ForceRandom: u32(v, feqForceRandom) != 0}
	if f, ok := v.Field(feqSpawnDelay); ok {
		e.InitialSpawnDelay, e.SpawnDelaySet = float32(f.Float), true
	}
	if f, ok := v.Field(feqRespawnTime); ok {
		e.RespawnTime, e.RespawnSet = float32(f.Float), true
	}
	return e
}

func weaponEntry(v Value) WeaponOverride {
	return WeaponOverride{ClassKey: u32(v, fwkClass), ChannelKey: u32(v, fwkChannel),
		Weapon: u32(v, fwkWeapon), ForceRandom: u32(v, fwkForceRandom) != 0}
}

func vehicleEntry(v Value) VehicleOverride {
	return VehicleOverride{ClassKey: u32(v, fvkClass), ChannelKey: u32(v, fvkChannel),
		Vehicle: u32(v, fvkVehicle), ForceRandom: u32(v, fvkForceRandom) != 0}
}
