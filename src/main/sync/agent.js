// The sync agent: pulls the config repo, merges/renders/injects each managed
// item, and applies it to disk — on launch, then on an interval. Network access
// (pull) is injected so the orchestration is testable without a remote. Offline
// pulls keep the last-known-good state and just pause updates.

import { enumerateManifest, REPO } from '../../../shared/contract.js'
import { readText } from './repo.js'
import { loadSecrets } from './vault.js'
import { renderItem, applyItem } from './applier.js'
import { resolveTarget, templateVars } from './paths.js'

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000

export class SyncAgent {
  // deps: { dir, os, machine, home, identity, pull(dir), intervalMs?, now? }
  constructor(deps) {
    this.dir = deps.dir
    this.os = deps.os
    this.machine = deps.machine
    this.home = deps.home
    this.identity = deps.identity
    this.pull = deps.pull
    this.intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS
    this.now = deps.now ?? (() => Date.now())
    this._checksums = new Map() // item.key -> last written checksum
    this._status = { lastSync: null, online: false, drift: [], managed: [] }
    this._timer = null
  }

  status() {
    return this._status
  }

  async syncOnce() {
    try {
      await this.pull(this.dir)
    } catch {
      // Unreachable remote: keep last-known-good on disk, just mark offline.
      this._status = { ...this._status, online: false }
      return this._status
    }

    const manifestRaw = readText(this.dir, REPO.MANIFEST)
    const items = manifestRaw ? enumerateManifest(JSON.parse(manifestRaw)) : []
    const secrets = await loadSecrets(this.dir, this.identity)

    const drift = []
    const managed = []
    for (const item of items) {
      // Resolve the target up front so not-defined/error rows can still show it.
      const target = resolveTarget(item.targetTemplate, templateVars(this.os, this.home))
      try {
        const content = renderItem(this.dir, item, {
          os: this.os, machine: this.machine, home: this.home, secrets
        })
        if (content == null) {
          managed.push({ key: item.key, target, state: 'not-defined' }) // no layer here
          continue
        }
        const res = applyItem(item, content, {
          os: this.os, home: this.home, lastChecksum: this._checksums.get(item.key) ?? null
        })
        if (res.status === 'drift') {
          drift.push({ key: item.key, target: res.target })
          managed.push({ key: item.key, target: res.target, state: 'drift' })
        } else {
          this._checksums.set(item.key, res.checksum)
          managed.push({ key: item.key, target: res.target, state: 'synced' })
        }
      } catch (err) {
        // One bad item (e.g. missing secret) must not abort the whole sync.
        managed.push({ key: item.key, target, state: 'error', message: String(err?.message || err) })
      }
    }

    this._status = { lastSync: this.now(), online: true, drift, managed }
    return this._status
  }

  start() {
    this.syncOnce().catch(() => {})
    this._timer = setInterval(() => this.syncOnce().catch(() => {}), this.intervalMs)
    return this
  }

  stop() {
    if (this._timer) clearInterval(this._timer)
    this._timer = null
  }
}
