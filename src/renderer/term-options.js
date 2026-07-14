// The xterm options derived from persisted settings.
//
// Single source of truth for both the `new Terminal(...)` constructor and live
// re-application from the settings drawer, so the terminal can never be measured
// with metrics that differ from the user's. fontFamily/fontSize/lineHeight decide
// xterm's cell size, and FitAddon derives cols/rows from that cell — a terminal
// constructed with different metrics than it renders with will not fit its window.
const OPTION_KEYS = [
  'fontFamily', 'fontSize', 'lineHeight',
  'cursorStyle', 'cursorBlink', 'scrollback'
]

export function termOptions(settings) {
  const out = {}
  for (const key of OPTION_KEYS) {
    // Absent settings are omitted rather than passed through as undefined, so
    // xterm falls back to its own defaults instead of measuring a NaN cell.
    if (settings?.[key] != null) out[key] = settings[key]
  }
  return out
}
