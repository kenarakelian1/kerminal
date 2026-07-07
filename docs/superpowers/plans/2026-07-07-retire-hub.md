# Retire-the-Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the self-hosted Fastify + Postgres **hub** and replace its transport with a **private Git repo + `age`-encrypted files** as the always-on source of truth. Keep 100% of the `shared/` logic (merge / template / secret-ref / age). Build the sync agent and control panel against the Git repo instead of an HTTP API. Net result: $0/month, no server to operate, no hosting bill, no Postgres.

**Why:** Verified build-vs-buy + pricing research (2026) showed the custom hub is the *only* option with a recurring cost/ops burden; GitHub already satisfies the "always-on authority" requirement for free, and the spec already defaults to interval polling (so real-time WebSocket push is a non-requirement). See `docs/business-requirements.md` and the design spec.

**Architecture (after):** A private GitHub repo (`kerminal-config`) holds desired config as scoped directories (`base` → `os:*` → `machine:*`), an `age`-encrypted `secrets.age`, and a `recipients.txt` of machine public keys. A **sync agent** in kerminal's Electron main process `git pull`s on an interval, deep-merges layers for the local OS/machine, renders templates, decrypts + injects secrets locally, and writes files atomically with drift detection. A **control panel** in the renderer manages machines (enroll/revoke), config, and drift resolution. `git commit/push` replaces `POST /capture`; editing `recipients.txt` + re-encrypt replaces `POST /enroll`; git history replaces `audit_log`.

