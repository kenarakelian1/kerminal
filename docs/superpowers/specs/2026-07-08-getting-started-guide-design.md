# Getting-Started Guide — Design

**Status:** approved design, pending spec review
**Date:** 2026-07-08

## Goal

A dismissable, first-run **welcome guide** that educates users on Kerminal's
features and nudges them toward the ones they'd otherwise miss (themes,
transparency, clipboard tricks, cross-machine settings sync). It must be
re-openable on demand and must never re-appear once dismissed.

## User experience

**Form:** a centered modal card over a dimmed backdrop covering the terminal.
A **carousel** of 5 slides with page dots and Back/Next navigation. A `✕` in the
corner and a `Skip` button both close it. Styled with the active theme's CSS
variables (`--bg`, `--fg`, `--accent`, `--opacity`) so it always matches the
current theme — never a hard-coded light box.

**Slides** (actionable where there is somewhere to send the user):

| # | Title | Body | Action |
|---|-------|------|--------|
| 1 | ▦ Welcome to Kerminal | One-line intro + bullet list of headline features. | `Next ›` |
| 2 | 🎨 Make it yours | Themes, transparency/acrylic blur, font, cursor. | **`Open theme settings →`** |
| 3 | ⚡ Work faster | Clickable links (open in browser), image & text paste (`Ctrl+V`), drag-and-drop file paths. | `Next ›` (info only) |
| 4 | 🔄 Sync across machines | What Settings Sync does; note it needs a config repo. | **`Set up sync →`** |
| 5 | ✅ You're all set | "Reopen anytime from the `?` button or Settings." | `Start using Kerminal` |

An action button (`Open theme settings`, `Set up sync`) closes the modal and
opens the corresponding existing drawer by delegating to the current titlebar
buttons (`#btn-settings`, `#btn-sync`) — no new open/close logic is introduced.

**Deliberately omitted:** a "search" slide. The `SearchAddon` is loaded
(`terminal.js`) but has no keybinding or UI wired, so there is nothing to teach
yet. Advertising it would be a broken promise. (Add the slide when search ships.)

## Trigger & persistence

- New settings field **`onboardingSeen`** (default `false`) added to `DEFAULTS`
  in `src/main/store.js`.
- On renderer boot, `main.js` reads settings; if `onboardingSeen` is falsy, it
  auto-opens the guide.
- Any close path (Skip, `✕`, finishing slide 5, or taking a slide action) marks
  the guide seen via a dedicated IPC **`guide:mark-seen`**. The main-process
  handler does a read-modify-write (`loadSettings()` → set flag →
  `saveSettings()`) so it never clobbers unrelated concurrent settings edits.
- The renderer never needs to persist the whole settings object just to flip
  this one flag.

**Out of scope (deferred):** version-aware re-show ("What's new" on upgrade). A
boolean is enough for v1; revisit with a `guideSeenVersion` if we later want the
guide to reappear after major releases. YAGNI for now.

## Reopen paths (both, per decision)

1. A small **`?` button in the titlebar**, left of the `⟲` sync button
   (`#btn-guide`).
2. A **"Getting started" link in the Settings drawer footer**, next to
   "Reset to defaults".

Both call `openGuide()`.

## Architecture & files

New module **`src/renderer/onboarding.js`** owns everything guide-related:
- `SLIDES` — the slide definitions (title, body, optional action → target button id).
- A pure **carousel reducer** (`createCarousel(count)`): holds the current
  index, exposes `next()`, `prev()`, `goto(i)`, `isFirst`, `isLast`, and the dot
  state. DOM-free so it is unit-testable.
- `openGuide()` / `closeGuide()` — show/hide the modal, render the current slide,
  wire nav + action buttons. `closeGuide()` calls `guide.markSeen()`.
- `initGuide({ shouldAutoOpen })` — builds listeners for the `?` button and, if
  `shouldAutoOpen`, opens on boot.

Touched files:

| File | Change |
|------|--------|
| `src/renderer/onboarding.js` | *new* — slides, carousel reducer, open/close |
| `src/renderer/onboarding.test.js` | *new* — carousel reducer unit tests |
| `src/renderer/index.html` | modal markup, `#btn-guide` in titlebar, footer "Getting started" link |
| `src/renderer/styles.css` | modal + backdrop styles (theme-var driven) |
| `src/renderer/carousel.js` | *new* — pure carousel reducer (split out for node-safe tests) |
| `src/renderer/carousel.test.js` | *new* — carousel reducer unit tests |
| `src/renderer/main.js` | read settings, `initGuide({ shouldAutoOpen: !settings.onboardingSeen })` |

**Implementation note:** the footer "Getting started" link is wired inside
`initGuide()` (it listens on both `#btn-guide` and `#btn-guide-open`), so
`settings-ui.js` is left untouched — less coupling than routing it through the
settings module. The carousel reducer lives in its own `carousel.js` rather than
inside `onboarding.js` so the unit test can import it without a DOM/`window`.
| `src/preload/index.js` | expose `guide.markSeen()` |
| `src/main/index.js` | `ipcMain.handle('guide:mark-seen', …)` |
| `src/main/store.js` | `onboardingSeen: false` in `DEFAULTS` |

## Data flow

```
boot → main.js → api.settings.get() → onboardingSeen?
   false → openGuide() (auto)
   true  → nothing

user clicks ? button / Settings "Getting started" → openGuide()   (does NOT depend on onboardingSeen)

close (skip / ✕ / finish / action) → closeGuide()
   → api.guide.markSeen() → ipc 'guide:mark-seen'
   → main: loadSettings() → onboardingSeen=true → saveSettings()

slide action button → closeGuide() + document.getElementById(targetId).click()
```

## Styling

Reuse the existing drawer/panel visual language. The modal uses `--bg`/`--fg`
for surface and text and `--accent` for the primary button and active dot. The
backdrop is a semi-transparent scrim. All assets are local (emoji only) — no CSP
change needed (the meta CSP already allows `img-src data:` and `font-src data:`).

## Testing

- **Unit (Vitest, node env):** `createCarousel` reducer — initial index, `next`
  clamps at last, `prev` clamps at first, `goto` bounds, `isFirst`/`isLast`, dot
  state. Mirrors the existing pure-logic test style (e.g. `focus-guard.test.js`).
- **Store:** `onboardingSeen` default present and round-trips through
  load/save. (Note: `store.js` imports `electron`; test via the same mocking
  approach the sync tests use, or assert on `DEFAULTS` if exported.)
- **Manual (running app):** first-launch auto-open; Skip/✕/finish all set the
  flag (no re-appear on relaunch); `?` button and Settings link both reopen;
  action buttons open the right drawer.

## Non-goals

- No telemetry / "which slide did they reach" tracking.
- No animations beyond a simple show/hide (can add slide transitions later).
- No version-aware "What's new" re-show (deferred; see above).
- No search slide until search has a real trigger.
