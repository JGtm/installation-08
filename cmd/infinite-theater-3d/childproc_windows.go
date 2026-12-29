// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"log/slog"
	"os/exec"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// lowerChildPriority starts a child of the app without a console window. The packaged app has
// no console, and a console program it starts would otherwise get a new, visible one.
func lowerChildPriority(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_NO_WINDOW | 0x00004000
}

// outOfTimeExit is the exit code Windows ends a process with at its job's processor time limit:
// STATUS_QUOTA_EXCEEDED (seen on Windows 11; the documentation names ERROR_NOT_ENOUGH_QUOTA).
const outOfTimeExit = int(windows.STATUS_QUOTA_EXCEEDED)

// newDecodeJob makes a job whose processes end with this one, however it ends, and are ended once
// one has used limit of processor time. Processor time and not the clock: a slow or sleeping PC
// uses none.
func newDecodeJob(limit time.Duration) (windows.Handle, error) {
	h, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{BasicLimitInformation: windows.JOBOBJECT_BASIC_LIMIT_INFORMATION{
		PerProcessUserTimeLimit: int64(limit / 100), // in 100 ns
		LimitFlags:              windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | windows.JOB_OBJECT_LIMIT_PROCESS_TIME,
	}}
	if _, err := windows.SetInformationJobObject(h, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(h)
		return 0, err
	}
	return h, nil
}

// decodeJob holds every decode child of this process. Its handle is never closed: Windows closes it
// when the process ends, and that ends the children.
var decodeJob = sync.OnceValues(func() (windows.Handle, error) { return newDecodeJob(decodeTimeLimit) })

// tieDecodeChild puts a started decode child in the job; a refusal is logged and the child runs on.
func tieDecodeChild(cmd *exec.Cmd) {
	job, err := decodeJob()
	if err == nil {
		err = assignToJob(job, uint32(cmd.Process.Pid))
	}
	if err != nil {
		slog.Warn("decode child is not tied to the app", "pid", cmd.Process.Pid, "err", err)
	}
}

func assignToJob(job windows.Handle, pid uint32) error {
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, pid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return windows.AssignProcessToJobObject(job, h)
}
