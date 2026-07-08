import { describe, it, expect } from 'vitest'
import { createFocusGuard } from './focus-guard.js'

describe('createFocusGuard', () => {
  it('does not swallow clicks while the window stays focused', () => {
    const g = createFocusGuard()
    expect(g.onMouseDown()).toBe(false)
    expect(g.onClickOrUp()).toBe(false)
  })

  it('swallows the first mousedown + trailing click after a blur', () => {
    const g = createFocusGuard()
    g.onBlur()
    expect(g.onMouseDown()).toBe(true)   // focusing press eaten
    expect(g.onClickOrUp()).toBe(true)    // its click eaten too
    g.endSequence()
    // Next interaction is the user's real one — must pass through.
    expect(g.onMouseDown()).toBe(false)
    expect(g.onClickOrUp()).toBe(false)
  })

  it('only eats one press per blur', () => {
    const g = createFocusGuard()
    g.onBlur()
    g.onMouseDown()
    g.onClickOrUp()
    g.endSequence()
    // A second blur re-arms; a lone blur without a re-blur does not.
    expect(g.onMouseDown()).toBe(false)
    g.onBlur()
    expect(g.onMouseDown()).toBe(true)
    g.endSequence()
  })

  it('a trailing click without a swallowed mousedown is not eaten', () => {
    const g = createFocusGuard()
    g.onBlur()
    // e.g. focus returned via keyboard; the click handler still fires but there
    // was no swallowed mousedown, so it must pass through.
    expect(g.onClickOrUp()).toBe(false)
  })
})
