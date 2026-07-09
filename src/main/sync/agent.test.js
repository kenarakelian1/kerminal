import { test, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newIdentity } from '../../../shared/age.js'
import { writeText } from './repo.js'
import { saveSecrets } from './vault.js'
import { SyncAgent } from './agent.js'

let repo, home, id
beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), 'kerminal-agent-cfg-'))
  home = mkdtempSync(join(tmpdir(), 'kerminal-agent-home-'))
  id = await newIdentity()

  // Seed a config repo: manifest + one text item (with template + secret) + secrets
  writeText(repo, 'manifest.json', JSON.stringify([
    { key: 'claude/CLAUDE.md', format: 'text', targetTemplate: '{{ home }}/.claude/CLAUDE.md' }
  ]))
  writeText(repo, 'items/base/claude/CLAUDE.md', 'os={{ os }} key=${secret:K}')
  await saveSecrets(repo, [id.recipient], { K: 'sk-secret' })
})
afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})

const agent = (pull) => new SyncAgent({
  dir: repo, os: 'linux', machine: 'thinkpad', home, identity: id.identity,
  pull: pull ?? (async () => {}), now: () => 1000
})

test('syncOnce applies managed items and reports online with no drift', async () => {
  const a = agent()
  const status = await a.syncOnce()

  expect(status.online).toBe(true)
  expect(status.drift).toEqual([])
  expect(status.lastSync).toBe(1000)
  expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf-8')).toBe('os=linux key=sk-secret')
})

test('second sync is clean (no drift, file unchanged)', async () => {
  const a = agent()
  await a.syncOnce()
  const status = await a.syncOnce()
  expect(status.drift).toEqual([])
})

test('a locally-edited managed file is flagged as drift, not clobbered', async () => {
  const a = agent()
  await a.syncOnce()
  writeFileSync(join(home, '.claude/CLAUDE.md'), 'LOCAL EDIT')

  const status = await a.syncOnce()
  expect(status.drift).toHaveLength(1)
  expect(status.drift[0].key).toBe('claude/CLAUDE.md')
  expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf-8')).toBe('LOCAL EDIT') // untouched
})

test('managed report lists each applied item as synced with its target', async () => {
  const a = agent()
  const status = await a.syncOnce()
  expect(status.managed).toHaveLength(1)
  const row = status.managed[0]
  expect(row.key).toBe('claude/CLAUDE.md')
  expect(row.state).toBe('synced')
  expect(row.target).toContain('.claude') // exact separators are platform-dependent
})

test('managed report marks a locally-edited item as drift', async () => {
  const a = agent()
  await a.syncOnce()
  writeFileSync(join(home, '.claude/CLAUDE.md'), 'LOCAL EDIT')
  const status = await a.syncOnce()
  const row = status.managed.find((m) => m.key === 'claude/CLAUDE.md')
  expect(row.state).toBe('drift')
})

test('an item with no layer for this machine is reported not-defined, not applied', async () => {
  writeText(repo, 'manifest.json', JSON.stringify([
    { key: 'claude/CLAUDE.md', format: 'text', targetTemplate: '{{ home }}/.claude/CLAUDE.md' },
    { key: 'win/only.conf', format: 'text', targetTemplate: '{{ home }}/win.conf' }
  ]))
  writeText(repo, 'items/os-windows/win/only.conf', 'windows only') // no base / linux layer
  const a = agent() // os: linux
  const status = await a.syncOnce()
  const row = status.managed.find((m) => m.key === 'win/only.conf')
  expect(row.state).toBe('not-defined')
})

test('a bad item (missing secret) becomes an error row without aborting the rest', async () => {
  writeText(repo, 'manifest.json', JSON.stringify([
    { key: 'claude/CLAUDE.md', format: 'text', targetTemplate: '{{ home }}/.claude/CLAUDE.md' },
    { key: 'bad/x.txt', format: 'text', targetTemplate: '{{ home }}/bad.txt' }
  ]))
  writeText(repo, 'items/base/bad/x.txt', 'needs ${secret:NOPE}')
  const a = agent()
  const status = await a.syncOnce()

  const bad = status.managed.find((m) => m.key === 'bad/x.txt')
  expect(bad.state).toBe('error')
  // the good item still synced despite the bad sibling
  expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf-8')).toBe('os=linux key=sk-secret')
})

test('offline pull keeps last-known-good and marks offline without crashing', async () => {
  const a = agent()
  await a.syncOnce() // online once, file written

  const offlineAgent = agent(async () => { throw new Error('network down') })
  const off = await offlineAgent.syncOnce()
  expect(off.online).toBe(false)
  // prior file still intact
  expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf-8')).toBe('os=linux key=sk-secret')
})
