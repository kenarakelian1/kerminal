import { test, expect } from 'vitest'
import { renderTemplate } from './template.js'

test('renders known vars, leaves unknown intact', () => {
  const vars = { home: '/home/ken', os: 'linux', sep: '/' }
  expect(renderTemplate('{{ home }}{{sep}}.claude', vars)).toBe('/home/ken/.claude')
  expect(renderTemplate('os={{os}}', vars)).toBe('os=linux')
  expect(renderTemplate('{{ unknown }}', vars)).toBe('{{ unknown }}')
})
