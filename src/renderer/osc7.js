// Decode an OSC 7 payload (the body after "7;", e.g. "file://HOST/C:/Users/Ken")
// into a display path. Self-describing: a Windows drive path arrives as
// "/C:/..." and is converted to "C:\..."; posix paths pass through unchanged.
// Tolerant of raw (unencoded) payloads and of a prompt that already emits OSC 7.
export function parseOsc7Cwd(payload) {
  if (typeof payload !== 'string' || !payload) return null
  let s = payload
  const scheme = s.match(/^file:\/\/[^/]*/)   // strip "file://" + host, keep leading "/..."
  if (scheme) s = s.slice(scheme[0].length)
  if (!s) return null
  let path
  try { path = decodeURIComponent(s) } catch { path = s }
  if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1).replace(/\//g, '\\')   // "/C:/x" -> "C:\x"
  return path || null
}

// Short label for a cwd: just the last directory. The full path is too wide for
// the Windows taskbar/alt-tab chooser, which truncates it to "C:\Users\Ken\Docum…"
// and makes every window look identical.
export function cwdLabel(path) {
  if (typeof path !== 'string' || !path) return ''
  const trimmed = path.replace(/[\\/]+$/, '')            // drop trailing separators
  if (!trimmed) return path[0] === '/' ? '/' : path      // posix root "/"
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\` // drive root "C:\"
  return trimmed.split(/[\\/]/).pop() || trimmed
}
