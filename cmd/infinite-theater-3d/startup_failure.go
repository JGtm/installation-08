// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// startup_failure.go — a launch that cannot start says so. A double-click has no console, so an
// error before the window opens used to end the process with nothing on screen, and with an
// unusable data folder there was not even a log.

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// errDataDirUnusable: the data folder cannot be created or written.
var errDataDirUnusable = errors.New("the data folder cannot be used")

// toldError is an error the user has already been shown.
type toldError struct{ error }

func (e toldError) Unwrap() error { return e.error }

// openedByHand reports whether args are a person's launch: a double-click (no arguments) or
// serve's flags with no command. A tool's launch names --priority (tools/theater) and reads the
// exit code: a box would hold it open with nobody there to close it.
func openedByHand(args []string) bool {
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		return false
	}
	for _, a := range args {
		if name, _, _ := strings.Cut(strings.TrimLeft(a, "-"), "="); name == "priority" {
			return false
		}
	}
	return true
}

// tellStartupFailure shows why the app could not start, unless the user was already told.
func tellStartupFailure(err error) {
	if errors.As(err, new(toldError)) {
		return
	}
	dataDir, dirErr := dataDirFor(dataFlagFromArgs(os.Args[1:]))
	if dirErr != nil {
		dataDir = ""
	}
	startupMessageBox(startupFailureText(err, dataDir))
}

// holdForBrowser stands in for the app window of a launch that had to open in the browser: a box
// says why, and closing it closes the app, which would otherwise run on with no way to stop it.
// It reports whether the box was shown (and closed).
func holdForBrowser() bool {
	if runtime.GOOS != "windows" || !openedByHand(os.Args[1:]) {
		return false
	}
	startupMessageBox(browserInsteadText)
	return true
}

const browserInsteadText = appDisplayName + " opened in your browser: its own window needs Microsoft Edge WebView2 Runtime.\n\n" +
	"OK closes " + appDisplayName + "."

// startupFailureText is the box's text: the cause in plain words where it is a known one, and
// the log's place when there is a log.
func startupFailureText(err error, dataDir string) string {
	reason := err.Error()
	switch {
	case errors.Is(err, errDataDirBusy):
		reason = "Another copy is open but not answering. Close it in Task Manager, or restart the PC."
	case store.DiskFull(err):
		reason = "The disk is full:\n" + dataDir
	case errors.Is(err, errDataDirUnusable):
		reason = "Its data folder cannot be written. An antivirus can cause this.\n" + dataDir
	}
	text := appDisplayName + " could not start.\n\n" + reason
	if log := filepath.Join(dataDir, logsDirName(), serverLogName); dataDir != "" {
		if _, statErr := os.Stat(log); statErr == nil {
			text += "\n\nLog:\n" + log
		}
	}
	return text
}
