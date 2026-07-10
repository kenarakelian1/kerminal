export const SCOPES = { BASE: 'base', OS_WINDOWS: 'os:windows', OS_MACOS: 'os:macos', OS_LINUX: 'os:linux' }
export const ITEM_FORMAT = { JSON: 'json', TEXT: 'text', TREE: 'tree' }

// Layout of the config Git repo (the "hub"): git transport replaces the old
// HTTP API + Postgres schema. Paths are relative to the repo root.
export const REPO = {
  RECIPIENTS: 'recipients.txt', // one age public key per line
  REGISTRY: 'registry',         // registry/<name>.json  ({ name, os, pubkey, lastSeen })
  SECRETS: 'secrets.age',       // encryptFor(recipients, { NAME: value })
  ITEMS: 'items',               // items/<scopeDir>/<tool>/<path>
  MANIFEST: 'manifest.json'     // [{ key, format, targetTemplate }]
}

export function osScope(os) {
  if (os !== 'windows' && os !== 'macos' && os !== 'linux') throw new Error(`unsupported os: ${os}`)
  return `os:${os}`
}

export function machineScope(name) {
  return `machine:${name}`
}

export function layerOrder(os, machine) {
  return [SCOPES.BASE, osScope(os), machineScope(machine)]
}

// Map a scope to its on-disk directory name under items/.
// Colons are illegal in paths on Windows, so `os:windows` -> `os-windows`,
// `machine:thinkpad` -> `machine-thinkpad`, `base` -> `base`.
export function scopeDir(scope) {
  return scope.replace(':', '-')
}

// Parse manifest.json content into a validated list of managed items.
export function enumerateManifest(manifest) {
  const items = Array.isArray(manifest) ? manifest : manifest?.items
  if (!Array.isArray(items)) throw new Error('manifest must be an array of items')
  return items.map((it) => {
    if (!it || typeof it.key !== 'string' || !it.key) {
      throw new Error('manifest item requires a string key')
    }
    if (!Object.values(ITEM_FORMAT).includes(it.format)) {
      throw new Error(`manifest item ${it.key}: invalid format ${it.format}`)
    }
    if (typeof it.targetTemplate !== 'string' || !it.targetTemplate) {
      throw new Error(`manifest item ${it.key}: targetTemplate required`)
    }
    return { key: it.key, format: it.format, targetTemplate: it.targetTemplate }
  })
}
