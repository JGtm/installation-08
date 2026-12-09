// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

// sight_attachments.go: the model keys of attached objects (`attach-<object>.glb`), today the
// deployed drop wall (dropwall.go).
//
// A sight's own attachment object (`west` `weapon attachment component/attachment object[]`) is
// not drawn: the Bandit Evo's (bloc 0000c1f5) is the same round grey hood the Commando, Plasma
// Pistol, Needler, Disruptor and Bulldog sights name, and the BR75's (bloc 0000b240) the one the
// Stalker's names. The weapon model draws the sight itself (weaponicons/sight_regions.go).

import (
	"fmt"
	"strings"
)

// KeyPrefixAttachment prefixes an attached object's model key with its GlobalID.
const KeyPrefixAttachment = "attach-"

// AttachmentKey is the model key of an attached object.
func AttachmentKey(object uint32) string { return fmt.Sprintf("%s%08x", KeyPrefixAttachment, object) }

// attachmentKeyValid says whether key is an attached object's model key.
func attachmentKeyValid(key string) bool {
	hex, ok := strings.CutPrefix(key, KeyPrefixAttachment)
	if !ok || len(hex) != 8 {
		return false
	}
	for i := 0; i < len(hex); i++ {
		if c := hex[i]; !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}
