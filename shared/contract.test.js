import { test, expect } from 'vitest'
import { SCOPES, ITEM_FORMAT, API, osScope, machineScope, layerOrder } from './contract.js'

test('scope + api constants', () => {
  expect(SCOPES.BASE).toBe('base')
  expect(ITEM_FORMAT.JSON).toBe('json')
  expect(API.DESIRED_STATE).toBe('/desired-state')
})

test('layerOrder is base -> os -> machine', () => {
  expect(osScope('windows')).toBe('os:windows')
  expect(machineScope('thinkpad')).toBe('machine:thinkpad')
  expect(layerOrder('linux', 'thinkpad')).toEqual(['base', 'os:linux', 'machine:thinkpad'])
})
