import { describe, it, expect } from 'vitest'
import { createCarousel } from './carousel.js'

describe('createCarousel', () => {
  it('starts at the first slide', () => {
    const c = createCarousel(5)
    expect(c.index).toBe(0)
    expect(c.isFirst).toBe(true)
    expect(c.isLast).toBe(false)
  })

  it('advances and reports the last slide', () => {
    const c = createCarousel(3)
    expect(c.next()).toBe(1)
    expect(c.next()).toBe(2)
    expect(c.isLast).toBe(true)
  })

  it('clamps at both ends', () => {
    const c = createCarousel(3)
    expect(c.prev()).toBe(0)       // already first
    c.next(); c.next(); c.next()   // past the end
    expect(c.index).toBe(2)
    expect(c.isLast).toBe(true)
  })

  it('goto jumps and clamps out-of-range targets', () => {
    const c = createCarousel(4)
    expect(c.goto(2)).toBe(2)
    expect(c.goto(99)).toBe(3)
    expect(c.goto(-5)).toBe(0)
  })
})
