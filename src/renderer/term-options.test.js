import { describe, it, expect } from 'vitest'
import { termOptions } from './term-options.js'

// Regression context: the terminal used to be constructed with placeholder
// metrics (Cascadia Code / 14px / 1.2) and fitted on the next frame, while the
// user's real settings arrived later over IPC and were applied without a refit.
// cols/rows stayed sized for the 14px cell but rendered with the user's larger
// cell, so the grid overflowed the window until a manual resize.
describe('termOptions', () => {
  it('derives every option from the persisted settings', () => {
    const settings = {
      fontFamily: 'Consolas',
      fontSize: 16,
      lineHeight: 1.15,
      cursorStyle: 'bar',
      cursorBlink: true,
      scrollback: 5000
    }
    expect(termOptions(settings)).toEqual(settings)
  })

  it('never substitutes a font metric of its own', () => {
    const o = termOptions({ fontFamily: 'Consolas', fontSize: 16, lineHeight: 1.15 })
    expect(o.fontSize).toBe(16)
    expect(o.lineHeight).toBe(1.15)
    expect(o.fontFamily).toBe('Consolas')
  })

  it('ignores settings that are not xterm options', () => {
    const o = termOptions({ fontSize: 16, themeId: 'tokyo-night', opacity: 0.77 })
    expect(o).toEqual({ fontSize: 16 })
  })

  // Absent metrics must be omitted, not forwarded as undefined: xterm would
  // measure a NaN cell and FitAddon would derive a nonsense cols/rows from it.
  it('omits absent settings so xterm keeps its own defaults', () => {
    expect(termOptions({ fontSize: 16, lineHeight: null })).toEqual({ fontSize: 16 })
    expect(termOptions({})).toEqual({})
    expect(termOptions(undefined)).toEqual({})
  })

  it('keeps falsy-but-valid values', () => {
    expect(termOptions({ cursorBlink: false, scrollback: 0 }))
      .toEqual({ cursorBlink: false, scrollback: 0 })
  })
})
