import { test, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeText } from './repo.js'
import { renderItem, applyItem, checksum } from './applier.js'

let repo, home
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'kerminal-cfg-'))
  home = mkdtempSync(join(tmpdir(), 'kerminal-home-'))
})
afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})

const ctx = (os = 'linux') => ({ os, machine: 'thinkpad', home, secrets: { K: 'sk-xyz' } })

test('json item deep-merges base -> os and renders JSON', () => {
  writeText(repo, 'items/base/claude/settings.json', '{"a":1,"nested":{"x":1}}')
  writeText(repo, 'items/os-linux/claude/settings.json', '{"b":2,"nested":{"y":2}}')
  const item = { key: 'claude/settings.json', format: 'json', targetTemplate: '{{ home }}/settings.json' }

  const out = renderItem(repo, item, ctx('linux'))
  expect(JSON.parse(out)).toEqual({ a: 1, b: 2, nested: { x: 1, y: 2 } })
})

test('text item renders template vars and substitutes secrets', () => {
  writeText(repo, 'items/base/claude/CLAUDE.md', 'home={{ home }} os={{ os }} key=${secret:K}')
  const item = { key: 'claude/CLAUDE.md', format: 'text', targetTemplate: '{{ home }}/CLAUDE.md' }

  const out = renderItem(repo, item, ctx('linux'))
  expect(out).toBe(`home=${home} os=linux key=sk-xyz`)
})

test('renderItem returns null when item is not defined for this machine', () => {
  const item = { key: 'missing/x', format: 'text', targetTemplate: '{{ home }}/x' }
  expect(renderItem(repo, item, ctx())).toBeNull()
})

test('applyItem writes new file, then reports clean on re-apply', () => {
  const item = { key: 'a', format: 'text', targetTemplate: `${home}/out.txt` }
  const content = 'hello\n'

  const r1 = applyItem(item, content, { os: 'linux', home })
  expect(r1.status).toBe('written')
  expect(readFileSync(join(home, 'out.txt'), 'utf-8')).toBe('hello\n')

  const r2 = applyItem(item, content, { os: 'linux', home, lastChecksum: r1.checksum })
  expect(r2.status).toBe('clean')
})

test('applyItem overwrites when local matches our last write (with .bak)', () => {
  const item = { key: 'a', format: 'text', targetTemplate: `${home}/out.txt` }
  const r1 = applyItem(item, 'v1\n', { os: 'linux', home })

  // hub content changed; local file is still exactly what we wrote (v1)
  const r2 = applyItem(item, 'v2\n', { os: 'linux', home, lastChecksum: r1.checksum })
  expect(r2.status).toBe('updated')
  expect(readFileSync(join(home, 'out.txt'), 'utf-8')).toBe('v2\n')
  expect(readFileSync(join(home, 'out.txt.bak'), 'utf-8')).toBe('v1\n') // one-deep backup
})

test('applyItem flags drift and does NOT clobber a locally-edited file', () => {
  const item = { key: 'a', format: 'text', targetTemplate: `${home}/out.txt` }
  const r1 = applyItem(item, 'v1\n', { os: 'linux', home })

  // user edits the file locally
  writeFileSync(join(home, 'out.txt'), 'USER EDIT\n')

  const r2 = applyItem(item, 'v2\n', { os: 'linux', home, lastChecksum: r1.checksum })
  expect(r2.status).toBe('drift')
  expect(readFileSync(join(home, 'out.txt'), 'utf-8')).toBe('USER EDIT\n') // untouched
})
