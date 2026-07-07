import { test, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import git from 'isomorphic-git'
import fs from 'node:fs'
import {
  initRepo, commitAll, currentOid, isFastForward,
  readText, writeText, listTracked
} from './repo.js'

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'kerminal-repo-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

test('initRepo + commitAll produces a commit with the file', async () => {
  await initRepo(dir)
  writeText(dir, 'items/base/claude/CLAUDE.md', '# hello')
  const oid = await commitAll(dir, { message: 'add claude md' })
  expect(oid).toBeTruthy()
  expect(await currentOid(dir)).toBe(oid)

  const log = await git.log({ fs, dir, ref: 'HEAD' })
  expect(log).toHaveLength(1)
  expect(log[0].commit.message).toContain('add claude md')
  expect(readText(dir, 'items/base/claude/CLAUDE.md')).toBe('# hello')
})

test('commitAll returns null when nothing changed', async () => {
  await initRepo(dir)
  writeText(dir, 'a.txt', 'x')
  await commitAll(dir, { message: 'first' })
  expect(await commitAll(dir, { message: 'noop' })).toBeNull()
})

test('second commit advances HEAD and is a fast-forward of the first', async () => {
  await initRepo(dir)
  writeText(dir, 'a.txt', 'one')
  const first = await commitAll(dir, { message: 'first' })
  writeText(dir, 'a.txt', 'two')
  const second = await commitAll(dir, { message: 'second' })

  expect(second).not.toBe(first)
  expect(await isFastForward(dir, first, second)).toBe(true)
  expect(await isFastForward(dir, second, first)).toBe(false)
  expect(readText(dir, 'a.txt')).toBe('two')
})

test('commitAll stages deletions', async () => {
  await initRepo(dir)
  writeText(dir, 'gone.txt', 'x')
  await commitAll(dir, { message: 'add' })
  rmSync(join(dir, 'gone.txt'))
  await commitAll(dir, { message: 'del' })
  expect(await listTracked(dir)).not.toContain('gone.txt')
})

test('listTracked filters and relativizes by subdirectory', async () => {
  await initRepo(dir)
  writeText(dir, 'items/base/claude/CLAUDE.md', 'a')
  writeText(dir, 'items/base/claude/settings.json', '{}')
  writeText(dir, 'registry/thinkpad.json', '{}')
  await commitAll(dir, { message: 'seed' })

  const items = await listTracked(dir, 'items/base')
  expect(items.sort()).toEqual(['claude/CLAUDE.md', 'claude/settings.json'])
})
