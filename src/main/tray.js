// System tray + launch-on-login, so background sync survives the window closing.

import { app, Tray, Menu, nativeImage } from 'electron'
import { join } from 'node:path'

let tray = null

function trayIcon() {
  // Try the branded icon; fall back to an empty image if not found (dev/packaged
  // paths differ — the tray still works without a custom glyph).
  for (const p of [
    join(__dirname, '../../build/icon.ico'),
    join(process.resourcesPath || '', 'build/icon.ico')
  ]) {
    try {
      const img = nativeImage.createFromPath(p)
      if (!img.isEmpty()) return img
    } catch { /* try next */ }
  }
  return nativeImage.createEmpty()
}

export function createTray({ onOpen, onSyncNow }) {
  if (tray) return tray
  try {
    tray = new Tray(trayIcon())
  } catch (err) {
    console.error('[kerminal] tray unavailable:', err)
    return null
  }
  tray.setToolTip('Kerminal')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Kerminal', click: onOpen },
    { label: 'Sync now', click: onSyncNow },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit() } }
  ]))
  tray.on('click', onOpen)
  return tray
}

// Windows/macOS: register at login. Linux is a no-op here (would need an
// autostart .desktop file); flagged for a later pass.
export function setLaunchOnLogin(enabled) {
  if (process.platform === 'linux') return
  app.setLoginItemSettings({ openAtLogin: enabled })
}
