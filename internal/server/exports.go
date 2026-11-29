// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// exports.go — the names the command package (the subcommand table, the app window and the
// launch) reaches in this package. Each one forwards to the unexported function the server
// itself uses; nothing here adds behavior.

import (
	"context"
	"net/http"
)

// DataDirHelp is the --data flag's help text, shared by every subcommand.
const DataDirHelp = dataDirHelp

// DecodeChildEnv is the environment variable that marks a decode child process.
const DecodeChildEnv = decodeChildEnv

// ReleasesAPI is the endpoint that answers the repository's latest release.
const ReleasesAPI = releasesAPI

// DataDirFor resolves the data directory from the flag, the environment, the working
// directory and the executable's location.
func DataDirFor(flagVal string) (string, error) { return dataDirFor(flagVal) }

// CheckForUpdate asks the release API for the latest release and compares its tag with the
// current version.
func CheckForUpdate(ctx context.Context, client *http.Client, api, current string) UpdateInfo {
	return checkForUpdate(ctx, client, api, current)
}

// Subcommand entry points: each takes the arguments that follow the subcommand name.

// RunLogin runs the login subcommand.
func RunLogin(args []string) error { return runLogin(args) }

// RunLogout runs the logout subcommand.
func RunLogout(args []string) error { return runLogout(args) }

// RunMatches runs the matches subcommand.
func RunMatches(args []string) error { return runMatches(args) }

// RunFetch runs the fetch subcommand.
func RunFetch(args []string) error { return runFetch(args) }

// RunImport runs the import subcommand.
func RunImport(args []string) error { return runImport(args) }

// RunImportSounds runs the import-sounds subcommand.
func RunImportSounds(args []string) error { return runImportSounds(args) }

// RunRebuild runs the rebuild subcommand.
func RunRebuild(args []string) error { return runRebuild(args) }

// RunRecodeAll runs the recode-all subcommand.
func RunRecodeAll(args []string) error { return runRecodeAll(args) }

// RunBuildReplay runs the build-replay subcommand.
func RunBuildReplay(args []string) error { return runBuildReplay(args) }

// RunBuildSounds runs the build-sounds subcommand.
func RunBuildSounds(args []string) error { return runBuildSounds(args) }
