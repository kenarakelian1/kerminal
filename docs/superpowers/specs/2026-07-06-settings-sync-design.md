# Settings Sync — Design Spec (Phase 1)

**Date:** 2026-07-06
**Status:** ⚠️ SUPERSEDED (2026-07-07) — the **hub** (§2.1 Fastify+Postgres, §5
Postgres schema, §6 HTTP API) was retired in favor of a private Git repo +
`age`-encrypted files as the transport. The sync *model* (layered merge,
templating, secret refs, zero-knowledge `age`, drift handling) is unchanged and
still current. See `docs/superpowers/plans/2026-07-07-retire-hub.md` and
`docs/business-requirements.md`.
**Home:** Built into **kerminal** (Electron). This is phase 1 of a larger
cross-machine control plane.

---

## 1. Problem

Work spans several machines (Windows and Linux) that are *not* identical and are
*not* reliably always-on (power outages). Each machine drifts: different Claude
Code settings, MCP configs, skills, env vars / API keys, and increasingly
different AI coding agents (Claude Code, Grok / "grok build", others later).
Keeping them in sync by hand is error-prone and constant.

This spec covers **phase 1 only: settings / env sync**. Two later phases
(scheduled tasks, project registry/visibility) reuse the same control plane but
are out of scope here.

### Build order (whole system)

1. **Control plane + settings/env sync** ← this spec
2. Scheduled tasks
3. Project registry / visibility

Each phase ships and earns its keep before the next begins.

---

## 2. Architecture

Three pieces:

### 2.1 Hub (Railway, always-on)

The single source of truth. Small HTTP + WebSocket API over Postgres. Survives
power outages, so it is the authority; laptops are replaceable clients. Stores
desired config, encrypted secrets, and the machine registry.

### 2.2 Agent (background process inside kerminal)

Runs even when the terminal window is closed (system-tray + launch-on-login). It:

- reports machine status to the hub over a WebSocket,
- pulls desired config on an interval and on push-triggers,
- renders it for *this* machine (OS-aware),
- writes it to disk atomically, keeping a one-deep backup of what it replaced.

### 2.3 Control panel (new kerminal UI)

A panel inside kerminal listing machines + sync status, showing/editing managed
config, and resolving drift. Later phases add tasks and projects to the same
panel.

### 2.4 Trust model

Each machine enrolls once and receives two **separate** credentials:

- a **machine token** — authenticates the machine to the hub;
- an **`age` identity** (private key) — decrypts secrets locally.

They are separate on purpose: the hub can authenticate a machine without ever
being able to read its secrets (zero-knowledge hub).

---

## 3. Settings sync model

The machines aren't identical, so blind file-copy would break paths and shells.
The model borrows chezmoi's layering idea.

### 3.1 Layered desired-state

Every managed config value is stored at one scope and deep-merged by the agent in
order for the local machine:

```
base                         (shared everywhere)
  → os:windows | os:linux    (OS-specific overrides)
    → machine:<name>         (this-machine-only overrides)
```

### 3.2 Templating for portability

File contents may contain placeholders resolved **locally** by the agent, so one
`base` definition renders correctly on both OSes instead of forcing per-OS
copies:

- `{{ home }}` — user home dir
- `{{ os }}` — `windows` | `linux`
- `{{ sep }}` — path separator

### 3.3 Secret references, not values

A managed file references a secret as `${secret:ANTHROPIC_API_KEY}`. The agent
substitutes the decrypted value at apply-time. Secret values never live in config
content, never on the hub in plaintext.

### 3.4 Managed config is per-tool (not Claude-only)

Managed config is a collection of **tool profiles** — each a named bundle of
managed paths + secret refs. Adding a new agent is a new profile, no schema
change.

- **Claude Code**
  - `~/.claude/CLAUDE.md`
  - `~/.claude/settings.json` (permissions / allow-lists)
  - **MCP server configs** (`~/.claude.json` / `.mcp.json`)
  - **Skills settings** — `~/.claude/skills/` handled as a **directory subtree**
  - Claude-related env vars (via secret refs where sensitive)
- **Grok / grok build** — its own config dir + keys
- **Others later** (Codex, Gemini CLI, …) — drop in a profile

Two consequences designed in from the start:

1. **Managed items can be directories, not just files.** Skills and MCP bundles
   are trees; the agent syncs subtrees with per-file checksums.
