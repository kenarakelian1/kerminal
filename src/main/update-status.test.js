import { describe, it, expect } from 'vitest'
import { toStatus } from './update-status.js'

describe('toStatus', () => {
  it('maps the lifecycle events to states', () => {
    expect(toStatus('checking-for-update').state).toBe('checking')
    expect(toStatus('update-available', { version: '0.3.0' })).toEqual({ state: 'available', version: '0.3.0' })
    expect(toStatus('update-not-available', { version: '0.2.1' })).toEqual({ state: 'not-available', version: '0.2.1' })
    expect(toStatus('update-downloaded', { version: '0.3.0' })).toEqual({ state: 'downloaded', version: '0.3.0' })
  })

  it('rounds download progress percent', () => {
    expect(toStatus('download-progress', { percent: 42.7 })).toEqual({ state: 'downloading', percent: 43 })
    expect(toStatus('download-progress', {})).toEqual({ state: 'downloading', percent: 0 })
  })

  it('normalizes errors from Error, string, or nothing', () => {
    expect(toStatus('error', new Error('boom')).message).toBe('boom')
    expect(toStatus('error', 'offline').message).toBe('offline')
    expect(toStatus('error', null).message).toBe('Update error')
  })

  it('falls back to idle for unknown events', () => {
    expect(toStatus('who-knows').state).toBe('idle')
  })
})
