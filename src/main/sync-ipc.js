// IPC bridge between the renderer control panel and the SyncService.
// Errors are returned as { error } rather than thrown across the IPC boundary.

import { ipcMain } from 'electron'
import { SyncService } from './sync/service.js'
import { getRecipient } from './sync/identity.js'
import { setLaunchOnLogin } from './tray.js'

export function registerSyncIpc() {
  const service = new SyncService()

  const guard = (fn) => async (_e, arg) => {
    try { return await fn(arg) } catch (err) { return { error: String(err?.message || err) } }
  }

  ipcMain.handle('sync:get-status', guard(() => service.getStatus()))
  ipcMain.handle('sync:get-config', guard(() => service.getConfig()))
  ipcMain.handle('sync:set-config', guard(async (cfg) => {
    const res = await service.setConfig(cfg)
    setLaunchOnLogin(service.isConfigured()) // enable auto-start once configured
    return res
  }))
  ipcMain.handle('sync:now', guard(() => service.syncNow()))
  ipcMain.handle('sync:machines', guard(() => service.listMachines()))
  ipcMain.handle('sync:enroll-self', guard(() => service.enrollSelf()))
  ipcMain.handle('sync:revoke', guard((name) => service.revoke(name)))
  ipcMain.handle('sync:resolve-drift', guard(({ key, choice }) => service.resolveDrift(key, choice)))
  ipcMain.handle('sync:pubkey', guard(() => getRecipient()))

  return service
}
