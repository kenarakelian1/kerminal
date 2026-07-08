// Pure mapping from an electron-updater event (+ payload) to the single status
// object the renderer renders. No electron imports, so it is unit-testable.
export function toStatus(event, payload = {}) {
  switch (event) {
    case 'checking-for-update':  return { state: 'checking' }
    case 'update-available':     return { state: 'available', version: payload?.version }
    case 'update-not-available': return { state: 'not-available', version: payload?.version }
    case 'download-progress':    return { state: 'downloading', percent: Math.round(payload?.percent || 0) }
    case 'update-downloaded':    return { state: 'downloaded', version: payload?.version }
    case 'error':                return { state: 'error', message: normalizeError(payload) }
    default:                     return { state: 'idle' }
  }
}

function normalizeError(payload) {
  if (!payload) return 'Update error'
  if (typeof payload === 'string') return payload
  return payload.message || String(payload)
}
