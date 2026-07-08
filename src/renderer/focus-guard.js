// Swallow the first click after the window regains focus, so clicking the app to
// focus it doesn't also activate whatever sits under the pointer (a titlebar
// button, a link, a terminal action). Standard "click-through" protection.
//
// The state machine is kept pure and DOM-free so it can be unit tested; the
// install function is the only part that touches window/document.

// armed      — window lost focus; the next click sequence should be eaten
// eatingClick — a mousedown was swallowed, so eat its trailing click/mouseup too
export function createFocusGuard() {
  let armed = false
  let eatingClick = false
  return {
    onBlur() { armed = true },
    // First pointer-down after a blur: swallow it and arm the trailing events.
    onMouseDown() {
      if (!armed) return false
      armed = false
      eatingClick = true
      return true
    },
    // The mouseup/click that complete the swallowed press.
    onClickOrUp() {
      if (!eatingClick) return false
      return true
    },
    // Call once the whole press sequence is consumed.
    endSequence() { eatingClick = false },
    // Exposed for tests/inspection.
    get state() { return { armed, eatingClick } }
  }
}

export function installFocusGuard(win = window, doc = document) {
  const guard = createFocusGuard()
  win.addEventListener('blur', () => guard.onBlur())

  doc.addEventListener('mousedown', (e) => {
    if (guard.onMouseDown()) { e.preventDefault(); e.stopPropagation() }
  }, true) // capture, so it never reaches buttons/links/xterm

  const eatTrailing = (e) => {
    if (guard.onClickOrUp()) { e.preventDefault(); e.stopPropagation() }
  }
  doc.addEventListener('mouseup', eatTrailing, true)
  doc.addEventListener('click', (e) => {
    if (guard.onClickOrUp()) { e.preventDefault(); e.stopPropagation() }
    guard.endSequence() // click is the last event of the press; reset here
  }, true)

  return guard
}
