// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package haloapi

import (
	"context"
	"errors"
	"strings"
)

// GameCMSFile downloads one file under the GameCMS endpoint, GET {GameCMS}/{rel} (leading
// slashes trimmed), with the signed-in headers. It serves the Waypoint files the other methods
// do not name, such as Waypoint/file/images/emblems/mapping.json and the emblem and nameplate
// images it lists. rel must be a plain relative path: no scheme, query, backslash or "..".
func (c *Client) GameCMSFile(ctx context.Context, rel string) ([]byte, error) {
	p := strings.TrimLeft(strings.TrimSpace(rel), "/")
	if p == "" || strings.ContainsAny(p, "\\?#:") {
		return nil, errors.New("invalid GameCMS path")
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return nil, errors.New("invalid GameCMS path")
		}
	}
	if c.endpoints.GameCMS == "" {
		return nil, errors.New("GameCMS endpoint is not configured")
	}
	return c.get(ctx, strings.TrimRight(c.endpoints.GameCMS, "/")+"/"+p, true)
}
