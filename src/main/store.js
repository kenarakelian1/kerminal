import { app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'

// Built-in theme presets. Each palette follows the standard 16 ANSI colors
// plus foreground/background/cursor. Opacity is the window-level transparency.
export const PRESET_THEMES = {
  'kerminal-dark': {
    name: 'Kerminal Dark',
    opacity: 0.92,
    background: '#0d1117',
    foreground: '#c9d1d9',
    cursor: '#58a6ff',
    cursorAccent: '#0d1117',
    selectionBackground: '#264f78',
    black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922',
    blue: '#58a6ff', magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4',
    brightBlack: '#6e7681', brightRed: '#ffa198', brightGreen: '#56d364',
    brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff',
    brightCyan: '#56d4dd', brightWhite: '#f0f6fc'
  },
  'tokyo-night': {
    name: 'Tokyo Night',
    opacity: 0.9,
    background: '#1a1b26',
    foreground: '#a9b1d6',
    cursor: '#c0caf5',
    cursorAccent: '#1a1b26',
    selectionBackground: '#33467c',
    black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68',
    blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
    brightBlack: '#414868', brightRed: '#f7768e', brightGreen: '#9ece6a',
    brightYellow: '#e0af68', brightBlue: '#7aa2f7', brightMagenta: '#bb9af7',
    brightCyan: '#7dcfff', brightWhite: '#c0caf5'
  },
  'catppuccin-mocha': {
    name: 'Catppuccin Mocha',
    opacity: 0.93,
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    cursor: '#f5e0dc',
    cursorAccent: '#1e1e2e',
    selectionBackground: '#585b70',
    black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af',
    blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
    brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1',
    brightYellow: '#f9e2af', brightBlue: '#89b4fa', brightMagenta: '#f5c2e7',
    brightCyan: '#94e2d5', brightWhite: '#a6adc8'
  },
  'solarized-light': {
    name: 'Solarized Light',
    opacity: 0.97,
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#586e75',
    cursorAccent: '#fdf6e3',
    selectionBackground: '#eee8d5',
    black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900',
    blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
    brightBlack: '#002b36', brightRed: '#cb4b16', brightGreen: '#586e75',
    brightYellow: '#657b83', brightBlue: '#839496', brightMagenta: '#6c71c4',
    brightCyan: '#93a1a1', brightWhite: '#fdf6e3'
  }
}

const DEFAULTS = {
  themeId: 'kerminal-dark',
  // custom overrides merged on top of the active preset
  custom: {},
  fontFamily: 'Cascadia Code, Consolas, "Courier New", monospace',
  fontSize: 14,
  lineHeight: 1.2,
  cursorStyle: 'bar', // 'block' | 'underline' | 'bar'
  cursorBlink: true,
  opacity: null,        // null => use theme opacity
  backgroundBlur: true, // acrylic/blur behind transparent window
  scrollback: 5000,
  shell: null,          // null => default (PowerShell on Windows)
  onboardingSeen: false // first-run getting-started guide; flips true once dismissed
}

let cachePath = null
function settingsPath() {
  if (!cachePath) {
    const dir = app.getPath('userData')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    cachePath = join(dir, 'kerminal-settings.json')
  }
  return cachePath
}

export function loadSettings() {
  try {
    if (existsSync(settingsPath())) {
      const raw = JSON.parse(readFileSync(settingsPath(), 'utf-8'))
      return { ...DEFAULTS, ...raw }
    }
  } catch (err) {
    console.error('Failed to load settings:', err)
  }
  return { ...DEFAULTS }
}

export function saveSettings(settings) {
  try {
    writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf-8')
    return true
  } catch (err) {
    console.error('Failed to save settings:', err)
    return false
  }
}

// Resolve the effective theme: preset palette + user custom overrides.
export function resolveTheme(settings) {
  const preset = PRESET_THEMES[settings.themeId] || PRESET_THEMES['kerminal-dark']
  return { ...preset, ...(settings.custom || {}) }
}
