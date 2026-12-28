// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package main

// fileSigner: program files are signed on Windows only.
func fileSigner(string, bool) (codeSigner, error) { return codeSigner{}, errNotSigned }
