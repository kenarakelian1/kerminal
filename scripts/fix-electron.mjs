// Repairs a half-extracted Electron install.
//
// (Deliberately no shebang: git checks this out CRLF on Windows, and vite's
// shebang stripping mishandles \r\n, which breaks the test suite there. It is
// always run as `node scripts/fix-electron.mjs`, so the shebang bought nothing.)
//
// Electron's own postinstall (node_modules/electron/install.js) downloads the
// binary zip and then extracts it with extract-zip/yauzl. On Node 24 that
// extraction silently stalls partway through Electron's ~110MB archive: no error
// is thrown and no promise settles, the event loop simply drains and the process
// exits 0. npm sees a *successful* postinstall and moves on, leaving dist/
// half-written with no path.txt — so require('electron') throws the misleading
// "Electron failed to install correctly, please delete node_modules/electron and
// try installing again", and reinstalling just reproduces the same stall.
//
// The download itself is fine (checksum-verified and cached by @electron/get), so
// this only redoes the extraction, using each platform's native unzip instead of
// the one that hangs. CI pins Node 22, where the normal install works — there and
// on any healthy machine this is a silent no-op.

import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync } from 'fs'
import { execFileSync } from 'child_process'
import { createRequire } from 'module'
import { join, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ELECTRON_DIR = join(ROOT, 'node_modules', 'electron')

// The executable's path inside dist/, exactly as electron's installer records it.
export function platformPath(platform = process.platform) {
  switch (platform) {
    case 'darwin':
    case 'mas': return 'Electron.app/Contents/MacOS/Electron'
    case 'win32': return 'electron.exe'
    default: return 'electron'
  }
}

// A healthy install is the one require('electron') needs: path.txt naming a
// binary that actually exists under dist/.
export function electronHealth(dir = ELECTRON_DIR) {
  if (!existsSync(dir)) return { ok: false, reason: 'electron package is not installed' }

  const pathTxt = join(dir, 'path.txt')
  if (!existsSync(pathTxt)) {
    return { ok: false, reason: 'path.txt is missing — extraction never completed' }
  }

  const rel = readFileSync(pathTxt, 'utf8').trim()
  if (!rel) return { ok: false, reason: 'path.txt is empty' }

  const exe = join(dir, 'dist', rel)
  if (!existsSync(exe)) return { ok: false, reason: `binary missing at dist/${rel}` }

  return { ok: true, reason: 'ok' }
}

function unzip(zipPath, dest) {
  if (process.platform === 'win32') {
    // .NET's extractor — extract-zip is precisely what's broken here.
    execFileSync('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
      `[System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath}', '${dest}')`
    ], { stdio: 'inherit' })
  } else if (process.platform === 'darwin') {
    // ditto preserves the symlinks inside Electron.app that plain unzip mangles.
    execFileSync('ditto', ['-x', '-k', zipPath, dest], { stdio: 'inherit' })
  } else {
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', dest], { stdio: 'inherit' })
  }
}

async function repair() {
  const { version } = require(join(ELECTRON_DIR, 'package.json'))
  const { downloadArtifact } = require('@electron/get')

  // Resolves from the cache when present; verifies the checksum either way.
  const zipPath = await downloadArtifact({
    version,
    artifactName: 'electron',
    checksums: require(join(ELECTRON_DIR, 'checksums.json')),
    platform: process.platform,
    arch: process.arch
  })

  const dist = join(ELECTRON_DIR, 'dist')
  rmSync(dist, { recursive: true, force: true })
  mkdirSync(dist, { recursive: true })
  unzip(zipPath, dist)

  const rel = platformPath()
  writeFileSync(join(ELECTRON_DIR, 'path.txt'), rel)
  if (process.platform !== 'win32') {
    try { chmodSync(join(dist, rel), 0o755) } catch { /* best effort */ }
  }
}

async function main() {
  const before = electronHealth()
  if (before.ok) return   // healthy: stay silent, cost nothing

  console.log(`[fix-electron] ${before.reason} — repairing`)
  try {
    await repair()
    const after = electronHealth()
    console.log(after.ok
      ? '[fix-electron] repaired: electron is installed'
      : `[fix-electron] still broken: ${after.reason}`)
  } catch (err) {
    // Never fail the install over this — a broken electron surfaces plainly the
    // moment anything tries to run it, and masking npm's exit code helps nobody.
    console.warn('[fix-electron] repair failed:', err.message)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
