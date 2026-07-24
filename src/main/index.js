import { app, BrowserWindow, ipcMain, shell, clipboard, nativeImage } from 'electron'
import { join, dirname } from 'path'
import { tmpdir } from 'os'
import { writeFileSync, mkdirSync, existsSync } from 'fs'
import * as pty from 'node-pty'
import {
  loadSettings, saveSettings, resolveTheme, PRESET_THEMES
} from './store.js'
import { registerSyncIpc } from './sync-ipc.js'
import { createTray, setLaunchOnLogin } from './tray.js'
import { initAutoUpdate, checkForUpdates, installUpdate } from './updater.js'
import { resolveDefaultShell } from './shell.js'
import { buildIntegration } from './shell-integration.js'

let mainWindow = null
let ptyProcess = null
let syncService = null
let trayActive = false

function defaultShell() {
  return resolveDefaultShell(process.platform, process.env, loadSettings())
}

function spawnPty() {
  if (ptyProcess) {
    try { ptyProcess.kill() } catch { /* already dead */ }
    ptyProcess = null
  }
  const shellPath = defaultShell()
  console.log('[kerminal] spawning PTY:', shellPath)

  // OSC 7 shell integration: inject an invisible prompt hook so the shell
  // reports its cwd, which the renderer shows in the titlebar. Best-effort —
  // any failure here must never stop the shell from spawning.
  let integ = { args: [], env: {}, files: [] }
  try {
    const intgDir = join(app.getPath('userData'), 'shell-integration')
    integ = buildIntegration(shellPath, process.platform, { tmpDir: intgDir, env: process.env })
    for (const f of integ.files) {
      mkdirSync(dirname(f.path), { recursive: true })
      writeFileSync(f.path, f.content)
    }
  } catch (err) {
    console.error('[kerminal] shell-integration setup failed (continuing without cwd):', err)
    integ = { args: [], env: {}, files: [] }
  }

  try {
    ptyProcess = pty.spawn(shellPath, integ.args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: app.getPath('home'),
      // integ.env must never set TERM — it is spread last and would clobber it.
      env: { ...process.env, TERM: 'xterm-256color', ...integ.env }
    })
    console.log('[kerminal] PTY spawned, pid=', ptyProcess.pid)
  } catch (err) {
    console.error('[kerminal] PTY spawn FAILED:', err)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pty:data',
        `\r\n\x1b[31m[kerminal] failed to start shell: ${err.message}\x1b[0m\r\n`)
    }
    return
  }

  ptyProcess.onData((data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pty:data', data)
    }
  })

  ptyProcess.onExit(({ exitCode }) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pty:exit', exitCode)
    }
  })
}

function createWindow() {
  const settings = loadSettings()

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 480,
    minHeight: 320,
    frame: false,                 // custom titlebar
    transparent: true,            // enable window-level transparency
    backgroundColor: '#00000000', // fully transparent base so opacity is driven by CSS
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  // Acrylic / blur behind the transparent window (Windows).
  if (settings.backgroundBlur && typeof mainWindow.setBackgroundMaterial === 'function') {
    try { mainWindow.setBackgroundMaterial('acrylic') } catch { /* unsupported build */ }
  }

  mainWindow.once('ready-to-show', () => mainWindow.show())

  // Surface renderer console + errors in the main process log for diagnostics.
  mainWindow.webContents.on('console-message', (_e, level, message) => {
    console.log(`[renderer:${level}] ${message}`)
  })
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[kerminal] renderer gone:', details)
  })
  // DevTools available on demand via F12.
  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') mainWindow.webContents.toggleDevTools()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // When sync is configured, closing the window hides to tray so the background
  // agent keeps running. "Quit" from the tray sets app.isQuitting and exits.
  mainWindow.on('close', (e) => {
    if (!app.isQuitting && trayActive && syncService?.isConfigured()) {
      e.preventDefault()
      mainWindow.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    if (ptyProcess) { try { ptyProcess.kill() } catch { /* noop */ } ptyProcess = null }
  })
}

// ---------------------------------------------------------------------------
// IPC: PTY
// ---------------------------------------------------------------------------
ipcMain.on('pty:start', () => spawnPty())
ipcMain.on('pty:input', (_e, data) => { if (ptyProcess) ptyProcess.write(data) })
ipcMain.on('pty:resize', (_e, { cols, rows }) => {
  if (ptyProcess && cols > 0 && rows > 0) {
    try { ptyProcess.resize(cols, rows) } catch { /* race on teardown */ }
  }
})

