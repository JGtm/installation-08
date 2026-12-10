#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// hindsight.mjs: the `npx halo-hindsight` launcher. It holds no binary. On first run it
// downloads hindsight.exe from the latest GitHub release of llampwall/hindsight, checks its
// SHA-256 against the digest GitHub publishes for the asset, and starts it. Later runs start
// the exe already installed: the app updates itself in place, so the launcher never downloads
// over an existing exe unless asked to with --reinstall. Plain Node 18+, no dependencies.

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const REPO = 'llampwall/hindsight';
const ASSET = 'hindsight.exe';
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const USER_AGENT = 'halo-hindsight-launcher';

const HELP = `Usage: npx halo-hindsight [options]

Starts Hindsight. The first run downloads hindsight.exe from the latest release of
github.com/${REPO}, checks its SHA-256 and installs it for this user; later runs start
the installed copy, which keeps itself up to date.

Options:
  --no-launch   download and verify only, then print the exe's path
  --reinstall   download the latest release again over the installed exe
  --version     print the launcher's version
  --help        print this help

Environment:
  HINDSIGHT_HOME  install folder (default %LOCALAPPDATA%\\infinite-theater-3d\\bin)`;

function launcherVersion() {
  const pkg = join(dirname(fileURLToPath(import.meta.url)), 'package.json');
  try {
    return JSON.parse(readFileSync(pkg, 'utf8')).version;
  } catch {
    return 'unknown';
  }
}

// installDir is HINDSIGHT_HOME, else a bin folder beside the app's own data folder
// (%LOCALAPPDATA%\infinite-theater-3d\data): per user, so the app's self-update can replace
// the exe in place without admin rights.
function installDir() {
  if (process.env.HINDSIGHT_HOME) return process.env.HINDSIGHT_HOME;
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(local, 'infinite-theater-3d', 'bin');
}

async function latestAsset() {
  const res = await fetch(RELEASE_API, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for the latest release`);
  const release = await res.json();
  const asset = (release.assets || []).find((a) => a.name === ASSET);
  if (!asset) throw new Error(`release ${release.tag_name} has no ${ASSET} asset`);
  return { tag: release.tag_name, url: asset.browser_download_url, size: asset.size, digest: asset.digest };
}

// expectedSha256 reads the hex digest from the asset's `sha256:<hex>` digest field, or null.
// HINDSIGHT_LAUNCHER_TEST_DIGEST replaces the field; it exists only to test the refusal path.
function expectedSha256(digest) {
  const d = process.env.HINDSIGHT_LAUNCHER_TEST_DIGEST ?? digest;
  const m = /^sha256:([0-9a-f]{64})$/i.exec(d || '');
  return m ? m[1].toLowerCase() : null;
}

function mib(n) {
  return (n / 1048576).toFixed(1);
}

// download writes the asset to tmp while hashing it, printing progress, and returns the hex hash.
async function download(asset, tmp) {
  const res = await fetch(asset.url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok || !res.body) throw new Error(`download answered ${res.status}`);
  const total = Number(res.headers.get('content-length')) || asset.size || 0;
  const hash = createHash('sha256');
  let done = 0;
  let lastPct = -1;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk);
      done += chunk.length;
      const pct = total ? Math.floor((done * 100) / total) : 0;
      if (pct !== lastPct) {
        lastPct = pct;
        process.stderr.write(`\r  ${mib(done)} of ${total ? mib(total) : '?'} MiB (${pct}%)`);
      }
      cb(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body), meter, createWriteStream(tmp));
  process.stderr.write('\n');
  if (asset.size && done !== asset.size) {
    throw new Error(`downloaded ${done} bytes, the release lists ${asset.size}`);
  }
  return hash.digest('hex');
}

function removeQuietly(file) {
  try {
    unlinkSync(file);
  } catch {
    // already gone
  }
}

async function install(dir, exe) {
  mkdirSync(dir, { recursive: true });
  const asset = await latestAsset();
  const want = expectedSha256(asset.digest);
  if (!want) {
    throw new Error(`release ${asset.tag} publishes no SHA-256 digest for ${ASSET}; refusing to install it`);
  }
  console.log(`Downloading Hindsight ${asset.tag} from github.com/${REPO}`);
  const tmp = `${exe}.download-${process.pid}`;
  let got;
  try {
    got = await download(asset, tmp);
  } catch (err) {
    removeQuietly(tmp);
    throw err;
  }
  if (got !== want) {
    removeQuietly(tmp);
    throw new Error(`SHA-256 mismatch: got ${got}, the release lists ${want}; the download was deleted and not run`);
  }
  console.log(`SHA-256 verified: ${got}`);
  try {
    renameSync(tmp, exe);
  } catch (err) {
    removeQuietly(tmp);
    if (err.code === 'EPERM' || err.code === 'EBUSY') {
      throw new Error(`could not replace ${exe}: close Hindsight and run this again`);
    }
    throw err;
  }
}

// launch starts the GUI exe so it outlives this launcher and npx returns at once.
// detached: libuv puts every non-detached Windows child in a job object that is killed when
// node exits, so without it the app would close with the launcher. The packaged exe is a GUI
// program (no console to inherit or pop) and starts its own console children with
// CREATE_NO_WINDOW (childproc_windows.go). windowsHide stays false on purpose: it starts the
// child with SW_HIDE, which Windows applies to the app's first ShowWindow, so its window would
// never appear (the app's own restart hit this, folderpick_windows.go restartChildAttr).
// cwd is the install folder so the app never mistakes the caller's folder for a source checkout
// when it picks its data folder (datadir.go).
function launch(exe, dir) {
  const child = spawn(exe, [], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => {
    console.error(`halo-hindsight: could not start ${exe}: ${err.message}`);
    process.exitCode = 1;
  });
  child.unref();
  console.log('Hindsight started.');
}

async function main(argv) {
  const known = new Set(['--no-launch', '--reinstall', '--version', '--help', '-h', '-v']);
  const unknown = argv.filter((a) => !known.has(a));
  if (unknown.length) {
    console.error(`halo-hindsight: unknown option ${unknown[0]}\n\n${HELP}`);
    return 2;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP);
    return 0;
  }
  if (argv.includes('--version') || argv.includes('-v')) {
    console.log(launcherVersion());
    return 0;
  }
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    console.error('Hindsight runs on Windows x64 only.');
    return 1;
  }
  const dir = installDir();
  const exe = join(dir, ASSET);
  if (argv.includes('--reinstall') || !existsSync(exe)) {
    await install(dir, exe);
  } else {
    console.log(`Using the installed Hindsight at ${exe}`);
  }
  if (argv.includes('--no-launch')) {
    console.log(exe);
    return 0;
  }
  launch(exe, dir);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code) process.exitCode = code;
  },
  (err) => {
    console.error(`halo-hindsight: ${err.message}`);
    process.exitCode = 1;
  },
);
