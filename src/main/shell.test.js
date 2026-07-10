import { test, expect } from 'vitest'
import { resolveDefaultShell } from './shell.js'

test('user setting overrides everything on every platform', () => {
  const s = { shell: '/usr/bin/fish' }
  expect(resolveDefaultShell('win32', {}, s)).toBe('/usr/bin/fish')
  expect(resolveDefaultShell('darwin', { SHELL: '/bin/zsh' }, s)).toBe('/usr/bin/fish')
  expect(resolveDefaultShell('linux', { SHELL: '/bin/bash' }, s)).toBe('/usr/bin/fish')
})

test('windows defaults to powershell', () => {
  expect(resolveDefaultShell('win32', {}, {})).toBe('powershell.exe')
})

test('macos uses $SHELL then falls back to zsh', () => {
  expect(resolveDefaultShell('darwin', { SHELL: '/opt/homebrew/bin/fish' }, {})).toBe('/opt/homebrew/bin/fish')
  expect(resolveDefaultShell('darwin', {}, {})).toBe('/bin/zsh')
})

test('linux uses $SHELL then falls back to bash', () => {
  expect(resolveDefaultShell('linux', { SHELL: '/usr/bin/zsh' }, {})).toBe('/usr/bin/zsh')
  expect(resolveDefaultShell('linux', {}, {})).toBe('/bin/bash')
})

test('tolerates missing env and settings', () => {
  expect(resolveDefaultShell('linux', undefined, undefined)).toBe('/bin/bash')
})
