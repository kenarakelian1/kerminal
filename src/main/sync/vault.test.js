import { test, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newIdentity } from '../../../shared/age.js'
import {
  readRecipients, loadSecrets, saveSecrets, enroll, revoke
} from './vault.js'

let dir, a, b
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kerminal-vault-'))
  a = await newIdentity()
  b = await newIdentity()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('enroll + save + load round-trips a secret', async () => {
  await enroll(dir, { pubkey: a.recipient, name: 'alpha', os: 'linux' }, a.identity)
  expect(readRecipients(dir)).toEqual([a.recipient])

  await saveSecrets(dir, [a.recipient], { ANTHROPIC_API_KEY: 'sk-1' })
  expect(await loadSecrets(dir, a.identity)).toEqual({ ANTHROPIC_API_KEY: 'sk-1' })
})

test('enrolling a second machine re-encrypts so both can decrypt', async () => {
  await enroll(dir, { pubkey: a.recipient, name: 'alpha', os: 'linux' }, a.identity)
  await saveSecrets(dir, [a.recipient], { KEY: 'v1' })

  await enroll(dir, { pubkey: b.recipient, name: 'beta', os: 'windows' }, a.identity)
  expect(readRecipients(dir).sort()).toEqual([a.recipient, b.recipient].sort())

  // both identities recover the secret
  expect(await loadSecrets(dir, a.identity)).toEqual({ KEY: 'v1' })
  expect(await loadSecrets(dir, b.identity)).toEqual({ KEY: 'v1' })

  // registry files written
  expect(JSON.parse(readFileSync(join(dir, 'registry/beta.json'), 'utf-8')).os).toBe('windows')
})

test('revoke removes the key and the revoked machine can no longer decrypt', async () => {
  await enroll(dir, { pubkey: a.recipient, name: 'alpha', os: 'linux' }, a.identity)
  await saveSecrets(dir, [a.recipient], { KEY: 'v1' })
  await enroll(dir, { pubkey: b.recipient, name: 'beta', os: 'windows' }, a.identity)

  await revoke(dir, { name: 'beta', pubkey: b.recipient }, a.identity, { KEY: 'v2-rotated' })

  expect(readRecipients(dir)).toEqual([a.recipient])
  expect(existsSync(join(dir, 'registry/beta.json'))).toBe(false)
  // remaining machine sees the rotated value
  expect(await loadSecrets(dir, a.identity)).toEqual({ KEY: 'v2-rotated' })
  // revoked machine can no longer decrypt the re-encrypted file
  await expect(loadSecrets(dir, b.identity)).rejects.toThrow()
})

test('loadSecrets returns {} when no vault exists', async () => {
  expect(await loadSecrets(dir, a.identity)).toEqual({})
})
