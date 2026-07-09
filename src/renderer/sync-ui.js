import { toast } from './terminal.js'

const api = window.kerminal

export function initSyncUI() {
  const panel = document.getElementById('sync-panel')
  const close = () => panel.classList.add('hidden')
  const open = async () => { panel.classList.remove('hidden'); await refresh() }

  document.getElementById('btn-sync').addEventListener('click', () =>
    panel.classList.contains('hidden') ? open() : close())
  document.getElementById('btn-close-sync').addEventListener('click', close)
  document.getElementById('btn-sync-save').addEventListener('click', save)
  document.getElementById('btn-sync-now').addEventListener('click', syncNow)
  document.getElementById('btn-enroll').addEventListener('click', enrollSelf)
}

async function refresh() {
  const cfg = await api.sync.getConfig()
  if (!cfg.error) {
    document.getElementById('sync-repo').value = cfg.repoUrl || ''
    document.getElementById('sync-machine').value = cfg.machineName || ''
  }
  renderStatus(await api.sync.getStatus())
  const pk = await api.sync.pubkey()
  document.getElementById('sync-pubkey').textContent = pk && !pk.error ? pk : '—'
  await refreshMachines()
}

const GLYPH = { synced: '✓', drift: '⚠', 'not-defined': '–', error: '✕' }

function renderStatus(s) {
  const el = document.getElementById('sync-status')
  if (!s || s.error) { el.textContent = 'Error: ' + (s?.error || 'unknown'); renderManaged(null); return }
  if (!s.configured) { el.textContent = 'Not configured — add a repo below.'; renderManaged(null); return }
  const when = s.lastSync ? new Date(s.lastSync).toLocaleTimeString() : 'never'
  el.textContent = `${s.online ? '● Online' : '○ Offline'} · last sync ${when}`
  renderManaged(s)
}

function renderManaged(s) {
  const el = document.getElementById('sync-managed')
  el.replaceChildren()
  const items = s && Array.isArray(s.managed) ? s.managed : []
  if (!items.length) {
    el.textContent = s && s.configured
      ? 'Nothing managed yet — add items to your config repo manifest, then Sync now.'
      : '—'
    return
  }
  for (const m of items) {
    const row = document.createElement('div')
    row.className = 'managed-row state-' + m.state

    const glyph = document.createElement('span')
    glyph.className = 'managed-glyph'
    glyph.textContent = GLYPH[m.state] || '•'

    const info = document.createElement('div')
    info.className = 'managed-info'
    const key = document.createElement('span')
    key.className = 'managed-key'
    key.textContent = m.key
    const sub = document.createElement('span')
    sub.className = 'managed-target'
    sub.textContent = m.state === 'not-defined' ? 'not for this machine'
      : m.state === 'error' ? (m.message || 'error')
        : m.target
    info.append(key, sub)

    row.append(glyph, info)
    if (m.state === 'drift') {
      row.append(
        ghost('Overwrite', async () => renderStatus(await api.sync.resolveDrift(m.key, 'overwrite'))),
        ghost('Capture', async () => renderStatus(await api.sync.resolveDrift(m.key, 'capture')))
      )
    }
    el.appendChild(row)
  }
}

async function refreshMachines() {
  const list = await api.sync.machines()
  const el = document.getElementById('sync-machines')
  el.innerHTML = ''
  const machines = Array.isArray(list) ? list : []
  for (const m of machines) {
    const row = document.createElement('div')
    row.className = 'machine-row'
    const label = document.createElement('span')
    label.textContent = m.name + ' '
    const osEm = document.createElement('em')
    osEm.textContent = m.os
    label.appendChild(osEm)
    row.append(label, ghost('Revoke', async () => { await api.sync.revoke(m.name); await refreshMachines() }))
    el.appendChild(row)
  }
  if (!machines.length) el.textContent = 'No machines enrolled yet.'
}

async function save() {
  const repoUrl = document.getElementById('sync-repo').value.trim()
  const machineName = document.getElementById('sync-machine').value.trim()
  const token = document.getElementById('sync-token').value.trim()
  if (!repoUrl || !machineName) { toast('Repo URL and machine name are required'); return }
  const res = await api.sync.setConfig({ repoUrl, machineName, token })
  toast(res?.error ? 'Sync error: ' + res.error : 'Sync connected')
  await refresh()
}

async function syncNow() {
  const s = await api.sync.now()
  renderStatus(s)
  toast(s?.error ? 'Sync failed: ' + s.error : 'Synced')
}

async function enrollSelf() {
  const r = await api.sync.enrollSelf()
  if (r?.error) toast('Enroll failed: ' + r.error)
  else { toast('Machine enrolled'); await refreshMachines() }
}

function ghost(text, onClick) {
  const b = document.createElement('button')
  b.className = 'ghost'
  b.textContent = text
  b.addEventListener('click', onClick)
  return b
}
