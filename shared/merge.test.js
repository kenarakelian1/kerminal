import { test, expect } from 'vitest'
import { deepMerge, resolveItem } from './merge.js'
import { ITEM_FORMAT } from './contract.js'

test('deepMerge merges nested objects, b wins on scalars', () => {
  expect(deepMerge({ a: 1, n: { x: 1, y: 2 } }, { a: 2, n: { y: 3, z: 4 } }))
    .toEqual({ a: 2, n: { x: 1, y: 3, z: 4 } })
})

test('resolveItem json deep-merges across scopes', () => {
  const out = resolveItem(ITEM_FORMAT.JSON, [
    { scope: 'base', content: '{"permissions":{"allow":["Read"]},"model":"opus"}' },
    { scope: 'machine:pc', content: '{"model":"sonnet"}' }
  ])
  expect(out).toEqual({ permissions: { allow: ['Read'] }, model: 'sonnet' })
})

test('resolveItem text takes highest-precedence defined value', () => {
  const out = resolveItem(ITEM_FORMAT.TEXT, [
    { scope: 'base', content: 'base rules' },
    { scope: 'os:linux', content: 'linux rules' }
  ])
  expect(out).toBe('linux rules')
})

test('resolveItem tree merges per-file, highest wins', () => {
  const out = resolveItem(ITEM_FORMAT.TREE, [
    { scope: 'base', content: JSON.stringify({ 'a.md': 'A', 'b.md': 'B' }) },
    { scope: 'machine:pc', content: JSON.stringify({ 'b.md': 'B2' }) }
  ])
  expect(out).toEqual({ 'a.md': 'A', 'b.md': 'B2' })
})
