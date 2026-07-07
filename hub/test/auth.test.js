import { test, expect } from 'vitest'
import { hashToken, newToken } from '../src/auth.js'

test('newToken is random and hashable', () => {
  const a = newToken(); const b = newToken()
  expect(a).not.toBe(b)
  expect(hashToken(a)).toHaveLength(64)
  expect(hashToken(a)).toBe(hashToken(a))
})