**Tech Stack:** Node 20+ (Electron 31), ESM JavaScript (no TypeScript), Vitest, `age-encryption` (pure-JS age, already a dep), `isomorphic-git` + Node `fs` (pure-JS git — no native git binary required on the user's machine), Electron `safeStorage` + `Tray`.

## Global Constraints

- **Language:** ESM JavaScript only, no TypeScript — match the existing codebase.
- **No server, no DB:** delete all of `hub/`. No Fastify, no `pg`, no pglite, no HTTP API, no Railway artifacts.
- **Reuse `shared/` unchanged** except trimming `contract.js` (drop HTTP `API` paths, add repo-layout constants). `merge.js`, `template.js`, `secret-ref.js`, `age.js` are untouched.
- **Zero-knowledge preserved:** secret plaintext exists only in the agent (main process). The Git remote stores only `age` ciphertext. Decryption uses the local `age` identity from the OS keychain.
- **Git as transport:** all remote access via `isomorphic-git` over HTTPS with a fine-grained PAT (or deploy key). The PAT *is* the machine token. No native `git` dependency.
- **Secret format / templates / scopes:** unchanged from the spec — `${secret:NAME}` (`[A-Z0-9_]+`), `{{ home }}`/`{{ os }}`/`{{ sep }}`, scopes `base` / `os:windows` / `os:linux` / `machine:<name>`, merge precedence low→high.
- **Atomic writes:** temp-then-rename with a one-deep `.bak` backup, drift detected via checksum before overwrite.
- **Test runner:** Vitest, in-process fixtures only — a temp Git repo on disk (bare, `file://`) stands in for the remote; never hit a live GitHub URL in the test loop.
- **Commit style:** conventional commits ending with the repo's `Co-Authored-By` trailer.

---

## Repo layout (the new "schema")

The config Git repo replaces the Postgres tables:

```
kerminal-config/            (private GitHub repo — the "hub")
  recipients.txt            age public keys, one per line   (was: machines.age_pubkey)
  registry/<name>.json      { name, os, pubkey, lastSeen }  (was: machines table)
  secrets.age               encryptFor(recipients, {NAME:val}) (was: secrets table)
  items/
    base/<tool>/<path>          scope base
    os-windows/<tool>/<path>    scope os:windows
    os-linux/<tool>/<path>      scope os:linux
    machine-<name>/<tool>/<path> scope machine:<name>
  manifest.json             list of managed items: {key, format, targetTemplate}
```
Git history *is* the audit log. `manifest.json` replaces the `managed_items` rows' metadata.

## File Structure (after)

```
shared/
  contract.js          MODIFIED: drop API{}; add REPO layout constants + item enumerator helpers
  merge.js             unchanged
  template.js          unchanged
  secret-ref.js        unchanged
  age.js               unchanged
src/main/sync/
  identity.js          NEW: load/save age identity + git PAT via safeStorage
  repo.js              NEW: isomorphic-git clone/pull/commit/push wrapper
  vault.js             NEW: read/decrypt secrets.age; enroll/revoke (recipients + re-encrypt)
  applier.js           NEW: enumerate manifest -> layerOrder -> resolveItem -> render -> inject -> atomic write + drift
  paths.js             NEW: per-OS target path resolution + template vars {home,os,sep}
  agent.js             NEW: SyncAgent loop (interval), status, apply orchestration
src/main/sync-ipc.js   NEW: ipcMain handlers bridging renderer <-> agent
src/main/tray.js       NEW: system tray + launch-on-login
src/renderer/sync-ui.js NEW: control-panel (machines, drift, enroll/revoke)
test/                  sync unit + integration tests (temp git repo fixtures)
DELETED: hub/ (all), hub/test/, hub/package.json
```

---

## Phase 0 — Branch & safety

- [ ] Work on `feat/settings-sync` (draft PR #5 already open) or branch `feat/retire-hub` off it. Do not touch `main`.
- [ ] Snapshot current green state: `npm test` → confirm 21/21 pass before changing anything (baseline).
- [ ] Add `isomorphic-git` to root `package.json` dependencies; `npm install`.

## Phase 1 — Trim the contract (`shared/contract.js`)

- [ ] Remove the `API` HTTP-path constant (no HTTP surface anymore).
- [ ] Keep `SCOPES`, `ITEM_FORMAT`, `osScope`, `machineScope`, `layerOrder` (all still used).
- [ ] Add `REPO` constants: dir names (`recipients.txt`, `registry/`, `secrets.age`, `items/`, `manifest.json`) and a `scopeDir(scope)` helper mapping `os:windows` → `os-windows`, `machine:x` → `machine-x`.
- [ ] Add `enumerateManifest(manifestJson)` returning `{key, format, targetTemplate}[]`.
- **Test:** `contract.test.js` — update to drop API assertions; add `scopeDir` round-trip and `enumerateManifest` parse tests.

## Phase 2 — Git transport (`src/main/sync/repo.js`)

- [ ] `openRepo(dir, {url, onAuth})` — clone if absent, else `fetch` + `fast-forward` merge.
- [ ] `readFile(dir, relpath)` / `listDir(dir, relpath)` helpers over Node `fs`.
- [ ] `commitAndPush(dir, {message, author})` — stage all, commit, push via isomorphic-git.
- [ ] Conflict handling: on non-fast-forward, surface a `SyncConflict` (agent flags it in the panel; no blind force).
- **Test:** `repo.test.js` — create a bare temp repo (`file://`), clone, write+commit+push, re-clone in a second dir, assert content propagated; assert non-ff push raises `SyncConflict`.

## Phase 3 — Secrets vault (`src/main/sync/vault.js`)

- [ ] `loadSecrets(dir, identity)` — read `secrets.age`, `decryptWith(identity, …)` → `{NAME: value}` (reuses `shared/age.js`).
- [ ] `enroll(dir, pubkey, name, os)` — append pubkey to `recipients.txt`, write `registry/<name>.json`, re-`encryptFor(allRecipients, secrets)`, commit.
- [ ] `revoke(dir, name)` — remove pubkey + registry file, **rotate** (caller supplies new values), re-`encryptFor`, commit.
- **Test:** `vault.test.js` — round-trip: enroll two identities, encrypt a secret to both, each `decryptWith` recovers it; after revoke, the removed identity can no longer decrypt the re-encrypted file.

## Phase 4 — Applier (`src/main/sync/applier.js`, `paths.js`)

- [ ] `paths.js`: `templateVars(os)` → `{home, os, sep}`; `resolveTarget(targetTemplate, os)`.
- [ ] `applier.js`: for each manifest item → gather scope layers via `layerOrder(os, machine)` → `resolveItem(format, layers)` (reuses `merge.js`) → `renderTemplate` for text/tree (reuses `template.js`) → `substituteSecretRefs` (reuses `secret-ref.js`) → checksum vs on-disk.
- [ ] Clean file → atomic temp+rename with `.bak`. Drifted file → return `{status:'drift', item}` (never clobber).
- [ ] Directory (`tree`) items → per-file checksum + subtree sync.
- **Test:** `applier.test.js` against a temp `HOME`: files land correctly, `.bak` created, secret refs substituted, template vars rendered per-OS; a locally-modified file is reported as drift and left untouched.

## Phase 5 — Identity & keychain (`src/main/sync/identity.js`)

- [ ] `ensureIdentity()` — generate via `newIdentity()` on first run; persist the age identity **and** the git PAT with Electron `safeStorage`; expose `getIdentity()`, `getAuth()`.
- [ ] `printablePubkey()` for the enroll flow.
- **Test:** `identity.test.js` — mock `safeStorage`; assert generate-once, persist, reload returns the same identity; PAT never written in plaintext.

## Phase 6 — Sync agent (`src/main/sync/agent.js`)

- [ ] `SyncAgent` — `start()` runs one sync on launch, then every N min (default 5); `syncOnce()` = openRepo → loadSecrets → apply all items → collect drift; `status()` = `{lastSync, online, drift[]}`.
- [ ] Offline handling: pull failure → keep last-known-good, backoff, status `offline — last synced Xm ago`.
- **Test:** `agent.test.js` — drive `syncOnce()` against a temp remote; assert apply results + status; simulate unreachable remote → status offline, no crash, prior files intact.

## Phase 7 — IPC + control panel (`src/main/sync-ipc.js`, `src/renderer/sync-ui.js`)

- [ ] IPC surface on `window.kerminal.sync`: `getStatus`, `syncNow`, `listMachines`, `enroll(pubkey)`, `revoke(name)`, `resolveDrift(item, choice)` where choice ∈ `overwrite | capture`.
- [ ] `capture` → write local file into chosen scope, `commitAndPush`.
- [ ] Renderer panel: machines list + status, drift list with overwrite/capture actions, enroll/revoke buttons. Reuse the settings-drawer pattern.
- **Test:** IPC handler unit tests with a fake agent; `resolveDrift('capture')` writes to the right scope dir and commits.

## Phase 8 — Tray & launch-on-login (`src/main/tray.js`)

- [ ] System-tray icon (reuse `build/icon.ico`); "Sync now", "Open panel", "Quit". Closing the window hides to tray; agent keeps running.
- [ ] Launch-on-login: Windows Run key; Linux `~/.config/autostart` (guarded per-OS).
- **Test:** manual (documented in `CLAUDE.md`); no automated E2E for tray in phase 1.

## Phase 9 — Delete the hub

- [ ] `git rm -r hub/` (app.js, auth.js, db.js, migrate.js, schema.sql, routes/, test/, its package.json).
- [ ] Remove `pg` / pglite / Fastify from any manifest that referenced them; remove hub scripts.
- [ ] Confirm no remaining imports reference `hub/` (grep).
- **Test:** `npm test` green with hub tests gone and sync tests in; no dangling imports.

## Phase 10 — Docs, verify, ship

- [ ] Update `docs/business-requirements.md` build-vs-buy note → "decided: OSS git+age, hub retired".
- [ ] Update `CLAUDE.md`: architecture (sync agent, no hub), how to point at a config repo, tray/keychain notes.
- [ ] Mark the design spec §2.1 / §5 / §6 as superseded by this plan (git transport).
- [ ] `npm test` all green; `npm run build` clean.
- [ ] `/ship`: commit, push, mark PR #5 ready (or open fresh), merge to `main`, clean up.

---

## Migration & rollback

- **Migration of existing data:** none in prod (the hub was never deployed and holds no live data). The repo layout is greenfield; seed `kerminal-config` by committing current `~/.claude` files into `items/base/…` via the panel's first "capture".
- **Rollback:** the hub code remains in git history; if push-based sync ever becomes a hard requirement, resurrect `hub/` from history and add a webhook path — `shared/` is unchanged either way.

## Open decisions (resolve during Phase 0)

- [ ] **Git auth:** fine-grained PAT (simplest, per-repo scope) vs deploy key. Default: PAT in `safeStorage`.
- [ ] **SOPS vs raw age:** the built `shared/age.js` already encrypts a whole `secrets.age` to all recipients — **no SOPS dependency needed**. Adopt SOPS only if you later want its partial-file/editor ergonomics. Default: raw age (fewer deps).
- [ ] **isomorphic-git vs shelling to `git`:** isomorphic-git avoids requiring a git binary on every machine. Default: isomorphic-git.

## What this deletes vs keeps (summary)

- **Deletes:** `hub/` (Fastify + Postgres + auth + migrations + routes + Docker/Railway), the hosting bill, the security burden of running a secrets server.
- **Keeps:** all of `shared/` (crypto/merge/template/secret-ref), the layered/templated/zero-knowledge model, the always-on requirement (via GitHub), and the agent + control-panel work (needed either way).
