import { toast } from './terminal.js'
import { termOptions } from './term-options.js'

const api = window.kerminal

// The 16 ANSI + special colors exposed for per-color override.
const COLOR_KEYS = [
  'foreground', 'background', 'cursor', 'selectionBackground',
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow',
  'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'
]

let state = null   // { settings, theme, presets }

// Apply the resolved theme to both the xterm instance and the CSS surface.
export function applyTheme(term, settings, theme) {
  const opacity = settings.opacity ?? theme.opacity ?? 0.92
  const root = document.documentElement.style
  root.setProperty('--bg', theme.background)
  root.setProperty('--fg', theme.foreground)
  root.setProperty('--accent', theme.cursor || theme.blue)
  root.setProperty('--opacity', String(opacity))

  // Same derivation the constructor uses, so the metrics the terminal renders
  // with always match the metrics it was measured against.
  Object.assign(term.options, termOptions(settings))

  term.options.theme = {
    // Keep the canvas transparent so the CSS opacity layer drives translucency.
    background: 'rgba(0,0,0,0)',
    foreground: theme.foreground,
    cursor: theme.cursor,
    cursorAccent: theme.cursorAccent,
    selectionBackground: theme.selectionBackground,
    black: theme.black, red: theme.red, green: theme.green, yellow: theme.yellow,
    blue: theme.blue, magenta: theme.magenta, cyan: theme.cyan, white: theme.white,
    brightBlack: theme.brightBlack, brightRed: theme.brightRed,
    brightGreen: theme.brightGreen, brightYellow: theme.brightYellow,
    brightBlue: theme.brightBlue, brightMagenta: theme.brightMagenta,
    brightCyan: theme.brightCyan, brightWhite: theme.brightWhite
  }
}

export async function initSettingsUI(termCtx, preloaded) {
  const { term, syncSize } = termCtx
  state = preloaded ?? await api.settings.get()
  applyTheme(term, state.settings, state.theme)
  // The terminal is normally constructed from these same settings, so this
  // changes no cell metrics. Refit anyway: if the two ever disagree (e.g. the
  // preload failed and xterm's own defaults were used), the cols/rows measured
  // at construction are stale and nothing else would notice — the host's size
  // never changed, so the ResizeObserver stays silent.
  requestAnimationFrame(() => syncSize())

  buildPresetOptions()
  buildColorGrid()
  bindControls(term, syncSize)
  hydrateControls()

  // Toggle panel
  const panel = document.getElementById('settings-panel')
  const open = () => panel.classList.remove('hidden')
  const close = () => panel.classList.add('hidden')
  document.getElementById('btn-settings').addEventListener('click', () =>
    panel.classList.toggle('hidden'))
  document.getElementById('btn-close-settings').addEventListener('click', close)

  // Window controls
  document.getElementById('btn-min').addEventListener('click', () => api.window.minimize())
  document.getElementById('btn-max').addEventListener('click', () => api.window.toggleMaximize())
  document.getElementById('btn-close').addEventListener('click', () => api.window.close())

  // Ctrl+, opens settings
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === ',') { e.preventDefault(); open() }
    if (e.key === 'Escape') close()
  })
}

function buildPresetOptions() {
  const sel = document.getElementById('theme-select')
  sel.innerHTML = ''
  for (const [id, p] of Object.entries(state.presets)) {
    const opt = document.createElement('option')
    opt.value = id
    opt.textContent = p.name
    sel.appendChild(opt)
  }
  sel.value = state.settings.themeId
}

function buildColorGrid() {
  const grid = document.getElementById('color-grid')
  grid.innerHTML = ''
  for (const key of COLOR_KEYS) {
    const item = document.createElement('div')
    item.className = 'color-item'
    const input = document.createElement('input')
    input.type = 'color'
    input.dataset.key = key
    input.value = toHex(state.theme[key])
    const label = document.createElement('label')
    label.textContent = key.replace(/([A-Z])/g, ' $1')
    item.append(input, label)
    grid.appendChild(item)
  }
}

