import { test, expect, beforeEach } from 'vitest'
import { vi } from 'vitest'

// Controllable electron + electron-updater doubles. `vi.hoisted` so the mock
// factories (hoisted above imports) can close over them.
const { appMock, autoUpdater, handlers } = vi.hoisted(() => {
  const handlers = {}
  return {
    handlers,
    appMock: { isPackaged: true },
    autoUpdater: {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      on: (event, cb) => { handlers[event] = cb },
      checkForUpdates: () => Promise.resolve(),
      quitAndInstall: () => {}
    }
  }
})

vi.mock('electron', () => ({ app: appMock }))
vi.mock('electron-updater', () => ({ default: { autoUpdater } }))

const { initAutoUpdate, checkForUpdates } = await import('./updater.js')

beforeEach(() => {
  appMock.isPackaged = true
  autoUpdater.checkForUpdates = () => Promise.resolve()
})

test('manual check returns an immediate "checking" ack without awaiting the update check', () => {
  // The real update check is still in flight (deferred, never resolved here).
  let released
  autoUpdater.checkForUpdates = () => new Promise((r) => { released = r })

  const res = checkForUpdates()

  // Must be the plain ack object *synchronously* — if it awaited the check, this
  // would be a still-pending Promise, and the renderer would render this ack
  // AFTER the terminal update-*available event, clobbering it ("stuck checking").
  expect(res).toEqual({ state: 'checking' })
  released?.()
})

test('a failing manual check reports the error via the status channel, not by hanging', async () => {
  const sent = []
  initAutoUpdate(() => ({ isDestroyed: () => false, webContents: { send: (ch, s) => sent.push([ch, s]) } }))
  autoUpdater.checkForUpdates = () => Promise.reject(new Error('network down'))

  const res = checkForUpdates()
  expect(res).toEqual({ state: 'checking' })

  await Promise.resolve()   // let the fire-and-forget .catch microtask run
  await Promise.resolve()
  expect(sent.at(-1)).toEqual(['update:status', { state: 'error', message: 'network down' }])
})

test('manual check in a non-packaged build returns an error immediately', () => {
  appMock.isPackaged = false
  expect(checkForUpdates()).toEqual({
    state: 'error',
    message: 'Updates are only available in the installed app.'
  })
})