2. **Shared instructions, rendered per tool.** One *canonical* global-instruction
   document in the hub can render into each tool's expected filename
   (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Grok's equivalent). One edit
   propagates to every agent on every machine. Optional per-tool — you may also
   manage them separately if you want them to diverge.

**Not managed in phase 1:** project-local `.claude/settings.local.json` stays
machine-local and is never synced.

### 3.5 Direction and conflicts

Hub is authoritative (pull-dominant). The agent checksums local files:

- **Clean file** → write atomically (temp + rename), back up prior version.
- **Drifted file** (changed locally) → flagged in the panel, **not** silently
  clobbered. You choose **overwrite from hub** or **capture up** (promote the
  local change into `base` / `os:*` / `machine:*` via the panel).

---

## 4. Secrets vault (`age`)

We do not roll our own crypto. [`age`](https://github.com/FiloSottile/age)
(small, audited, multi-recipient) is the backend.

- Hub stores each secret as an `age` ciphertext encrypted to **all currently
  authorized machine public keys**. Hub never holds plaintext.
- Agent pulls ciphertext, decrypts with its local `age` identity (OS keychain:
  Windows Credential Manager / libsecret on Linux), and injects values only at
  apply-time into rendered files or a launched process's env. Decrypted values
  are never written back to the hub and never persisted in plaintext beyond the
  target file you already intended.
- **Enroll:** from an existing machine's panel, approve the new machine's public
  key; hub re-encrypts secrets to include it.
- **Revoke:** remove the key, rotate affected secrets, re-encrypt. One action in
  the panel.

Swappable later: the same interface can front Infisical/Doppler if desired. For a
solo dev across a few machines, the zero-knowledge `age` vault is the default.

---

## 5. Data model (Postgres, hub)

- `machines` — id, name, os, age_pubkey, machine_token_hash, last_seen, status
- `tools` — tool-profile definitions
- `managed_items` — tool_id, item_key, target_path_template, kind (`file`|`tree`),
  scope (`base`|`os:*`|`machine:*`), content/template, checksum
- `secrets` — name, ciphertext, recipients[], updated_at
- `audit_log` — actor, action, target, timestamp

---

## 6. API (agent ↔ hub)

- `POST /enroll` — device pairing; issues machine token, registers age pubkey
- `GET /desired-state?machine=<name>` — merged templates for this machine +
  secret **ciphertexts** for local decrypt (never plaintext)
- `POST /capture` — propose promoting a local change into a layer
- `GET /events` — WebSocket: status heartbeat + push-sync triggers

### Sync flow (agent loop)

```
authenticate
  → fetch desired-state
  → deep-merge layers (base → os → machine)
  → render templates ({{home}}/{{os}}/{{sep}})
  → decrypt + inject secrets
  → diff against on-disk checksums
      clean  → write atomically (backup prior)
      drift  → flag in panel, await user choice
```

Runs on an interval (default 5 min) and on any WebSocket push.

---

## 7. Agent runtime (reliability)

Background sync must work even when the kerminal window is closed.

- Agent runs in kerminal's **main process** with a **system-tray icon** and
  **launch-on-login** (Windows Run key / Linux `~/.config/autostart`). Closing
  the window hides to tray; "Quit" from the tray fully exits.
- One sync on launch, then interval + WebSocket push.
- Hub unreachable → keep last-known-good, retry with backoff, panel shows
  "offline — last synced Xm ago." Nothing breaks; updates just pause.
- All disk writes atomic (temp + rename) with one-deep backup — a crash
  mid-write never corrupts `settings.json`.

---

## 8. Testing

In-process fixtures; no live Railway in the test loop.

- **Unit:** layer deep-merge; template rendering across both OSes; secret-ref
  substitution; `age` encrypt→decrypt round-trip; drift/checksum detection.
- **Integration:** agent `apply` against a temp `HOME` (files land correctly,
  backups created, drift flagged not clobbered); hub API against pglite.
- **Regression:** every fixed bug gets a test.
- **E2E:** cross-machine is manual for phase 1; Playwright deferred until the
  panel UI grows.

---

## 9. Tech stack & deployment

- **Hub:** Node + Fastify or Hono, Postgres via Railway plugin, `Dockerfile` +
  `railway.json`. Deployed to Railway from day one; verification happens against
  the deployed URL, not localhost.
- **Agent / panel:** extends existing kerminal (Electron + `window.kerminal`
  contextBridge). New IPC surface for sync/status; new settings-store keys for
  machine identity + hub URL.
- **Crypto:** `age` via a maintained JS/WASM binding, or shell out to the `age`
  binary if cleaner on Windows (decided during planning).
- **Shared types:** a small shared module between hub and agent keeps the API
  contract honest.

---

## 10. Out of scope (phase 1)

- Scheduled tasks (phase 2)
- Project registry / visibility (phase 3)
- Syncing project-local settings
- Real E2E automation across physical machines
