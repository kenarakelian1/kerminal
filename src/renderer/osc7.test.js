import { test, expect } from 'vitest'
import { parseOsc7Cwd } from './osc7.js'

test('windows drive path: strips file://HOST and converts to backslashes', () => {
  expect(parseOsc7Cwd('file://DESKTOP/C:/Users/Ken')).toBe('C:\\Users\\Ken')
})

test('posix path passes through', () => {
  expect(parseOsc7Cwd('file://mbp/home/ken/dev')).toBe('/home/ken/dev')
})

test('empty-host posix form (file:///home/ken)', () => {
  expect(parseOsc7Cwd('file:///home/ken')).toBe('/home/ken')
})

test('percent-encoded spaces are decoded', () => {
  expect(parseOsc7Cwd('file://h/C:/Users/Ken/My%20Docs')).toBe('C:\\Users\\Ken\\My Docs')
})

test('raw (unencoded) space still works', () => {
  expect(parseOsc7Cwd('file://h/home/a b')).toBe('/home/a b')
})

test('malformed / empty input returns null', () => {
  expect(parseOsc7Cwd('')).toBeNull()
  expect(parseOsc7Cwd(undefined)).toBeNull()
  expect(parseOsc7Cwd('file://HOST')).toBeNull()   // no path portion
})

test('decodes the exact payloads the shell hooks emit', () => {
  expect(parseOsc7Cwd('file://DESKTOP/C:/Users/Ken')).toBe('C:\\Users\\Ken')   // PowerShell (\\ -> /)
  expect(parseOsc7Cwd('file://host/home/ken/proj')).toBe('/home/ken/proj')      // bash / zsh $PWD
  expect(parseOsc7Cwd('file://localhost/home/ken')).toBe('/home/ken')           // HOSTNAME/HOST fallback
})
