import { test, expect } from 'vitest'
import { hashToken, newToken, authenticate } from '../src/auth.js'
import { pgliteDb } from './helpers.js'
import { migrate } from '../src/migrate.js'

test('newToken is random and hashable', () => {
  const a = newToken(); const b = newToken()
  expect(a).not.toBe(b)
  expect(hashToken(a)).toHaveLength(64)
  expect(hashToken(a)).toBe(hashToken(a))
})

async function seedMachine(db, { id = 'm1', name = 'machine-1', os = 'windows', pubkey = 'age1abc', token = 'goodtoken' } = {}) {
  await db.query(
    'INSERT INTO machines (id,name,os,age_pubkey,machine_token_hash) VALUES ($1,$2,$3,$4,$5)',
    [id, name, os, pubkey, hashToken(token)]
  )
}

test('authenticate returns the machine row without the token hash on success', async () => {
  const db = pgliteDb()
  await migrate(db)
  await seedMachine(db)

  const machine = await authenticate(db, { headers: { 'x-machine-id': 'm1', 'x-machine-token': 'goodtoken' } })

  expect(machine.machine_token_hash).toBeUndefined()
  expect(machine.id).toBe('m1')
  expect(machine.name).toBe('machine-1')
  expect(machine.os).toBe('windows')
})

test('authenticate rejects when headers are missing', async () => {
  const db = pgliteDb()
  await migrate(db)
  await seedMachine(db)

  await expect(authenticate(db, { headers: {} })).rejects.toThrow('unauthorized')
})

test('authenticate rejects when the token is wrong', async () => {
  const db = pgliteDb()
  await migrate(db)
  await seedMachine(db)

  await expect(
    authenticate(db, { headers: { 'x-machine-id': 'm1', 'x-machine-token': 'badtoken' } })
  ).rejects.toThrow('unauthorized')
})

test('authenticate rejects array-valued headers instead of erroring', async () => {
  const db = pgliteDb()
  await migrate(db)
  await seedMachine(db)

  await expect(
    authenticate(db, { headers: { 'x-machine-id': ['a', 'b'], 'x-machine-token': 'x' } })
  ).rejects.toThrow('unauthorized')
})
