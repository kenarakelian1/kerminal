// Git-repo transport for the config "hub". Wraps isomorphic-git so no native
// git binary is required on the user's machine. Local working-copy operations
// (commit / read / list) are separated from the network operations (pull / push)
// so the rest of the sync engine can be tested against a plain temp directory.

import git from 'isomorphic-git'
import http from 'isomorphic-git/http/node'
import fs from 'node:fs'
import { join, posix } from 'node:path'

const AUTHOR = { name: 'kerminal', email: 'agent@kerminal.local' }

// Thrown when a pull can't fast-forward or a push is rejected (remote ahead).
// The agent surfaces this in the panel instead of force-syncing.
export class SyncConflict extends Error {
  constructor(message) {
    super(message)
    this.name = 'SyncConflict'
  }
}

// Initialize a fresh repo (used for a brand-new config store and in tests).
export async function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true })
  await git.init({ fs, dir, defaultBranch: 'main' })
  return dir
}

// List every file in the working tree (posix paths, excluding .git).
function walkFiles(dir, sub = '') {
  const out = []
  for (const entry of fs.readdirSync(join(dir, sub), { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const rel = sub ? posix.join(sub, entry.name) : entry.name
    if (entry.isDirectory()) out.push(...walkFiles(dir, rel))
    else out.push(rel)
  }
  return out
}

// Stage every add/modify/delete in the working tree and commit. Returns the new
// commit oid, or null if the resulting tree is identical to HEAD (a true no-op).
// We re-`add` each file (which reads current content, bypassing git's mtime
// "racily-clean" optimization that misses same-second edits in fast tests) and
// compare the written tree to HEAD's tree rather than trusting statusMatrix.
export async function commitAll(dir, { message, author = AUTHOR } = {}) {
  const present = walkFiles(dir)
  for (const filepath of present) await git.add({ fs, dir, filepath })

  const tracked = await git.listFiles({ fs, dir, ref: 'HEAD' }).catch(() => [])
  const presentSet = new Set(present)
  for (const filepath of tracked) {
    if (!presentSet.has(filepath)) await git.remove({ fs, dir, filepath })
  }

  // After force-adding, the stage column is content-accurate (blob-oid based,
  // not mtime). A row differs from HEAD when it's staged-different (2/3) or a
  // staged deletion (head present, stage absent).
  const rows = await git.statusMatrix({ fs, dir })
  const changed = rows.some(
    ([, head, , stage]) => stage === 2 || stage === 3 || (head === 1 && stage === 0)
  )
  if (!changed) return null
  return git.commit({ fs, dir, message, author })
}

export async function currentOid(dir) {
  try {
    return await git.resolveRef({ fs, dir, ref: 'HEAD' })
  } catch {
    return null // unborn branch (no commits yet)
  }
}

// True if `oid` is a fast-forward descendant of `ancestor` (or they are equal).
export async function isFastForward(dir, ancestor, oid) {
  if (ancestor === oid) return true
  try {
    return await git.isDescendent({ fs, dir, oid, ancestor, depth: -1 })
  } catch {
    return false
  }
}

// ---- filesystem helpers over the working copy ----

export function readText(dir, rel) {
  const p = join(dir, rel)
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : null
}

export function writeText(dir, rel, content) {
  const p = join(dir, rel)
  fs.mkdirSync(join(p, '..'), { recursive: true })
  fs.writeFileSync(p, content, 'utf-8')
}

export function exists(dir, rel) {
  return fs.existsSync(join(dir, rel))
}

// List files tracked at HEAD under an optional subdirectory (posix-style paths).
export async function listTracked(dir, sub = '') {
  const all = await git.listFiles({ fs, dir, ref: 'HEAD' }).catch(() => [])
  if (!sub) return all
  const prefix = sub.endsWith('/') ? sub : sub + '/'
  return all.filter((f) => f.startsWith(prefix)).map((f) => posix.relative(sub, f))
}

// ---- network operations (thin; isolated so unit tests never hit the wire) ----

// Clone if absent, otherwise fetch + fast-forward. Throws SyncConflict when the
// local branch has diverged from the remote (never force-updates).
export async function cloneOrPull(dir, { url, onAuth, ref = 'main' }) {
  if (!fs.existsSync(join(dir, '.git'))) {
    await git.clone({ fs, http, dir, url, onAuth, ref, singleBranch: true, depth: 1 })
    return { cloned: true }
  }
  const before = await currentOid(dir)
  await git.fetch({ fs, http, dir, url, onAuth, ref, singleBranch: true })
  const remote = await git.resolveRef({ fs, dir, ref: `refs/remotes/origin/${ref}` })
  if (before && !(await isFastForward(dir, before, remote))) {
    throw new SyncConflict('local config has diverged from the remote')
  }
  await git.merge({ fs, dir, theirs: remote, fastForwardOnly: true, author: AUTHOR })
  await git.checkout({ fs, dir, ref })
  return { cloned: false }
}

// Push HEAD to origin. A rejected (non-fast-forward) push becomes a SyncConflict.
export async function push(dir, { url, onAuth, ref = 'main' }) {
  const result = await git.push({ fs, http, dir, url, onAuth, ref, remoteRef: ref })
  if (result?.error || result?.ok === false) {
    throw new SyncConflict(`push rejected: ${result.error || 'remote ahead'}`)
  }
  return result
}