// ---------------------------------------------------------------------------
// IPC: links & clipboard
// ---------------------------------------------------------------------------
ipcMain.on('open-external', (_e, url) => {
  if (/^(https?|mailto|file):/i.test(url)) shell.openExternal(url)
})

ipcMain.handle('clipboard:read-text', () => clipboard.readText())
ipcMain.on('clipboard:write-text', (_e, text) => clipboard.writeText(text))

// Returns an image from the clipboard saved to a temp file, plus a data URL
// for inline preview. Used for paste-image-into-terminal (AI coding workflow).
ipcMain.handle('clipboard:read-image', () => {
  const img = clipboard.readImage()
  if (img.isEmpty()) return null
  const dir = join(tmpdir(), 'kerminal-images')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const stamp = `paste-${process.hrtime.bigint()}.png`
  const filePath = join(dir, stamp)
  writeFileSync(filePath, img.toPNG())
  return { path: filePath, dataUrl: img.toDataURL() }
})

// Copy an image (data URL) out to the system clipboard.
ipcMain.on('clipboard:write-image', (_e, dataUrl) => {
  const img = nativeImage.createFromDataURL(dataUrl)
  if (!img.isEmpty()) clipboard.writeImage(img)
})

// ---------------------------------------------------------------------------
// IPC: settings & theming
// ---------------------------------------------------------------------------
ipcMain.handle('settings:get', () => {
  const settings = loadSettings()
  return {
    settings,
    theme: resolveTheme(settings),
    presets: Object.fromEntries(
      Object.entries(PRESET_THEMES).map(([id, t]) => [id, { id, name: t.name }])
    )
  }
})

ipcMain.handle('settings:save', (_e, settings) => {
  saveSettings(settings)
  // Apply blur material live.
  if (mainWindow && typeof mainWindow.setBackgroundMaterial === 'function') {
    try {
      mainWindow.setBackgroundMaterial(settings.backgroundBlur ? 'acrylic' : 'none')
    } catch { /* unsupported */ }
  }
  return { settings, theme: resolveTheme(settings) }
})

ipcMain.handle('settings:reset', () => {
  saveSettings({})
  const settings = loadSettings()
  return { settings, theme: resolveTheme(settings) }
})

// Mark the first-run guide as seen. Read-modify-write so it only touches the one
// flag and never clobbers concurrent settings edits from the settings drawer.
ipcMain.handle('guide:mark-seen', () => {
  const settings = loadSettings()
  settings.onboardingSeen = true
  saveSettings(settings)
  return true
})

// ---------------------------------------------------------------------------
// IPC: auto-update
// ---------------------------------------------------------------------------
ipcMain.handle('app:version', () => app.getVersion())
ipcMain.handle('update:check', () => checkForUpdates())
ipcMain.on('update:install', () => installUpdate())

// ---------------------------------------------------------------------------
// IPC: window controls
// ---------------------------------------------------------------------------
ipcMain.on('window:minimize', () => mainWindow?.minimize())
ipcMain.on('window:toggle-maximize', () => {
  if (!mainWindow) return
  mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()
})
ipcMain.on('window:close', () => mainWindow?.close())

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
function showWindow() {
  if (!mainWindow) return createWindow()
  mainWindow.show()
  mainWindow.focus()
}

app.whenReady().then(() => {
  createWindow()

  // Settings sync: register IPC, start the background agent, add a tray icon.
  syncService = registerSyncIpc()
  syncService.init().catch((err) => console.error('[kerminal] sync init failed:', err))
  // Tray/login setup is best-effort: some Linux setups can't create a Tray, and
  // that must never block auto-update from initializing below.
  try {
    const tray = createTray({ onOpen: showWindow, onSyncNow: () => syncService.syncNow().catch(() => {}) })
    trayActive = !!tray
    // Auto-start at login only when sync is configured (there's a background agent
    // to run). This also clears the login item if sync was later unconfigured.
    setLaunchOnLogin(syncService.isConfigured())
  } catch (err) {
    console.error('[kerminal] tray/login setup failed (continuing without tray):', err)
  }

  // Auto-update: background check on launch (packaged builds only), plus manual
  // check via the About panel. Status is pushed to the window as it changes.
  initAutoUpdate(() => mainWindow)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
    else showWindow()
  })
})

app.on('before-quit', () => { app.isQuitting = true; syncService?.stop() })

app.on('window-all-closed', () => {
  // When sync is configured the window hides to tray instead of closing, so this
  // only fires in the unconfigured case — then quitting is correct.
  if (process.platform !== 'darwin') app.quit()
})
