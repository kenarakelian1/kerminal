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

test('offline pull keeps last-known-good and marks offline without crashing', async () => {
  const a = agent()
  await a.syncOnce() // online once, file written

  const offlineAgent = agent(async () => { throw new Error('network down') })
  const off = await offlineAgent.syncOnce()
  expect(off.online).toBe(false)
  // prior file still intact
  expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf-8')).toBe('os=linux key=sk-secret')
})
