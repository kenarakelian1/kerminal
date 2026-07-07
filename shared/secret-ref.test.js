import { test, expect } from 'vitest'
import { findSecretRefs, substituteSecretRefs } from './secret-ref.js'

test('findSecretRefs returns unique names', () => {
  expect(findSecretRefs('${secret:A_KEY} and ${secret:B} and ${secret:A_KEY}'))
    .toEqual(['A_KEY', 'B'])
})

test('substituteSecretRefs replaces from map', () => {
  expect(substituteSecretRefs('key=${secret:A_KEY}', { A_KEY: 'xyz' })).toBe('key=xyz')
})

test('substituteSecretRefs throws on missing', () => {
  expect(() => substituteSecretRefs('${secret:MISSING}', {})).toThrow('missing secret: MISSING')
})
