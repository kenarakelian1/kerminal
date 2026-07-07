import { createTerminal } from './terminal.js'
import { initSettingsUI } from './settings-ui.js'
import { initSyncUI } from './sync-ui.js'

const host = document.getElementById('terminal-host')
const termCtx = createTerminal(host)

initSettingsUI(termCtx).catch((err) => {
  console.error('Failed to initialize settings UI:', err)
})

try { initSyncUI() } catch (err) { console.error('Failed to initialize sync UI:', err) }

// Keep focus in the terminal when clicking the empty viewport.
host.addEventListener('mousedown', () => termCtx.term.focus())
window.addEventListener('load', () => termCtx.term.focus())
