// Secrets vault over the config repo. Secrets live as a single age ciphertext
// (`secrets.age`) encrypted to every enrolled machine's public key; the plaintext
// is a JSON object { NAME: value }. All crypto reuses shared/age.js — the repo
// only ever holds ciphertext (zero-knowledge). Operates on a checked-out repo
// working directory; committing/pushing is the caller's (agent's) job.

import fs from 'node:fs'
import { join, posix } from 'node:path'
import { REPO } from '../../../shared/contract.js'
import { encryptFor, decryptWith } from '../../../shared/age.js'
import { readText, writeText } from './repo.js'

export function readRecipients(dir) {
  const raw = readText(dir, REPO.RECIPIENTS)
  if (!raw) return []
  return raw.split('\n').map((s) => s.trim()).filter(Boolean)
}

function writeRecipients(dir, recipients) {
  writeText(dir, REPO.RECIPIENTS, recipients.join('\n') + '\n')
}

// Decrypt secrets.age with this machine's identity → { NAME: value }.
// Returns {} when no secrets file exists yet.
export async function loadSecrets(dir, identity) {
  const ct = readText(dir, REPO.SECRETS)
  if (!ct) return {}
  return JSON.parse(await decryptWith(identity, ct.trim()))
}

// Encrypt the secrets object to all recipients and write secrets.age.
export async function saveSecrets(dir, recipients, secrets) {
  if (!recipients.length) throw new Error('cannot encrypt secrets: no recipients')
  const ct = await encryptFor(recipients, JSON.stringify(secrets))
  writeText(dir, REPO.SECRETS, ct + '\n')
}

function writeRegistry(dir, { name, os, pubkey, lastSeen = null }) {
  writeText(
    dir,
    posix.join(REPO.REGISTRY, `${name}.json`),
    JSON.stringify({ name, os, pubkey, lastSeen }, null, 2) + '\n'
  )
}

function removeRegistry(dir, name) {
  const p = join(dir, REPO.REGISTRY, `${name}.json`)
  if (fs.existsSync(p)) fs.rmSync(p)
}

// Approve a machine: add its pubkey to recipients, record it in the registry,
// and re-encrypt existing secrets so the new machine can read them.
// `decryptIdentity` is an already-authorized identity used to read current
// secrets (unused when the vault is empty / first enrollment).
export async function enroll(dir, { pubkey, name, os }, decryptIdentity) {
  const recipients = readRecipients(dir)
  const secrets = recipients.length ? await loadSecrets(dir, decryptIdentity) : {}
  const next = recipients.includes(pubkey) ? recipients : [...recipients, pubkey]
  writeRecipients(dir, next)
  writeRegistry(dir, { name, os, pubkey })
  await saveSecrets(dir, next, secrets)
  return next
}

// Revoke a machine: drop its pubkey + registry entry and re-encrypt secrets to
// the remaining recipients. Pass `rotatedSecrets` to rotate values in the same
// step (recommended, since the revoked machine has already seen the old ones).
export async function revoke(dir, { name, pubkey }, decryptIdentity, rotatedSecrets = null) {
  const recipients = readRecipients(dir)
  const secrets = rotatedSecrets ?? (recipients.length ? await loadSecrets(dir, decryptIdentity) : {})
  const next = recipients.filter((r) => r !== pubkey)
  writeRecipients(dir, next)
  removeRegistry(dir, name)
  if (next.length) await saveSecrets(dir, next, secrets)
  return next
}
