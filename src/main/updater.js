// Auto-update via electron-updater (GitHub provider). Active only in packaged
// builds; every autoUpdater event is normalized (see update-status.js) and
// forwarded to the renderer as one status object. Errors are surfaced, not fatal.
import electronUpdater from 'electron-updater'
import { app } from 'electron'
import { toStatus } from './update-status.js'

const { autoUpdater } = electronUpdater

let send = () => {}

// getWindow() -> the BrowserWindow to notify (may be null during teardown).
export function initAutoUpdate(getWindow) {
  send = (status) => {
    const win = getWindow?.()
    if (win && !win.isDestroyed()) win.webContents.send('update:status', status)
  }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => send(toStatus('checking-for-update')))
  autoUpdater.on('update-available', (info) => send(toStatus('update-available', info)))
  autoUpdater.on('update-not-available', (info) => send(toStatus('update-not-available', info)))
  autoUpdater.on('download-progress', (p) => send(toStatus('download-progress', p)))
  autoUpdater.on('update-downloaded', (info) => send(toStatus('update-downloaded', info)))
  autoUpdater.on('error', (err) => send(toStatus('error', err)))

  // Background check on launch (packaged only). autoDownload handles the rest;
  // the renderer's banner is raised on 'update-downloaded'.
  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch((err) => send(toStatus('error', err)))
  }
}

// Manual "Check for updates" from the About panel. Returns an immediate status;
// further progress (and the terminal available/not-available/error) arrives via
// the 'update:status' events wired above.
//
// Do NOT await autoUpdater.checkForUpdates(): the terminal update-available /
// update-not-available event fires *during* that call, so awaiting it and then
// returning 'checking' makes the renderer render this stale ack last — clobbering
// the real result and leaving the panel stuck on "Checking for updates…". Fire it
// and let the events drive the UI, exactly like the launch check above.
export function checkForUpdates() {
  if (!app.isPackaged) {
    return { state: 'error', message: 'Updates are only available in the installed app.' }
  }
  autoUpdater.checkForUpdates().catch((err) => send(toStatus('error', err)))
  return { state: 'checking' }
}

export function installUpdate() {
  if (app.isPackaged) autoUpdater.quitAndInstall()
}
