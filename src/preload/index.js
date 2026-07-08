import { contextBridge, ipcRenderer } from 'electron'

// Everything the renderer is allowed to touch is funnelled through this
// explicit, minimal surface. No direct node/electron access in the renderer.
contextBridge.exposeInMainWorld('kerminal', {
  pty: {
    start: () => ipcRenderer.send('pty:start'),
    write: (data) => ipcRenderer.send('pty:input', data),
    resize: (cols, rows) => ipcRenderer.send('pty:resize', { cols, rows }),
    onData: (cb) => {
      const handler = (_e, data) => cb(data)
      ipcRenderer.on('pty:data', handler)
      return () => ipcRenderer.removeListener('pty:data', handler)
    },
    onExit: (cb) => {
      const handler = (_e, code) => cb(code)
      ipcRenderer.on('pty:exit', handler)
      return () => ipcRenderer.removeListener('pty:exit', handler)
    }
  },

  links: {
    open: (url) => ipcRenderer.send('open-external', url)
  },

  clipboard: {
    readText: () => ipcRenderer.invoke('clipboard:read-text'),
    writeText: (text) => ipcRenderer.send('clipboard:write-text', text),
    readImage: () => ipcRenderer.invoke('clipboard:read-image'),
    writeImage: (dataUrl) => ipcRenderer.send('clipboard:write-image', dataUrl)
  },

  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings) => ipcRenderer.invoke('settings:save', settings),
    reset: () => ipcRenderer.invoke('settings:reset')
  },

  guide: {
    markSeen: () => ipcRenderer.invoke('guide:mark-seen')
  },

  updates: {
    getVersion: () => ipcRenderer.invoke('app:version'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.send('update:install'),
    onStatus: (cb) => {
      const handler = (_e, status) => cb(status)
      ipcRenderer.on('update:status', handler)
      return () => ipcRenderer.removeListener('update:status', handler)
    }
  },

  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close')
  },

  sync: {
    getStatus: () => ipcRenderer.invoke('sync:get-status'),
    getConfig: () => ipcRenderer.invoke('sync:get-config'),
    setConfig: (cfg) => ipcRenderer.invoke('sync:set-config', cfg),
    now: () => ipcRenderer.invoke('sync:now'),
    machines: () => ipcRenderer.invoke('sync:machines'),
    enrollSelf: () => ipcRenderer.invoke('sync:enroll-self'),
    revoke: (name) => ipcRenderer.invoke('sync:revoke', name),
    resolveDrift: (key, choice) => ipcRenderer.invoke('sync:resolve-drift', { key, choice }),
    pubkey: () => ipcRenderer.invoke('sync:pubkey')
  }
})
