import { test, expect } from 'vitest'
import {
  SCOPES, ITEM_FORMAT, REPO, osScope, machineScope, layerOrder,
  scopeDir, enumerateManifest
} from './contract.js'

test('scope + repo constants', () => {
  expect(SCOPES.BASE).toBe('base')
  expect(SCOPES.OS_MACOS).toBe('os:macos')
  expect(ITEM_FORMAT.JSON).toBe('json')
  expect(REPO.SECRETS).toBe('secrets.age')
  expect(REPO.ITEMS).toBe('items')
})

test('layerOrder is base -> os -> machine', () => {
  expect(osScope('windows')).toBe('os:windows')
  expect(osScope('macos')).toBe('os:macos')
  expect(machineScope('thinkpad')).toBe('machine:thinkpad')
  expect(layerOrder('linux', 'thinkpad')).toEqual(['base', 'os:linux', 'machine:thinkpad'])
  expect(layerOrder('macos', 'mbp')).toEqual(['base', 'os:macos', 'machine:mbp'])
})

test('scopeDir maps colons to path-safe dashes', () => {
  expect(scopeDir('base')).toBe('base')
  expect(scopeDir('os:windows')).toBe('os-windows')
  expect(scopeDir(machineScope('thinkpad'))).toBe('machine-thinkpad')
})

test('enumerateManifest validates and normalizes items', () => {
  const parsed = enumerateManifest([
    { key: 'claude/CLAUDE.md', format: 'text', targetTemplate: '{{ home }}/.claude/CLAUDE.md' },
    { key: 'claude/settings', format: 'json', targetTemplate: '{{ home }}/.claude/settings.json' }
  ])
  expect(parsed).toHaveLength(2)
  expect(parsed[0]).toEqual({
    key: 'claude/CLAUDE.md', format: 'text', targetTemplate: '{{ home }}/.claude/CLAUDE.md'
  })
})

test('enumerateManifest rejects malformed items', () => {
  expect(() => enumerateManifest({})).toThrow(/array of items/)
  expect(() => enumerateManifest([{ format: 'text', targetTemplate: 'x' }])).toThrow(/string key/)
  expect(() => enumerateManifest([{ key: 'a', format: 'xml', targetTemplate: 'x' }])).toThrow(/invalid format/)
  expect(() => enumerateManifest([{ key: 'a', format: 'text' }])).toThrow(/targetTemplate/)
})
