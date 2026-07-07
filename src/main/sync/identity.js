// Machine identity + sync configuration persistence (main process only).
// - Non-secret config (repo URL, machine name) -> sync-config.json (plaintext).
// - Secrets (age identity, git token) -> sync-secret.bin, encrypted at rest with
//   Electron safeStorage (OS keychain: Windows Credential Manager / libsecret).

import { app, safeStorage } from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import { newIdentity } from '../../../shared/age.js'

const configPath = () => join(app.getPath('userData'), 'sync-config.json')
const secretPath = () => join(app.getPath('userData'), 'sync-secret.bin')

export function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf-8')) } catch { return {} }
}

export function saveConfig(cfg) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2))
}

function loadSecret() {
  try {
    const buf = fs.readFileSync(secretPath())
    const json = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString('utf-8') // fallback when no OS keychain (e.g. headless Linux)
    return JSON.parse(json)
  } catch { return null }
}

function saveSecret(obj) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  const json = JSON.stringify(obj)
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(json)
    : Buffer.from(json, 'utf-8')
  fs.writeFileSync(secretPath(), data)
}

// Generate the age identity once on first run; persist and return it.
export async function ensureIdentity() {
  let s = loadSecret()
  if (!s || !s.identity) {
    const { identity, recipient } = await newIdentity()
    s = { ...(s || {}), identity, recipient }
    saveSecret(s)
  }
  return s // { identity, recipient, token? }
}

export function getIdentity() { return loadSecret()?.identity || null }
export function getRecipient() { return loadSecret()?.recipient || null }
export function getToken() { return loadSecret()?.token || null }

export function setToken(token) {
  const s = loadSecret() || {}
  saveSecret({ ...s, token })
}
