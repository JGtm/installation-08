package killsource

// match_paquet.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): the self-source
// magnitude test, at the feed line's own packet.
//
// [decodeCtx.selfSourceOK] refuses every tag under 0x10000 in the `victim == killer` population
// ([damagetag.Strong]). Its own doc says why that is a net and not a measure of truth: three real
// tags live under 0x10000. Two of them cost two kill-feed lines on the 2026-12-01 store, each with
// the victim's own dead-state at the feed line's packet and nothing else for that victim there:
// `e851e2ad` 305027 ms, collision damage `0000005f` (the splatter sprite, already the source of 25
// published lines on the store), and `ec3a25f8` 586628 ms, the attached plasma grenade `0000d627`
// (72 published lines). Both were counted unexplained and their lines never came out.
//
// The relaxed test keeps the multiplicity discriminant and replaces the magnitude with the damage
// catalogue, and it is only offered when the pairing comes from packet identity: the window
// fallback keeps the magnitude test.

// selfSourceAuPaquet : the self-source discriminants for a candidate paired at the feed line's own
// packet — multiplicity below the maximum, and a tag the damage catalogue names.
func (c *decodeCtx) selfSourceAuPaquet(cd candidate, mult map[multKey]int) bool {
	return multOf(mult, cd) < c.opts.MultiplicityMax && isCatalogued(cd.tag)
}
