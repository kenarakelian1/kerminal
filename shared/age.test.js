import { test, expect } from 'vitest'
import { newIdentity, encryptFor, decryptWith } from './age.js'

test('encrypt to a recipient, decrypt with its identity', async () => {
  const { identity, recipient } = await newIdentity()
  const ct = await encryptFor([recipient], 'super-secret-value')
  expect(typeof ct).toBe('string')
  expect(await decryptWith(identity, ct)).toBe('super-secret-value')
})

test('multi-recipient: either identity decrypts', async () => {
  const a = await newIdentity()
  const b = await newIdentity()
  const ct = await encryptFor([a.recipient, b.recipient], 'shared')
  expect(await decryptWith(a.identity, ct)).toBe('shared')
  expect(await decryptWith(b.identity, ct)).toBe('shared')
})
