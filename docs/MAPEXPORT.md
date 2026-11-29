# Map export notes

`internal/mapexport` holds the glTF export of a map's world (structure, decor, placed objects,
terrain, Forge variant layers, weapons, armor, the first-person rig) and the tag readers that serve
it. It was written as additions to a modified copy of the `halo-infinite-map-images` module; the
tag, model, texture and bitmap readers of that copy are in the published module
(`github.com/JGtm/halo-infinite-map-images` v1.5.0, `github.com/JGtm/halo-infinite-files-reader`
v1.3.0), and the rest is this package. The notes below record what each part decided and measured.
A path written `internal/mapexport/x.go` is `internal/mapexport/x.go` today.

- `internal/mapexport/grenades.go`: export the grenade projectiles by rank (`ProjectilesDeGrenade`) so the weapons library reads the effects a thrown grenade carries.
- `internal/mapexport/effet_arme.go`: add the flow-mapped billboard particle shader 0461c4a7 (the plasma grenade's flight effect) to the read layouts, from its DXIL reflection.
- `internal/mapexport/armes.go`: expose the existing object-model extraction for vehicle tags to the replay model library.
- `internal/mapexport/couches.go`: read the inferred base gradient of Breaker's frigate shader; its additional atlas masks remain undecoded.
- `internal/mapexport/lens_flare.go` (with `lens_flare_gamefiles_test.go`): read an effect's lens flares (`lens`: root fades and angles, occlusion offset, reflections with their curves) and cheap lights (`gldf`), for the equipment pad's glow.
- `internal/mapexport/objets_attaches.go` (with `objets_attaches_test.go` and `objets_attaches_gamefiles_test.go`), `rtgo.go`, `geometry.go`, `kits_forge.go`: a `mode` with no Sections block is `ErrSansSections` instead of a block read at offset -1, and a Forge kit object whose render model has none poses the objects its model variant attaches (the BTB weapon pod mover, machine `b5683e48`, draws its two `bloc` pod halves). Ported from The Library's 2026-11-21 fix.
- `map-images`: world mesh collection and GLB export for the 3D viewer: structure, decor
  and placed objects, layered materials and height blend, cut-out materials, baked light
  probes and lamps, sun and sky, terrain heightfields, weapons, armor pieces (117 new files,
  15 modified). New dependency: `github.com/woozymasta/bcn` v0.7.0.
  - `internal/mapexport/couches_noms.go`: surface recognition by names now refuses to
    classify a color-map family on its secondary control map, which is shared with other
    shader families; only rohg forms (control map as primary) match on it. A shader of a
    color-map family whose color map is absent was misread as a zero-colored gradient layer
    (dark walls on Live Fire, materials of shaders `2aaf6012`/`25144b6b`). Covered by the
    synthetic test `internal/mapexport/couches_noms_surface_test.go` (new).
  - `internal/mapexport/arsenal_roster.go` (new): `Arsenal.RosterArmes` enumerates every
    weapon's `weap` GlobalID in the installed modules (the weapon-settings group does not
    exist in the game; the `weap` tags themselves are the roster). It reads the unexported
    geometry index through an `Arsenal` method because no external package can, mirroring the
    existing `Grenade` pattern. Serves the standalone weapon-library build
    (`cmd/infinite-theater-3d build-weapons`).
  - `internal/mapexport/premiere_personne_actions.go`, `internal/mapexport/premiere_personne_rig.go`: the
    first-person rig also bakes the fifth equipment set's `equipment_activate` (drop wall and
    repair field), named by its StringID form `#6132b1e2` because no dictionary has found its text
    (`JeuMurDeploye`); `ClipsDeLActionDuJeu` accepts a label in that form
    (`EtiquetteCherchee`). Covered by `internal/mapexport/premiere_personne_actions_test.go` (new) and
    `internal/mapexport/premiere_personne_jeux_gamefiles_test.go` (new), which reads each family A ability's
    item set field (eqip root +0x904, word +0x338).
  - `internal/mapexport/terrain_melange.go`, `internal/mapexport/terrain_melange_bake.go` (new) and
    `terrain_collecte.go`, `terrain_maillage.go`, `maillage_monde.go` (modified): an `rtrn`
    terrain now publishes its palette blend instead of one palette color. Each node's weight
    programs (a small stack machine over the node's BC1/BC3 input textures) are evaluated per
    cell, the palette is grouped by color into the four layers the viewer draws, and the
    sequential weights are baked into a mask atlas on UV set 1. Entries without a color map
    (Live Fire's grass) draw the three-color gradient of the Material Layer Data indexed by
    their packed map's alpha. Adds `tagInfo.cibleDonnees` (data reference table lookup).
    Covered by `internal/mapexport/terrain_melange_test.go` (new).
  - `internal/mapexport/decorateurs.go`, `internal/mapexport/decorateurs_pose.go`, `internal/mapexport/glb_decorateurs.go` (new) and `terrain_collecte.go`, `maillage_monde.go`, `glb.go` (modified): a
    terrain's scattered decorators (Live Fire's grass clumps). Reads the `dcrt` meshes (10-bit
    positions, buffers in the tag's resource section), runs each placement description's density
    program on the nodes of every quadtree level under the tiles read, scatters clumps with a
    seeded generator (thinned per kind to a budget), and writes one node per mesh with
    `EXT_mesh_gpu_instancing`. `couches_noms.go` and `decoupe.go` (modified) give the clump
    shaders (`bd7bb1c4`, `d313108e`) a gradient surface and an alpha cutout; that form applies
    only when the shader declares its gradient colors. Covered by `internal/mapexport/decorateurs_test.go` (new).
  - `internal/mapexport/couches.go`, `internal/mapexport/couches_noms.go`, `internal/mapexport/glb_couches.go`: a level
    shader may skip a template layer (Live Fire's boulder shader `804d3276` declares layers 1, 2
    and 4). Each layer keeps its template rank (`Couche.Rang`), and the GLB writes it as `rang`
    when it differs from the layer's position, so a reader takes the macro mask channel and the
    height blend index of the template layer. Before this, layer 4 read layer 3's mask channel
    (empty on those boulders) and the dirt never showed. Covered by
    `internal/mapexport/couches_rang_test.go` (new).
  - `internal/mapexport/materiaux.go`, `internal/mapexport/glb.go`: the blend mode is the byte at +84 of the
    postprocess record. The +60 read before is the element count of its `function parameters`
    block, so a material with an animated parameter (the weapon pads' glow) read as additive and
    drew as translucent blue. The byte matches Ekur's `alpha_blend_mode` on all 47,832 materials of
    its export. Decal modes (19, 23, 68, 69) keep the opaque layered drawing they had, and the GLB
    writes `melange` 0 for them; on Aquarius only the `diffuse_emissive` glow materials change.
    Alpha-blended materials that carry layers draw with their layers like an opaque material
    unless they are glass (`Materiau.Vitre`, 2026-11-19): drawing all of them see-through
    whitened Streets' wet roads and floors, drawing all of them opaque turned Recharge's attic
    windows into solid slabs.
    Covered by `internal/mapexport/materiaux_melange_test.go` (new).
  - `internal/mapexport/emissif.go`, `internal/mapexport/materiaux.go`, `internal/mapexport/textures_monde.go`, `internal/mapexport/glb.go`,
    `internal/mapexport/glb_couches.go`: `diffuse_emissive` materials carry their
    self-illumination texture (slot 244, from Ekur) as the glTF `emissiveTexture` on the color
    map's coordinates, so the light shows only where the game masks it (the pads' thin strips).
    A texture absent from the modules (an engine default) leaves the light uniform. Covered by
    `internal/mapexport/emissif_texture_test.go` (new).
  - `internal/mapexport/emissif.go`: the `illum` shader (0xfb43df97, Ekur's `handle_illum`)
    joins the self-lit table: color at constant +32, intensity at +44, its color map (slot 0) as
    the `emissiveTexture`. It draws the weapons' light strips and ammo screens. Covered by
    `internal/mapexport/emissif_test.go` and `internal/mapexport/emissif_illum_gamefiles_test.go` (new, checks three weapon
    materials against Ekur's export).
  - `internal/mapexport/emissif.go`: the energy shader (0xb202b443, the Sentinel Beam's energy
    parts) joins the self-lit table with `couleurCarte`: its light color is not a constant, it is
    the one-pixel tint map it binds at texture slot 68 (a white color, the force alone gates the
    light), and its force is the intensity at its declared `emissive_intensity` (+92). It emits in
    third and first person alike. Covered by `internal/mapexport/emissif_test.go` and
    `internal/mapexport/emissif_energie_gamefiles_test.go` (new, checks the Sentinel's five energy materials
    and its tint map's pixel).
  - `internal/mapexport/emissif_ravager_disruptor_gamefiles_test.go` (new, gamefiles): pins the reading that
    the Ravager's and the Disruptor's materials are not self-lit. Measured on the game's own
    parameters: all twelve weapon materials (plus the six shared first-person arm materials) are
    opaque layered hard-surface materials of shaders `4dac018a`/`a12c98fe`, which declare no
    emissive parameter, carry no emissive constant (their only non-default values are shared by
    every material of the shader, glow weapons included) and which Ekur's export classifies as
    Layered/Opaque with no `illum_info`. The glow the game shows on these weapons is baked diffuse
    brightness plus engine bloom and particle effects, not a material emission; nothing is added
    to the reading.
  - `internal/mapexport/emissif.go`, `internal/mapexport/materiaux.go`, `internal/mapexport/glb.go`, `internal/mapexport/glb_couches.go`
   : shaders outside the fixed table emit when their declared parameter NAMES
    match a form of `formesEmissives` (names resolved by hashing candidate texts): holographic
    signs (color_tint x intensity x opacity on the emissive map), hologram projectors (base_tint x
    base_tint_intensity x diffuse_map_intensity on the diffuse map), screens
    (base_emissive_color_tint x intensity x amount on base_emissive_map), neon and light strips
    (the color before base_emissive_intensity, on base_emissive_detail_map) and the emissive_*
    block of other shaders. A texture's slot is the byte of the sampler entry declared before it.
    `Emissif` gains the texture transform (written as KHR_texture_transform) and `Image` (a
    picture, written as `extras.emissionImage`); a see-through emitter's texture has its alpha
    folded into its color. On Streets, 257 materials emit instead of 35. Covered by
    `internal/mapexport/emissif_test.go`, `internal/mapexport/emissif_noms_gamefiles_test.go` (new, eight Streets materials)
    and the probe `internal/mapexport/sonde_emissifs_carte_research_test.go` (new, `gamefiles research`).
  - `internal/mapexport/emissif_fonctions.go` (new), `internal/mapexport/emissif.go`, `internal/mapexport/decoupe.go`,
    `internal/mapexport/materiaux.go`, `internal/mapexport/glb.go`, `internal/mapexport/sbsp.go`: a material's animated
    parameters (postprocess function block at +24, routing at +44, each function's bytes through
    the tag's data-reference table, whose count `tagInfo.dataRefs` now keeps) are read, and the
    time-driven periodic ones that move the light (its intensity, amount or opacity, the
    transform of its texture's register, its color gradient) are written as
    `extras.emissionAnim`. Object-driven inputs, constant and spline functions, and functions on
    the light's other textures (scanlines, noise) are left out. Covered by
    `internal/mapexport/emissif_fonctions_test.go` and `internal/mapexport/emissif_fonctions_gamefiles_test.go` (new, six
    Streets materials); the probe gains a block dump and a survey of the animated parameters.
  - `internal/mapexport/bitmap_images.go` (new), `internal/mapexport/emissif.go`, `internal/mapexport/emissif_fonctions.go`,
    `internal/mapexport/materiaux.go`, `internal/mapexport/maillage_monde.go`, `internal/mapexport/textures_monde.go`, `internal/mapexport/glb.go`
   : a light whose frame index an object input picks (`ImagesEmissives`: the BR75's,
    Bandit's and Commando's ammo counter digits read `primary_ammunition_tens` and
    `primary_ammunition_ones`) has every image of its multi-image bitmap read into one strip
    (`LitBitmapImages`, 128 px per image), written scaled to the first image, with the input,
    range and image count as `extras.emissionImages`. Covered by `internal/mapexport/bitmap_images_test.go` (new).
  - `internal/mapexport/refs_typees.go` (new) and `cuisson_forge.go` (modified): a Forge object
    type's model is looked up through typed tag references only (a GlobalID followed at +0xC by
    its group's fourCC). The untyped byte scan read the integer 121 in spawner properties as the
    global `scen 00000079`, so the weapon rack, power weapon pad, equipment pad and grenade pad
    drew a 114-triangle placeholder box. Across the 4,235 Forge foods the typed rule changes
    exactly those four types.
  - `internal/mapexport/kits_forge.go` (new) and `maillage_variante.go` (modified): a Forge
    type without its own model whose food names a Forge object kit (`foki`) with at least one
    machine poses the kit's objects (reference, position, yaw/pitch/roll, per-axis scale), as the
    game does for the weapon, power-up, equipment and grenade pads and the weapon rack. Kits
    without a machine (cameras, podiums, mannequins, capture-zone setups) pose nothing.
  - `internal/mapexport/arsenal_equipements.go` (new): `Arsenal.Equipement` reads the model of
    an equipment object (`eqip`) the way `Arme` reads a weapon's, so the weapon library can build
    the pickup model a power-up pad holds.
  - `internal/mapexport/filtres_mode.go` (new) and `maillage_variante.go` (modified): the
    variant layer's objects that depend on the game mode (`<mode>_include` labels OR'ed,
    `<mode>_exclude` labels removing; zone markers, flag stands, oddball spawns), replacing the
    Infection-only rule. The layer holds the objects of every mode, one layer per map: such an
    object is posed like any other and carries its mode labels (`MarquesMode`,
    `OptionsVariante.ExclusionsMode`, `BilanVariante.SelonMode`), written by `glb_poses.go`
    as the node's `extras.levelupModes` (`glb.go`: `gltfNode.Extras`; `maillage_variante_poses.go`:
    `PoseVariante.Modes`) and by `glb_objets.go` as `modes` in its row of `levelupObjects`
    (`ObjetPose.Modes`). The viewer removes the ones the match's mode does not create
    (`FiltresMode.Ecarte`, the rule the writer used to apply by leaving them out). Covered by
    `internal/mapexport/filtres_mode_test.go`, `internal/mapexport/maillage_variante_poses_test.go`,
    `internal/mapexport/maillage_variante_test.go`, `internal/mapexport/kits_forge_test.go` and
    `internal/mapexport/kits_forge_gamefiles_test.go` (new).
  - `internal/mapexport/origine_forge.go` (new) with `maillage_variante.go`,
    `maillage_variante_representation.go` and `kits_forge.go` (modified): a Forge object drawn
    from an `rtgo` is offset by its own `mode`'s box corner minus the `rtgo`'s (the `rtgo` is the
    same geometry re-centred), instead of being lifted onto its base. Rock columns and terrain
    pieces are centre-pivot, many props corner-pivot. A type whose `mode` is missing or has
    another box keeps the base rule. Covered by `internal/mapexport/origine_forge_test.go` (new) and
    `internal/mapexport/maillage_variante_test.go` (modified).
  - `internal/mapexport/origine_forge.go`, `maillage_variante_representation.go` and `kits_forge.go`
   : the `mode` an `rtgo` representation is measured against draws that
    representation's own permutation (the sections whose permutation, else region, carries the
    representation name), the rule of Ekur's Forge map import (TheHaloArchive,
    GPL-3.0-or-later). Fortress's type -960331706 keeps a 2.29 m default and a 2.20 m "forge"
    permutation; its "forge" `rtgo` was compared with the default, failed the same-box test and
    sat 1 m off in X and Y (721 player samples inside it, 3 now). Covered by
    `internal/mapexport/origine_forge_test.go` (modified).
  - `internal/mapexport/origine_forge.go`, `maillage_variante.go`, `maillage_variante_representation.go` and
    `kits_forge.go`: an `rtgo` is measured against the first `mode` of its own
    size among those its definition reaches (one per `bloc`/`scen`/`mach`), not only the first
    one. Origin's rock type -1241957150 has Small, Medium and Large `bloc`s (4.3, 21.5 and
    34.5 m) and Medium-sized `rtgo`s: held against Small, it kept the base rule and sat half its
    scaled height off its centre pivot, through a base (4 308 player samples inside object
    #1221's box, 6 now). Covered by `internal/mapexport/origine_forge_test.go` (modified).
  - `internal/mapexport/maillage_variante_representation.go`: a Forge object's dynamic
    representation (the food's +0x34 block: the `bloc`/`scen`/`mach` it spawns as) draws the
    model variant its record names (StringID at +0x04) through its `hlmt`, not every region's
    permutation 0 (`variantesRepresentations`). On AIMBOTZ V2 the dynamic floor rectangles,
    switches and screens drew a fixed orange or a default material where the game draws the
    style material their Forge style repaints (green rectangles, colored switch frames).
    Covered by `internal/mapexport/representation_variante_gamefiles_test.go` (new).
  - `files-reader/mapvar/mapvar.go`: `Object.ModeForge` reads the object's Forge
    mode at `#8/24[0]/0` (3: telescoping, `ModeForgeTelescopique`).
  - `files-reader/mapvar/socles.go`: `PadSpot.Forward` and `PadSpot.Up` carry
    the representative object's own axes, so the served `mapWeaponPads` can pose a weapon rack's
    weapon in the rack's orientation.
  - `internal/mapexport/telescopage_forge.go` (new) and `maillage_variante.go` (modified): a
    telescoping Forge object leaves its scale at 1 on the axes where every size of its type
    has the same extent. Outlook's ring plates (all sizes 0.41 m thick) stored 5.09 there and
    stood 2.09 m tall through the floor; the base door frames (all 0.41 m deep) stored 15.4 and
    made a 6.2 m tunnel (10,893 player samples inside both, 0 now). Ekur does not handle
    telescoping. Covered by `internal/mapexport/telescopage_forge_test.go` (new).
  - `internal/mapexport/premiere_personne.go`: `SourcesArme` falls back to the one indexed
    `jmad` of the weapon's dependency table when no couple of inline references resolves and
    the inline graph's GlobalID is indexed by no module. The Vestige Carbine (weap 3e070217)
    names 78912884, which no installed map indexes; its dependency table carries d7292132, its
    real FP graph. It had no first-person rig and its gun floated without arms; no other
    weapon changes (91 to 92 rigs). Covered by
    `internal/mapexport/premiere_personne_dependances_gamefiles_test.go` (new).
  - `internal/mapexport/couches_style.go` (new) and `materiaux.go` (modified): a material of a
    layered shader (`0xdb8cbebb` and family) binds no color map; its look comes from the
    `style_info` block of its `mat ` tag, resolved through the game's style tables (mwsy style
    list, default style; palette mwpl; region and base intention; swatch mwsw) the way Ekur's
    `material_coating.rs` does. The base layer carries the gradient color map and the chosen
    variant's colors. Before this, those materials had no layers and no surface and drew a flat
    tint (the tan, brown and yellow walls of Forge maps). Covered by
    `internal/mapexport/couches_style_test.go` (new, gamefiles).
  - `internal/mapexport/telescopage_forge.go` and `maillage_variante.go` (modified): a
    telescoping object's stored scale multiplies its type's reference dimensions (`food` root
    +0xE4), not the extent of the model drawn for it, and where that reference resizes the
    model the stretch is centred on the model's box. Outlook's I-beams (type -1722685555,
    reference half their 0.4 x 0.4 x 0.8 model) were drawn twice the game's length from one
    end: an 8.4 m girder ran 5.9 m out of a base's front and a beam ran along its floor like a
    curb. Ekur scales by the stored scale too and draws them the same way. Covered by
    `internal/mapexport/telescopage_forge_test.go` (modified).
  - `internal/mapexport/telescopage_forge.go` (modified): a type that telescopes on every axis
    (no axis on which all its sizes agree, `telescopage.libre`) is stretched about its model's
    box centre on every axis, the reference resizing the model or not. Origin's pad cylinders
    (type 1720205523) rose 0.5 m through the pads from their foot; centred, their tops are the
    surfaces players stand on. Measured with `internal/meshbuild/solids_gamefiles_test.go`
    (players inside placed solids, 15 stored matches): Origin 948 / 150 feet / torso samples
    -> 12 / 94, Outlook 1861 / 1 -> 3 / 1, Solitude 47 / 100 -> 44 / 96, no map higher.
    Covered by `internal/mapexport/telescopage_forge_test.go` (modified).
  - `internal/mapexport/maillage_variante.go` (modified): `CollecteSolidesVariante` places a
    variant's objects without resolving materials or textures (shared with
    `CollecteMaillageVariante` through `poseGeometrieVariante`), for that measurement.
  - Forge style materials drawn as Ekur's HIMS shader does (`hims.py`, `layered_shader.py`,
    `infinite_masking_sorter.py`, `forge_map_operator.py`; TheHaloArchive, GPL-3.0-or-later):
    - `internal/mapexport/couches_style.go` (modified), `couches.go`, `materiaux.go`: every zone of a style
      material, not only its base: zones 2 to 4 weighted by Mask0 R, G, B (zones 5 to 7 by
      Mask1), the style's grime by clamp(ASG.B + amount - 1), the material's own normal map and
      ASG occlusion on each zone (`Couche.NormaleObjet`, `Couche.ControleASG`), and a
      transparent base intention cut where the ASG alpha is low (the alpha is the opacity)
      when the ASG has an alpha (`Decoupe.AlphaSeul`). Fortress's 7705398e decals drew as a
      near-black slab. The cut was first written as 1 - ASG alpha, which drew Fortress's ivy
      and plant clumps as dark sheets with leaf-shaped holes; their ASG alpha is high on the
      leaves (`glb_couches.go` `composeMasqueStyle`).
    - `internal/mapexport/styles_forge.go` (new), `files-reader/mapvar/mapvar.go` (`Variant.StyleGrimes`,
      style fields 8 and 10), `maillage_variante.go`, `maillage_variante_poses.go`,
      `maillage_monde.go`, `forge_teintes.go`: an object's own Forge material (`.mvar` root
      field 8) repaints the zones it names, from the embedded catalog of Ekur layers, and
      replaces the grime. Each (material, style) pair gets its own GLB material; before this a
      layered material dropped the object's style and drew its default colors (flat white
      walls, flat yellow sandbags). The style's color moves the swatch colors toward it by its
      intensity; Ekur reads these but never draws them, so that rule is ours.
    - `internal/mapexport/glb_couches.go`, `glb.go`, `glb_masques.go`, `textures_monde.go`: Ekur's Forge
      import makes UV1 the active map, which the HIMS masks, ASG and normal read, while the
      swatches read UV0. The composed mask (`MasqueStyle`) is written on UV1, the layers flag
      the normal and control maps laid there (`normaleMacro`, `controleMacro`), and a cut lives
      in the mask's alpha (`decoupeMasque`). Read on UV0 they streaked across scaled blocks.
      Swatches only a style draws are read at 256 (`coteEchantillon`).
    - `internal/mapexport/glb_poses.go` and `internal/mapexport/maillage_variante_poses.go`: optional diagnostic
      node names include the original Forge object index and type; disabled by default.
    - `internal/mapexport/glb_apercu.go` (with `glb_apercu_test.go`) and `internal/mapexport/glb.go`
      (`documentGLBAvec`, `ecrivainMateriaux.apercu`): `EcritGLBApercu` writes a
      mesh's preview, the same document as `EcritGLB` (same nodes, meshes, accessors, materials in
      the same order) with no image. A layered material carries one flat colour instead of its
      layers: its first layer's tint times the mean colour (linear light) of that layer's picture,
      already decoded in memory and read on a grid of at most 64 x 64 pixels, or a gradient layer's
      middle colour, written as the material's `extras.teinte` and base colour factor (the field a
      Forge flat tint already uses). A material with no layers keeps the neutral grey. The viewer
      poses it while the full file's images are encoded.
    - `internal/mapexport/maillage_variante_poses.go` (`avecJeuMacro`): a Forge object's mesh without UV1
      reads its UV0 there, as Ekur keeps the active map when UV1 is missing. Foliage cards have
      no UV1; zero-filled, their cut, ASG and normal read one texel.
    - `internal/mapexport/glb.go`, `glb_masques.go` (`alphaTranche`): an alpha-only cut whose alpha never
      crosses the threshold leaves the material opaque. Fortress's Forge walls carry an ASG
      alpha of 0 to 4, which the coverage reading above would otherwise cut away entirely.
    Covered by `internal/mapexport/styles_forge_test.go` (new), `internal/mapexport/decoupe_feuillage_test.go` (new) and
    `internal/mapexport/couches_style_test.go` (modified, gamefiles).
  - Forge styles and representation palettes from the game's own tags:
    - `internal/mapexport/styles_forge.go`, `forge_teintes.go`, `maillage_variante.go` (`OptionsVariante`
      `StylesMvar`, `SaletesMvar`, `CatalogueForge`), and `internal/mapmesh/variant.go`: an
      object's Forge material resolves its swatches in the game's Forge palette (mwpl
      0x4FD73754, Ekur's FORGE_PALETTE) through the material-style swatch reader
      (`echantillonBrut`), the embedded catalog only filling swatches the game does not name.
      The catalog is Ekur's export of that palette keyed by each entry's notes string, so
      entries sharing one overwrite each other (324 entries, 318 kept). Fortress's sandstone
      (-1773215225, 136 style layers) and moss (-422696516, 77) swatches were among the lost,
      and the Human Brutalist walls naming them drew their default pale concrete (visible
      triangles with a pale low-chroma base layer: 16.0% before, 2.2% after). Flat tints gain
      the styles the game resolves (`completeTeintesForge`).
    - `internal/mapexport/maillage_variante_representation.go` (`palettesRepresentations`,
      `paletteDeRepresentation`), `maillage_variante_palette.go`
      (`listeMateriauxPaletteTrous`): an `rtgo` representation draws the palette its food
      record names (+0x44), not the first palette after its `rtgo`; an empty slot keeps the
      default palette's material. Eroded Terrain E's ten representations share one `rtgo` and
      name eight palettes; Fortress's choice (-437051236) drew the "Default" one.
    - `internal/mapexport/couches_style.go` (`ZonesStyle.premiereZone`, `couches`): an object's Forge style
      layers start at the material's first lit zone. Forge's cloth and decal planes (shader
      0x7705398e: Fortress's team banners, moss and stain planes) have an empty base zone and
      draw their surface on Mask0 R; the style's red or blue landed on the empty base, under the
      material's own brown Mask0 R swatch.
    - `internal/mapexport/styles_forge.go` (`coucheUnie`), `couches_style.go` (`ZonesStyle.unie`): a style
      layer naming the empty swatch (Forge's "Blank", -656357566) with a color draws that color
      flat on its zone, with the zone's own maps (or the first lit zone's). It used to resolve to
      nothing and leave the zone to the material: Fortress's Forerunner Platform panels in the
      blue tower name Blank in near-black brown on Mask0 R and drew the material's pale
      blue-grey there. A Blank layer without a color still leaves the zone to the material.
    - `internal/mapexport/styles_forge.go` (`teinteTrio`, replacing `rgbCatalogue`): a style tint keeps its
      swatch's gradient. Each of the bottom, middle and top colors keeps its brightness relative
      to the middle and takes the tint's hue (an inference, Ekur never draws these colors).
      Moving all three onto the tint erased Design Grid's lines on AIMBOTZ V2's grey floors and
      walls (tint at intensity 1), where the game draws them lighter than the cells.
    Covered by `internal/mapexport/styles_forge_test.go`, `representation_test.go` (modified),
    `styles_forge_gamefiles_test.go` (new) and `representation_gamefiles_test.go` (modified).
  - `files-reader/mapvar/mapvar.go`: `Variant.Lighting` reads the variant's
    "Lights & Atmosphere" options at root[1][39]: field 0 the Sunlight intensity (Recharge: 9,
    its scenario sun's; Fortress: 25 over its canvas's 5), field 1 the Sunlight color override
    (a Forge globals color index) and field 18 its switch (1 on, inferred from the maps that
    carry a warm sun color there). Covered by `mapvar/lighting_test.go` (new).
    `Lighting.SunDirection` (and the `SunDirection` type) reads field 2, the Sun Direction
    {0: yaw, 1: pitch}: the level `dwsg` sun's azimuth and latitude (native variants store their
    scenario's: Recharge 250/28, Live Fire 138/52, Streets 220/22, Aquarius 60/40). Covered by
    `TestReadSunDirection`.
  - Foliage atlas cuts, `internal/mapexport/decoupe.go` (`decoupeAtlasFeuillage`), `materiaux.go`: a shader
    that binds a leaf atlas color map (`0xca775400`, or 669c3e5e's slot 4) is cut by that map's
    alpha, the leaves' coverage. Fortress's pine clusters, bushes, firs and root clusters drew as
    dark angular cards (the atlas's dilated padding) because their shaders are not in the cutout
    table. Covered by `internal/mapexport/decoupe_feuillage_test.go` (new).
  - `internal/mapexport/vitres_sombres.go` (new), `maillage_monde.go` and `glb.go` (modified):
    a glass pane the game shows dark is drawn as a dark grey opaque material, keyed by the
    pane's geometry (`rtgo`) because its glass material also draws real windows. Recharge's
    roof pane over the batteries (rtgo `1a27c1cf`, glass `0x4faa9c4f`, 230 triangles) drew as
    the clear glass placeholder and showed bright sky through the girder lattice, where the
    game shows dark grey; the long hall's windows (rtgo `43ec8b62`, same glass) stay glass.
    The stand-in material carries `extras.vitreSombre` (the glass GlobalID) and `teinte`.
    Covered by `internal/mapexport/vitres_sombres_test.go` (new).
  - `internal/mapexport/textures_monde.go` (new) and `cuisson.go`, `maillage_monde.go`,
    `maillage_variante.go`, `terrain_collecte.go`, `terrain_melange_bake.go`,
    `decorateurs_pose.go` (modified): the four map texture side constants become a per-build
    `TextureCaps` value (`OptionsCuisson.TextureCaps` / `OptionsVariante.TextureCaps`, zero =
    `CapsStandard` 512/512/256/256, the pre-change output; `CapsHigh` doubles each side)
    threaded through the world mesh and terrain texture reads. `coteSurface` (hard-surface,
    256) is outside the choice. Covered by `internal/mapexport/textures_monde_test.go` (new).
  - `internal/mapexport/maillage_monde.go` (a `surfaceCote` field), `internal/mapexport/textures_monde.go` (the
    `coteSurfaceDure` reader), `internal/mapexport/armes.go` (an `Arsenal.surfaceCote` field and
    `Arsenal.SurfaceCote` setter, copied onto each `Arme`/`Grenade`/`Equipement` mesh in
    `objet`), and `internal/mapexport/premiere_personne_rig.go` (copied onto the first-person rig's
    `Maillage`) : the hard-surface side a weapon-library or first-person-rig
    build reads its textures at, set per arsenal. A map build leaves it zero and reads
    `coteSurface` (256, the pre-change output); the weapon library sets 512 and the
    first-person library sets 1024, so their sharpened hard surfaces stay the map build's
    unchanged. Covered by `internal/mapexport/textures_monde_test.go` (`TestCoteSurfaceDure`).
  - `internal/mapexport/couches_forerunner.go` (new) and `couches_noms.go` (modified): the
    Forerunner level shaders of Forge's "MP" pieces (9e8651c8, 55e97350, 71c12c90 and five
    others on Origin) declare the template's layers 2 to 4 but name their base outside it: a
    control map (0x8fd3629f), a normal map (0xfe080e52) and three blue-grey colors (0x0a1b7f9b,
    0xaf44c1b5, 0x16855291). Without that base the next layer, a 31.6% sand dust, covered the
    whole surface: 35% of Origin's layered triangles drew as sand stone where the game shows
    Forerunner metal. The colors' order and the red index are inferred. Covered by
    `internal/mapexport/couches_forerunner_test.go` (new).
  - `internal/mapexport/effet_arme.go` and `internal/mapexport/modele_particule.go` (new): a weapon's idle
    particle effect, read down to the values a viewer simulates (the Shock Rifle's electricity,
    effect 1e471031). `Arsenal.EffetDeParticules` reads an effect's first level of detail: its
    locations (marker names), events (flags, duration) and particle systems (particle, location,
    coordinate system, camera mode, flags), each emitter's shape, axis scale, direction, billboard
    and its 28 properties as mapping functions with their inputs (the multi-spline, type 8,
    decoded piece by piece: line or cubic pieces, the bytes consumed exactly, else refused), and
    each particle's shader, bound textures (checked against their slots), blend mode, named shader
    constants and mesh. The constants' layouts are those of the shaders' DXIL reflection
    (`dispositionsParticules`, two particle shaders), cross-checked against the shaders' declared
    parameters. A `pmdf` particle mesh reuses the render-model geometry reader at its own root
    offsets (Sections +40, bounds +80, resource groups +172), its vertex buffers read from the
    tag's own data references, a triangle list without an index buffer. `MarqueursDuModele`,
    `ModeleDeLArme`, `TagArme`, `EmplacementsDesEffets`, `BitmapParticule` and `EspaceBitmap` (a
    bitmap's curve byte at +13 of its bitmaps record, sRGB = 5, and whether its format is signed)
    serve the weapon and first-person libraries. Covered by `internal/mapexport/effet_arme_test.go` (new) and
    `internal/mapexport/effet_arme_gamefiles_test.go` (new: the twelve systems, the shader layouts, the three
    meshes, the markers). `DecodeMappingFunction` exposes the same function decoder for
    a weapon object function's `default function` bytes (the Heatwave's `fx_camo_off` maps `camo`
    through 1 - x). `MarqueurArme.Model` is the marker's model-space frame at the
    rest pose (`NodeModelTransform` of its node, then its translation and rotation): the Heatwave's
    fin markers turn a quarter about up. A particle property may be a periodic function (type 3): `FonctionParticule.Periodic` carries its sub-functions (one, two when ranged),
    decoded by the emissive functions' `Periodique` reader and refused when their count does not
    match the ranged flag (the Shock Rifle projectile's jittering sprite, the systems some idle
    effects had left out). Covered by `TestProprietePeriodique`.
  - `internal/mapexport/animation_functions.go` (new), `animations.go` (modified: a member keeps
    its function list): `GrapheAnimation.Functions` decodes the functions an animation sets (the
    member's list at +216, its curves in blob section 16) and `Arsenal.ReloadFunctions`
    those a weapon's own graph sets through its `reload_1` animations (the Heatwave's
    `animation_event_function_variant_switch`, 1). Covered by `internal/mapexport/animation_functions_test.go`.
  - `internal/mapexport/cuisson.go`, `maillage_monde.go`, `glb.go`: `OptionsCuisson.AccepteSansStructure`
    (carried as `MaillageMonde.SansStructure`) lets `CollecteMaillageMonde` and the GLB writer
    produce a world mesh with no structure or terrain triangle (only its sky and sun) instead of
    failing. A Forge map on the blank canvas (`fo11_blank`, Empyrean) has its whole world in the
    variant layer; the app sets it for Forge canvases only.
  - `internal/mapexport/geometry_normales.go` (new), `geometry.go` (`Mesh.Normales`),
    `maillage_monde.go` (`GroupeMaillage.ajoute` places them, `MaillageMonde.avecNormales`),
    `placements_scenario.go` (`poseModele`), `armes.go`, `accessoires_armure.go`, `spartan.go`
    and `premiere_personne_rig.go` (modified): the game's own vertex normals, the LOD's buffer
    slot 5 (format 15: three unsigned 10-bit fields, each v / 1023 * 2 - 1, a direction that is
    normalized; the 2-bit field is not read), are read for the Spartan, its pieces and
    attachments, the first-person rig and the objects `Arsenal.objet` reads (weapons, grenades,
    equipment, vehicles), placed by the inverse transpose of the instance, and written as the GLB
    `NORMAL` (`ajouteNormalesGLB`). Before this those GLBs carried no normal and the view shaded
    them per face: visible triangle facets on lit close-ups. A group keeps normals only while
    every mesh it holds has them. Map geometry is unchanged (it reads none). Measured on the
    Spartan's `mode` (2.46 M vertices) against the triangles' own normals: mean dot 0.86, 73%
    within 30 degrees, the rest authored bends. Covered by `internal/mapexport/geometry_normales_test.go`
    (new) and `internal/mapexport/geometry_normales_gamefiles_test.go` (new: the Spartan's default armor and
    the BR75).

- `internal/mapexport/emissif_fonctions.go`, `emissif.go`, `materiaux.go`, `glb.go`: retain
  object-driven emissive color mapping bytes and their input StringID in GLB material extras.
