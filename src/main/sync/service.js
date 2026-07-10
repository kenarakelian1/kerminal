// High-level sync facade used by the IPC layer and tray. Wires identity + git
// transport + the SyncAgent + the vault into a small API. Degrades gracefully
// when sync isn't configured yet.

import { app } from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import { cloneOrPull, push, commitAll, readText, writeText } from './repo.js'
import { SyncAgent } from './agent.js'
import { renderItem, applyItem } from './applier.js'
import { resolveTarget, templateVars } from './paths.js'
import { enroll as vaultEnroll, revoke as vaultRevoke, loadSecrets } from './vault.js'
import { enumerateManifest, REPO } from '../../../shared/contract.js'
import * as identity from './identity.js'

export class SyncService {
  constructor() {
    this.agent = null
    this.dir = join(app.getPath('userData'), 'config-repo')
  }

  os() {
    if (process.platform === 'win32') return 'windows'
    if (process.platform === 'darwin') return 'macos'
    return 'linux'
  }
  home() { return app.getPath('home') }

  isConfigured() {
    const c = identity.loadConfig()
    return !!(c.repoUrl && c.machineName)
  }

  getConfig() {
    const c = identity.loadConfig()
    return { repoUrl: c.repoUrl || '', machineName: c.machineName || '', configured: this.isConfigured() }
  }

  auth() {
    const token = identity.getToken()
    // GitHub over HTTPS: PAT as password, any username.
    return () => ({ username: token || 'x-access-token', password: token || '' })
  }

  async pull() {
    const c = identity.loadConfig()
    await cloneOrPull(this.dir, { url: c.repoUrl, onAuth: this.auth() })
  }

  async pushSelf(message) {
    const c = identity.loadConfig()
    await commitAll(this.dir, { message })
    await push(this.dir, { url: c.repoUrl, onAuth: this.auth() })
  }

  // (Re)build and start the background agent. Safe to call repeatedly.
  async init() {
    if (!this.isConfigured()) return
    const sec = await identity.ensureIdentity()
    const c = identity.loadConfig()
    this.agent?.stop()
    this.agent = new SyncAgent({
      dir: this.dir,
      os: this.os(),
      machine: c.machineName,
      home: this.home(),
      identity: sec.identity,
      pull: () => this.pull()
    })
    this.agent.start()
  }

  async setConfig({ repoUrl, machineName, token }) {
    identity.saveConfig({ repoUrl, machineName })
    if (token) identity.setToken(token)
    await this.init()
    return this.getConfig()
  }

  getStatus() {
    if (!this.isConfigured()) return { configured: false, online: false, drift: [], managed: [], lastSync: null }
    return { configured: true, ...(this.agent?.status() ?? { online: false, drift: [], managed: [], lastSync: null }) }
  }

  async syncNow() {
    if (!this.agent) await this.init()
    if (!this.agent) return this.getStatus()
    // Wrap with `configured` so the renderer treats a fresh-sync result the same
    // as getStatus() (agent.syncOnce() alone omits it).
    return { configured: true, ...(await this.agent.syncOnce()) }
  }

  listMachines() {
    const regDir = join(this.dir, REPO.REGISTRY)
    if (!fs.existsSync(regDir)) return []
    return fs.readdirSync(regDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => { try { return JSON.parse(fs.readFileSync(join(regDir, f), 'utf-8')) } catch { return null } })
      .filter(Boolean)
  }

  // Register THIS machine's public key (bootstrapping / joining).
  async enrollSelf() {
    const sec = await identity.ensureIdentity()
    const c = identity.loadConfig()
    await vaultEnroll(this.dir, { pubkey: sec.recipient, name: c.machineName, os: this.os() }, sec.identity)
    await this.pushSelf(`enroll ${c.machineName}`)
    return this.listMachines()
  }

  async revoke(name) {
    const m = this.listMachines().find((x) => x.name === name)
    if (!m) return this.listMachines()
    const sec = await identity.ensureIdentity()
    await vaultRevoke(this.dir, { name, pubkey: m.pubkey }, sec.identity)
    await this.pushSelf(`revoke ${name}`)
    return this.listMachines()
  }

  // Resolve a drifted item: 'overwrite' writes the hub version over the local
  // edit; 'capture' promotes the local edit up into the base layer.
  async resolveDrift(key, choice) {
    const item = this._manifestItem(key)
    if (!item) return this.getStatus()
    const sec = await identity.ensureIdentity()

    if (choice === 'overwrite') {
      const secrets = await loadSecrets(this.dir, sec.identity)
      const content = renderItem(this.dir, item, {
        os: this.os(), machine: identity.loadConfig().machineName, home: this.home(), secrets
      })
      if (content != null) applyItem(item, content, { os: this.os(), home: this.home(), force: true })
    } else if (choice === 'capture') {
      const target = resolveTarget(item.targetTemplate, templateVars(this.os(), this.home()))
      const local = fs.readFileSync(target, 'utf-8')
      writeText(this.dir, `${REPO.ITEMS}/base/${item.key}`, local)
      await this.pushSelf(`capture ${item.key}`)
    }
    return this.syncNow()
  }

  _manifestItem(key) {
    const raw = readText(this.dir, REPO.MANIFEST)
    if (!raw) return null
    return enumerateManifest(JSON.parse(raw)).find((i) => i.key === key) || null
  }

  stop() { this.agent?.stop() }
}
