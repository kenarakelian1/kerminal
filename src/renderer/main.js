import { createTerminal } from './terminal.js'
import { initSettingsUI } from './settings-ui.js'
import { initSyncUI } from './sync-ui.js'
import { installFocusGuard } from './focus-guard.js'
import { initGuide } from './onboarding.js'
import { initUpdatesUI } from './updates-ui.js'

const api = window.kerminal

// Eat the click that refocuses the window so it can't accidentally hit a button.
installFocusGuard()

const host = document.getElementById('terminal-host')
const termCtx = createTerminal(host)

initSettingsUI(termCtx).catch((err) => {
  console.error('Failed to initialize settings UI:', err)
})

try { initSyncUI() } catch (err) { console.error('Failed to initialize sync UI:', err) }

initUpdatesUI().catch((err) => console.error('Failed to initialize updates UI:', err))

// Getting-started guide: auto-open on first run; always wire the reopen buttons.
api.settings.get()
  .then(({ settings }) => initGuide({ shouldAutoOpen: !settings.onboardingSeen }))
  .catch((err) => { console.error('Failed to init guide:', err); initGuide({ shouldAutoOpen: false }) })

// Keep focus in the terminal when clicking the empty viewport.
host.addEventListener('mousedown', () => termCtx.term.focus())
window.addEventListener('load', () => termCtx.term.focus())
