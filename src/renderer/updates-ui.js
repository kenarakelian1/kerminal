// Auto-update UI: the "update ready" banner and the Settings > About panel.
// It renders whatever status object the main process pushes (see update-status.js
// for the shape) — no update logic lives here.
const api = window.kerminal

export async function initUpdatesUI() {
  const banner = document.getElementById('update-banner')
  const bannerMsg = document.getElementById('update-banner-msg')
  const statusText = document.getElementById('update-status-text')
  if (!banner) return

  // Current version in the About panel.
  try {
    const v = await api.updates.getVersion()
    if (v) document.getElementById('app-version').textContent = 'v' + v
  } catch { /* leave the placeholder */ }

  const render = (s) => {
    statusText.textContent = describe(s)
    if (s.state === 'downloaded') {
      bannerMsg.textContent = `Kerminal ${s.version ? 'v' + s.version : 'update'} is ready.`
      banner.classList.remove('hidden')
    }
  }

  api.updates.onStatus(render)

  document.getElementById('btn-check-update').addEventListener('click', async () => {
    statusText.textContent = 'Checking for updates…'
    render(await api.updates.check())
  })
  document.getElementById('update-restart').addEventListener('click', () => api.updates.install())
  document.getElementById('update-dismiss').addEventListener('click', () => banner.classList.add('hidden'))
}

function describe(s) {
  switch (s?.state) {
    case 'checking': return 'Checking for updates…'
    case 'available': return `Downloading ${s.version ? 'v' + s.version : 'update'}…`
    case 'downloading': return `Downloading… ${s.percent ?? 0}%`
    case 'downloaded': return `v${s.version} downloaded — restart to install.`
    case 'not-available': return 'You’re up to date.'
    case 'error': return `Update error: ${s.message || 'unknown'}`
    default: return ''
  }
}
