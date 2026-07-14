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

// Settings are loaded BEFORE the terminal is constructed. xterm measures its cell
// from the font at construction and FitAddon derives cols/rows from that cell, so
// constructing with placeholder metrics and applying the user's font afterwards
// leaves the grid sized for the wrong cell. Nothing re-fits it — the host's own
// size never changed, so the ResizeObserver never fires — and the terminal
// overflows the window until a manual resize.
async function boot() {
  let state = null
  try {
    state = await api.settings.get()
  } catch (err) {
    console.error('Failed to load settings; falling back to xterm defaults:', err)
  }

  const termCtx = createTerminal(host, state?.settings)

  // Keep focus in the terminal when clicking the empty viewport.
  host.addEventListener('mousedown', () => termCtx.term.focus())
  termCtx.term.focus()

  initSettingsUI(termCtx, state).catch((err) => {
    console.error('Failed to initialize settings UI:', err)
  })

  try { initSyncUI() } catch (err) { console.error('Failed to initialize sync UI:', err) }

  initUpdatesUI().catch((err) => console.error('Failed to initialize updates UI:', err))

  // Getting-started guide: auto-open on first run; always wire the reopen buttons.
  // On a failed settings load, don't guess — leave it closed.
  initGuide({ shouldAutoOpen: state ? !state.settings.onboardingSeen : false })
}

boot().catch((err) => console.error('Kerminal failed to start:', err))
