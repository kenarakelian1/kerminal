// Resolve a managed item to its final content and write it to disk.
// Reuses the shared engine verbatim: layer merge (resolveItem) → template render
// → secret substitution. Writes are atomic (temp+rename) with a one-deep .bak,
// and locally-drifted files are flagged, never clobbered (design spec §3.5).

import fs from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { layerOrder, scopeDir, ITEM_FORMAT, REPO } from '../../../shared/contract.js'
import { resolveItem } from '../../../shared/merge.js'
import { renderTemplate } from '../../../shared/template.js'
import { substituteSecretRefs } from '../../../shared/secret-ref.js'
import { readText } from './repo.js'
import { templateVars, resolveTarget } from './paths.js'

export function checksum(s) {
  return createHash('sha256').update(s, 'utf-8').digest('hex')
}

// Collect an item's per-scope content files in layer order (low→high).
function gatherLayers(dir, item, os, machine) {
  const layers = []
  for (const scope of layerOrder(os, machine)) {
    const content = readText(dir, `${REPO.ITEMS}/${scopeDir(scope)}/${item.key}`)
    if (content != null) layers.push({ scope, content })
  }
  return layers
}

// Produce the final content string for an item, or null if it isn't defined for
// this machine. Tree items are deferred (phase 1 handles json + text).
export function renderItem(dir, item, { os, machine, home, secrets }) {
  if (item.format === ITEM_FORMAT.TREE) {
    throw new Error(`tree items not yet supported: ${item.key}`)
  }
  const layers = gatherLayers(dir, item, os, machine)
  if (!layers.length) return null
  let out = resolveItem(item.format, layers)
  if (item.format === ITEM_FORMAT.JSON) out = JSON.stringify(out, null, 2) + '\n'
  out = renderTemplate(out, templateVars(os, home))
  out = substituteSecretRefs(out, secrets)
  return out
}

function writeAtomic(target, content) {
  fs.mkdirSync(dirname(target), { recursive: true })
  if (fs.existsSync(target)) fs.copyFileSync(target, target + '.bak') // one-deep backup
  const tmp = target + '.tmp'
  fs.writeFileSync(tmp, content, 'utf-8')
  fs.renameSync(tmp, target) // atomic on same volume
}

// Apply rendered content to disk. `lastChecksum` is what the agent last wrote for
// this target; it distinguishes "the hub changed" (safe to overwrite) from "the
// user edited this file locally" (drift — leave it, flag for resolution).
//   written  — target didn't exist, created it
//   clean    — on-disk already equals desired, no write
//   updated  — on-disk matched our last write, overwrote with new desired
//   drift    — on-disk differs from both desired and our last write; NOT touched
// `force: true` overwrites even a drifted file (used by "overwrite from hub").
export function applyItem(item, content, { os, home, lastChecksum = null, force = false }) {
  const target = resolveTarget(item.targetTemplate, templateVars(os, home))
  const desired = checksum(content)
  const onDisk = fs.existsSync(target) ? fs.readFileSync(target, 'utf-8') : null

  if (onDisk == null) {
    writeAtomic(target, content)
    return { key: item.key, target, status: 'written', checksum: desired }
  }
  const current = checksum(onDisk)
  if (current === desired) return { key: item.key, target, status: 'clean', checksum: desired }
  if (force || (lastChecksum && current === lastChecksum)) {
    writeAtomic(target, content)
    return { key: item.key, target, status: 'updated', checksum: desired }
  }
  return { key: item.key, target, status: 'drift', checksum: current }
}