function hydrateControls() {
  const s = state.settings
  const t = state.theme
  document.getElementById('theme-select').value = s.themeId
  setVal('opacity', s.opacity ?? t.opacity ?? 0.92)
  document.getElementById('opacity-val').textContent =
    Math.round((s.opacity ?? t.opacity ?? 0.92) * 100) + '%'
  document.getElementById('blur').checked = !!s.backgroundBlur
  setVal('font-family', s.fontFamily)
  setVal('font-size', s.fontSize)
  setVal('line-height', s.lineHeight)
  setVal('scrollback', s.scrollback)
  document.getElementById('cursor-style').value = s.cursorStyle
  document.getElementById('cursor-blink').checked = !!s.cursorBlink
}

function bindControls(term, syncSize) {
  // Refit AFTER the next frame: changing fontSize/lineHeight makes xterm
  // recompute its cell dimensions asynchronously, so fitting synchronously would
  // measure stale (shorter) cells and overflow the viewport (bottom rows clipped
  // outside the window). Deferring to the next frame lets xterm settle first.
  const refit = () => requestAnimationFrame(() => syncSize())

  const persist = async () => {
    const res = await api.settings.save(state.settings)
    state.settings = res.settings
    state.theme = res.theme
    applyTheme(term, state.settings, state.theme)
    refit()
  }

  // Theme preset: switching resets custom overrides for a clean base.
  document.getElementById('theme-select').addEventListener('change', async (e) => {
    state.settings.themeId = e.target.value
    state.settings.custom = {}
    state.settings.opacity = null
    const res = await api.settings.save(state.settings)
    state = await api.settings.get()
    applyTheme(term, state.settings, state.theme)
    buildColorGrid()
    hydrateControls()
    refit()
    toast(`Theme: ${state.presets[state.settings.themeId].name}`)
  })

  const opacity = document.getElementById('opacity')
  opacity.addEventListener('input', (e) => {
    const v = parseFloat(e.target.value)
    state.settings.opacity = v
    document.getElementById('opacity-val').textContent = Math.round(v * 100) + '%'
    document.documentElement.style.setProperty('--opacity', String(v))
  })
  opacity.addEventListener('change', persist)

  document.getElementById('blur').addEventListener('change', (e) => {
    state.settings.backgroundBlur = e.target.checked
    persist()
  })

  bindText('font-family', (v) => { state.settings.fontFamily = v }, persist)
  bindNumber('font-size', (v) => { state.settings.fontSize = v }, persist)
  bindNumber('line-height', (v) => { state.settings.lineHeight = v }, persist)
  bindNumber('scrollback', (v) => { state.settings.scrollback = Math.round(v) }, persist)

  document.getElementById('cursor-style').addEventListener('change', (e) => {
    state.settings.cursorStyle = e.target.value; persist()
  })
  document.getElementById('cursor-blink').addEventListener('change', (e) => {
    state.settings.cursorBlink = e.target.checked; persist()
  })

  // Per-color overrides
  document.getElementById('color-grid').addEventListener('input', (e) => {
    const key = e.target.dataset.key
    if (!key) return
    state.settings.custom = { ...(state.settings.custom || {}), [key]: e.target.value }
    state.theme = { ...state.theme, [key]: e.target.value }
    applyTheme(term, state.settings, state.theme)
  })
  document.getElementById('color-grid').addEventListener('change', persist)

  document.getElementById('btn-reset').addEventListener('click', async () => {
    state = await api.settings.reset()
    applyTheme(term, state.settings, state.theme)
    buildPresetOptions()
    buildColorGrid()
    hydrateControls()
    refit()
    toast('Settings reset to defaults')
  })
}

// ---- helpers ----
function setVal(id, v) { document.getElementById(id).value = v }
function bindText(id, set, persist) {
  const el = document.getElementById(id)
  el.addEventListener('change', () => { set(el.value); persist() })
}
function bindNumber(id, set, persist) {
  const el = document.getElementById(id)
  el.addEventListener('change', () => { set(parseFloat(el.value)); persist() })
}
function toHex(color) {
  if (!color) return '#000000'
  if (color.startsWith('#')) return color.length === 4
    ? '#' + [...color.slice(1)].map((c) => c + c).join('')
    : color.slice(0, 7)
  return '#000000'
}
