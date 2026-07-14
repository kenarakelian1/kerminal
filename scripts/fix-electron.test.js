import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { electronHealth, platformPath } from './fix-electron.mjs'

// The half-extracted state this script exists to repair: electron's installer
// stalls mid-extract, exits 0, and leaves dist/ populated but path.txt absent.
let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'fix-electron-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const exeName = () => (process.platform === 'win32' ? 'electron.exe' : 'electron')

function seed({ pathTxt, binary }) {
  mkdirSync(join(dir, 'dist'), { recursive: true })
  if (pathTxt !== undefined) writeFileSync(join(dir, 'path.txt'), pathTxt)
  if (binary) writeFileSync(join(dir, 'dist', binary), 'stub')
}

describe('electronHealth', () => {
  it('reports healthy when path.txt names a binary that exists', () => {
    seed({ pathTxt: exeName(), binary: exeName() })
    expect(electronHealth(dir)).toEqual({ ok: true, reason: 'ok' })
  })

  it('flags the real-world half-extracted state (dist/ present, no path.txt)', () => {
    mkdirSync(join(dir, 'dist', 'locales'), { recursive: true })
    const h = electronHealth(dir)
    expect(h.ok).toBe(false)
    expect(h.reason).toMatch(/path\.txt/)
  })

  it('flags path.txt pointing at a binary that was never extracted', () => {
    seed({ pathTxt: exeName() })
    const h = electronHealth(dir)
    expect(h.ok).toBe(false)
    expect(h.reason).toMatch(/binary missing/)
  })

  it('flags an empty path.txt', () => {
    seed({ pathTxt: '', binary: exeName() })
    expect(electronHealth(dir).ok).toBe(false)
  })

  it('flags a missing electron package', () => {
    expect(electronHealth(join(dir, 'nope')).ok).toBe(false)
  })

  // Guards the no-op contract: a trailing newline must not be read as part of the
  // filename and wrongly condemn a healthy install (CI would repair every run).
  it('tolerates trailing whitespace in path.txt', () => {
    seed({ pathTxt: exeName() + '\n', binary: exeName() })
    expect(electronHealth(dir).ok).toBe(true)
  })
})

describe('platformPath', () => {
  it('matches what electron\'s own installer records per platform', () => {
    expect(platformPath('win32')).toBe('electron.exe')
    expect(platformPath('darwin')).toBe('Electron.app/Contents/MacOS/Electron')
    expect(platformPath('linux')).toBe('electron')
  })
})
