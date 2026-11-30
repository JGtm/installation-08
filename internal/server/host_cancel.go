// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// host_cancel.go — the host's way to stop a match's builds, and the state of the one-time
// libraries as one answer.

import "github.com/llampwall/infinite-theater-3d/internal/meshjobs"

// Cancel stops the match's builds at quality q: those still queued leave the queue, the one that
// runs is cancelled (it stops at its next checkpoint, so the state returned may still read
// building until then). Both the map and the variant layer are covered, so a map that other
// matches wait on stops for them too. It does nothing for a match not registered, or without a
// game.
func (x *Host) Cancel(id string, q meshjobs.Quality) HostStatus {
	if keys, ok := x.builds(id, q); ok && x.jobs != nil {
		for _, key := range keys {
			x.jobs.Withdraw(key)
		}
	}
	return x.Status(id, q)
}

// libraryJobs are the runner keys of the one-time libraries the scene reads.
var libraryJobs = []string{
	meshjobs.JobWeaponIcons, meshjobs.JobHudIcons, meshjobs.JobRanks, meshjobs.JobBackdrop,
	meshjobs.JobAnnouncer, meshjobs.JobWeapons, meshjobs.JobFirstPerson, meshjobs.JobSpartanPieces,
}

// LibrariesStatus is the state of the libraries' first build as one status (the states of
// HostStatus; absent until PrepareLibraries has queued them, unavailable without a game) with the
// mean progress of the libraries. The coatings setup, which queues three of them when it ends,
// reads as building while it runs.
func (x *Host) LibrariesStatus() HostStatus {
	snaps := make([]meshjobs.Snapshot, 0, len(libraryJobs))
	for _, key := range libraryJobs {
		if x.jobs != nil {
			snaps = append(snaps, x.jobs.Snapshot(key))
			continue
		}
		state := meshjobs.StateAbsent
		if jobModuleReady(x.h.root, key) {
			state = meshjobs.StateReady
		}
		snaps = append(snaps, meshjobs.Snapshot{ModuleKey: key, State: state})
	}
	return librariesStatus(snaps, x.jobs == nil, x.coatingsSetupRunning())
}

// coatingsSetupRunning says whether the coatings setup job is running.
func (x *Host) coatingsSetupRunning() bool {
	j := x.h.coatingsSetup
	if j == nil {
		return false
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.active
}

// librariesStatus folds the libraries' builds into one status: aggregateStatus, except that a
// running coatings setup makes it building.
func librariesStatus(snaps []meshjobs.Snapshot, noRunner, setupRunning bool) HostStatus {
	out := aggregateStatus(snaps, noRunner)
	if setupRunning && out.State != StateUnavailable {
		out.State, out.Error = StateBuilding, ""
	}
	return out
}
