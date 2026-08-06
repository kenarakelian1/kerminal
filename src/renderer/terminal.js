import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { ImageAddon } from '@xterm/addon-image'
import { WebglAddon } from '@xterm/addon-webgl'
import { termOptions } from './term-options.js'
import { parseOsc7Cwd, cwdLabel } from './osc7.js'

const api = window.kerminal

// `settings` must be the user's persisted settings, not a placeholder: xterm
// measures its cell from the font at construction and FitAddon sizes cols/rows
// from that measurement. See term-options.js.
export function createTerminal(host, settings) {
  const term = new Terminal({
    allowProposedApi: true,        // required by unicode11 + image addons
    allowTransparency: true,       // let the CSS tint/opacity layer show through
    macOptionIsMeta: true,
    theme: { background: 'rgba(0,0,0,0)' },
    ...termOptions(settings)
  })

  const fit = new FitAddon()
  const search = new SearchAddon()
  const unicode = new Unicode11Addon()
  const image = new ImageAddon()

  term.loadAddon(fit)
  term.loadAddon(search)
  term.loadAddon(unicode)
  term.unicode.activeVersion = '11'
  term.loadAddon(image)

  // Clickable links -> open in the system default browser.
  term.loadAddon(new WebLinksAddon((event, uri) => {
    event.preventDefault()
    api.links.open(uri)
  }))

  term.open(host)

  // OSC 7 (ESC]7;file://HOST/PATH ESC\) — the shell reports its cwd on every
  // prompt (installed by main/shell-integration.js). Show it in the titlebar.
  const cwdEl = document.getElementById('title-cwd')
  term.parser.registerOscHandler(7, (payload) => {
    const cwd = parseOsc7Cwd(payload)
    if (cwd) {
      // Show only the last directory — the full path is unreadable once the
      // Windows taskbar/alt-tab chooser truncates it. Full path on hover.
      const label = cwdLabel(cwd)
      if (cwdEl) { cwdEl.textContent = label; cwdEl.title = cwd }
      document.title = `${label} — Kerminal`
    }
    return true   // handled
  })

  // WebGL renderer for speed; gracefully degrade if the context is lost.
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => webgl.dispose())
    term.loadAddon(webgl)
  } catch (err) {
    console.warn('WebGL renderer unavailable, falling back to canvas:', err)
  }

  // ---- PTY wiring ----
  api.pty.start()
  api.pty.onData((data) => term.write(data))
  api.pty.onExit(() => term.write('\r\n\x1b[2m[process exited]\x1b[0m\r\n'))
  term.onData((data) => api.pty.write(data))

  const syncSize = () => {
    fit.fit()
    api.pty.resize(term.cols, term.rows)
  }
  const ro = new ResizeObserver(() => syncSize())
  ro.observe(host)
  requestAnimationFrame(syncSize)

  // A font that resolves after first paint changes the cell size without changing
  // the host's size, so the ResizeObserver never fires and the grid keeps the
  // cols/rows measured against the fallback font. Refit once fonts settle.
  document.fonts?.ready?.then(() => syncSize())

  wireClipboard(term)
  wireImageDrop(term, host)

  return { term, fit, search, syncSize }
}

// Insert text into the active shell as if typed (quoted if it has spaces).
function insertPath(term, path) {
  const needsQuote = /\s/.test(path)
  api.pty.write(needsQuote ? `"${path}"` : path)
}

// Copy/paste handling, including pasting images from the clipboard.
function wireClipboard(term) {
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true
    const ctrl = e.ctrlKey
    const shift = e.shiftKey
    const key = e.key.toLowerCase()

    // Ctrl+Shift+C / Ctrl+C-with-selection => copy
    if (ctrl && (shift || term.hasSelection()) && key === 'c') {
      const sel = term.getSelection()
      if (sel) {
        api.clipboard.writeText(sel)
        if (shift) return false   // Ctrl+Shift+C never reaches the shell
        // plain Ctrl+C with selection: copy, don't send SIGINT
        return false
      }
      return true                 // no selection: let Ctrl+C be SIGINT
    }

    // Ctrl+V / Ctrl+Shift+V => paste (image-aware). preventDefault() stops
    // xterm's OWN native paste (the hidden textarea's 'paste' event) from also
    // firing — without it the text is written twice (once by us, once by xterm).
    if (ctrl && key === 'v') {
      e.preventDefault()
      pasteSmart(term)
      return false
    }
    return true
  })
}

async function pasteSmart(term) {
  // Prefer an image on the clipboard; fall back to text.
  try {
    const img = await api.clipboard.readImage()
    if (img && img.path) {
      insertPath(term, img.path)
      toast(`Pasted image → ${img.path}`)
      return
    }
  } catch { /* fall through to text */ }
  const text = await api.clipboard.readText()
  // Use term.paste (not raw pty.write): it re-applies bracketed-paste mode, which
  // xterm's native paste used to provide and which PSReadLine relies on for safe
  // multi-line pastes. It still reaches the shell via the normal onData -> pty path.
  if (text) term.paste(text)
}

// Drag-and-drop image/files onto the terminal inserts their paths.
function wireImageDrop(term, host) {
  const stop = (e) => { e.preventDefault(); e.stopPropagation() }

  host.addEventListener('dragover', (e) => { stop(e); host.classList.add('drag-over') })
  host.addEventListener('dragleave', (e) => { stop(e); host.classList.remove('drag-over') })
  host.addEventListener('drop', async (e) => {
    stop(e)
    host.classList.remove('drag-over')
    const files = Array.from(e.dataTransfer?.files || [])
    if (files.length) {
      for (const f of files) {
        // Electron exposes the real filesystem path on dropped files.
        if (f.path) insertPath(term, f.path + ' ')
      }
      toast(`Inserted ${files.length} path(s)`)
    }
  })
}

let toastTimer = null
export function toast(msg) {
  const el = document.getElementById('toast')
  if (!el) return
  el.textContent = msg
  el.classList.remove('hidden')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200)
}
