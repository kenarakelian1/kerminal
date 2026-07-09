# Managed Files View — Design

**Status:** approved design
**Date:** 2026-07-09

## Goal

Give the Settings Sync panel a "Managed files" list so a user can verify at a
glance that each config item (Claude, Grok, MCP, secrets, …) is actually synced
on this machine — which file, and its current state. Absorbs the existing Drift
section into one unified list.

## Data model

`SyncAgent.syncOnce()` already computes each item's outcome and throws all but
`drift` away. Collect it into a `managed` array on the status:

```
status.managed = [{ key, target, state, message? }, …]
  state 'synced'      // applyItem returned written/clean/updated — on disk matches
        'drift'       // on-disk diverged from our last write (local edit)
        'not-defined' // renderItem === null (no layer for this machine)
        'error'       // render/apply threw (e.g. missing secret) — carries message
```

`drift` stays on the status too (unchanged) for the existing tests/consumers;
`managed` is the superset the UI renders.

**Resilience fix:** per-item render+apply is wrapped in try/catch. Today a missing
secret throws and aborts the whole sync silently; with this, that item becomes an
`error` row and every other item still applies.

## Plumbing

- `agent.js`: build `managed`; init `_status.managed = []`; import
  `resolveTarget`/`templateVars` (`paths.js`) to resolve the target path for
  `not-defined`/`error` rows (applied rows already carry `res.target`).
- `service.js`: `syncNow()` / `resolveDrift()` return `{ configured: true, ...status }`
  so the renderer's `configured` gate is satisfied (also fixes a latent
  "Not configured" flash after Sync now / drift resolution); add `managed: []` to
  the not-configured status. No new IPC — `getStatus` already carries it.

## UI

Replace the standalone Drift `<div>` with a **"Managed files"** section
(`#sync-managed`). Each row: state glyph (`✓ / ⚠ / – / ✕`), item key, and a dim
target-path subline. Drifted rows get inline `[Overwrite] [Capture]` (reusing
`resolveDrift`). Empty + configured → "Nothing managed yet — add items to your
config repo manifest, then Sync now." Not configured → "—".

## Files

| File | Change |
|------|--------|
| `src/main/sync/agent.js` | build/expose `managed[]`; per-item try/catch |
| `src/main/sync/service.js` | wrap `syncNow`/`resolveDrift` with `configured`; `managed: []` when unconfigured |
| `src/main/sync/agent.test.js` | tests: synced / drift / not-defined / error(+resilience) |
| `src/renderer/index.html` | Drift `<div>` → Managed files section |
| `src/renderer/sync-ui.js` | `renderManaged()`; status line no longer renders drift |
| `src/renderer/styles.css` | per-state row styling |

## Testing

- **Integration (agent.test.js, real temp repo):** `managed` reports `synced`
  for an applied item; `drift` after a local edit; `not-defined` for a
  windows-only item on linux; `error` for a missing-secret item while a sibling
  still syncs.
- **Build:** `npm run build`.
- **Manual (running app):** open Sync panel with a real config repo; confirm rows
  and states; edit a managed file → it flips to ⚠ with working Overwrite/Capture.

## Non-goals

- Flat list (no grouping by tool) in v1.
- No per-item timestamp (the overall "last sync" covers it).
- No file-content diff view.
