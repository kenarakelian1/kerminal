// Minimal carousel index state machine. Pure and DOM-free so the guide's
// navigation logic can be unit tested without a browser.
export function createCarousel(count) {
  let i = 0
  const clamp = (n) => Math.max(0, Math.min(count - 1, n))
  return {
    get index() { return i },
    get count() { return count },
    get isFirst() { return i === 0 },
    get isLast() { return i === count - 1 },
    next() { i = clamp(i + 1); return i },
    prev() { i = clamp(i - 1); return i },
    goto(n) { i = clamp(n); return i }
  }
}
