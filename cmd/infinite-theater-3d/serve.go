// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// serve.go — the `serve` subcommand: it claims the data folder and an address, starts the
// server of internal/server on that address and, with --open, opens the app window or the
// browser on it.

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/server"
)

// Version is the build version, reported by the version command and /api/health. The
// packaging build sets it with -ldflags "-X main.Version=<version>"; a build without
// the flag reports the development version.
var Version = "0.1.0-dev"

// serveFlags is the parsed form of the `serve` arguments.
type serveFlags struct {
	addr     string
	addrSet  bool // --addr was given: never replaced by a fallback port
	web      string
	open     bool
	ui       string // --ui: window (the app's own window) or browser (the default browser)
	readOnly bool
	dataDir  string
	game     string
	mapKey   string
}

// parseServeFlags turns `serve` arguments into serveFlags.
func parseServeFlags(args []string) (serveFlags, error) {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	var f serveFlags
	fs.StringVar(&f.addr, "addr", "127.0.0.1:8177", "listen address (loopback by default)")
	fs.StringVar(&f.web, "web", "", "directory of static files to serve for non-API paths (optional; the embedded viewer answers when no directory is given)")
	fs.BoolVar(&f.open, "open", false, "open the UI on the server's address once it is listening")
	fs.StringVar(&f.ui, "ui", defaultUI(), "UI to open with --open: window (the app's own window) or browser (the default browser)")
	fs.BoolVar(&f.readOnly, "read-only", false, "refuse every state-changing request (for a server shown to others through a tunnel)")
	fs.StringVar(&f.dataDir, "data", "", server.DataDirHelp)
	fs.StringVar(&f.game, "game", "", "game deploy root for map and weapon builds (empty auto-detects)")
	fs.StringVar(&f.mapKey, "map", "", "installed map whose module index weapon builds open (default: first map in the data store)")
	err := fs.Parse(args)
	if err != nil {
		return f, err
	}
	if f.ui != uiWindow && f.ui != uiBrowser {
		return f, fmt.Errorf("unknown --ui value %q (window or browser)", f.ui)
	}
	fs.Visit(func(fl *flag.Flag) {
		if fl.Name == "addr" {
			f.addrSet = true
		}
	})
	return f, nil
}

// runServe starts the HTTP server and blocks until a cancellation signal, then shuts it
// down cleanly.
func runServe(args []string) error {
	f, err := parseServeFlags(args)
	if err != nil {
		return err
	}
	dataDir, err := server.DataDirFor(f.dataDir)
	if err != nil {
		return err
	}
	// The app window's File menu opens the data dir this serve uses.
	appWindowDataDir = dataDir
	// Launch order (serve_launch.go): claim the data folder, then an address, and only then
	// touch the data. A launch that cannot claim either exits before writing anything.
	claim, err := claimDataDir(dataDir)
	if errors.Is(err, errDataDirBusy) {
		return onDataDirBusy(dataDir, f.open, f.ui)
	}
	if err != nil {
		return err
	}
	defer claim.release()
	ln, err := listenServe(f)
	if err != nil {
		return err
	}
	defer ln.Close()
	addr := ln.Addr().String()
	claim.recordAddr(addr)
	app, err := server.Start(server.Options{
		DataDir:  dataDir,
		Web:      f.web,
		Game:     f.game,
		MapKey:   f.mapKey,
		ReadOnly: f.readOnly,
	})
	if err != nil {
		return err
	}
	defer app.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	srv := &http.Server{
		Handler:           app.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	if f.open && f.ui == uiWindow {
		// The app window runs on the main OS thread; the server runs in a goroutine.
		// Closing the window cancels the context, the same path Ctrl+C takes. When the
		// window cannot be created, openWindowUI falls back to the default browser and the
		// process stays running on the signal path, exactly as the browser mode does.
		coreErr := make(chan error, 1)
		go func() { coreErr <- serveCore(ctx, srv, ln, addr, dataDir) }()
		closed := openWindowUI(f.ui, addr)
		if closed {
			stop()
		}
		return <-coreErr
	}
	if f.open {
		fmt.Printf("\n%s is running at %s\nKeep this window open while you use the viewer. Close it to stop.\n\n", appDisplayName, urlForAddr(addr))
		openOnListen(ctx, addr)
	}
	return serveCore(ctx, srv, ln, addr, dataDir)
}

// serveCore serves the server and blocks until a cancellation signal or a serve failure,
// then shuts it down cleanly.
func serveCore(ctx context.Context, srv *http.Server, ln net.Listener, addr, dataDir string) error {
	slog.Info("Installation 08 serving", "addr", addr, "data", dataDir)
	errCh := make(chan error, 1)
	go func() {
		errCh <- srv.Serve(ln)
	}()
	select {
	case <-ctx.Done():
		slog.Info("shutting down")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("serve: %w", err)
		}
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

func init() {
	// The server reports the version this command was built with.
	server.Version = Version
}
