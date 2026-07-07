# Kerminal — Business Requirements

**Date:** 2026-07-07
**Status:** Summary — derived from the shipped v1 terminal and the approved
Settings-Sync design spec (`docs/superpowers/specs/2026-07-06-settings-sync-design.md`).
**Scope:** Product-level business/functional requirements. Technical design lives
in the settings-sync design spec.

---

## Product vision

A **Windows-first terminal built for AI coding**, evolving into the client for a
**personal cross-machine control plane** that keeps a solo developer's AI-coding
environment consistent, secure, and drift-free across several non-identical
machines.

---

## Business drivers (the "why")

- Work spans **several machines (Windows + Linux)** that are **not identical** and
  **not reliably always-on** (power outages).
- Each machine **drifts**: different Claude Code settings, MCP configs, skills,
  env vars / API keys — and a growing set of **different AI coding agents**
  (Claude Code, Grok, later Codex / Gemini).
- Keeping them in sync **by hand is error-prone and constant**. Eliminating that
  manual toil is the core business value.

---

## Functional requirements

### A. Terminal (v1 — shipped)

1. Real terminal running the local shell (PowerShell) with fast GPU rendering.
2. **Clickable links** open in the default browser.
3. **Full theming**, including **window transparency** and per-color control.
4. **Image + text clipboard** in and out (paste a screenshot → temp file + path
   inserted; drag-and-drop files insert their paths).
5. Distributable as a **branded Windows installer**.

### B. Settings-sync control plane (phase 1 — in progress)

6. **Hub** — a single, always-on source of truth storing desired config,
   encrypted secrets, and the machine registry.
7. **Background agent** inside Kerminal (system-tray + launch-on-login) that keeps
   syncing **even when the terminal window is closed**.
8. **Control panel** UI listing machines, sync status, and drift resolution.
9. **Layered desired-state** merge — `base → os:* → machine:*` — so
   non-identical machines get correct paths/shells instead of a blind file-copy.
10. **Templating** for portability (`{{ home }}`, `{{ os }}`, `{{ sep }}`) — one
    definition renders correctly on each OS.
11. **Secret references** (`${secret:NAME}`) — secret values never live in config
    content and never reach the hub in plaintext.
12. **Per-tool profiles** (Claude Code, Grok, others). Adding an agent is a new
    profile, no schema change. Managed items can be **whole directories** (skills
    / MCP trees), and one canonical instruction document can render into each
    tool's expected filename (`CLAUDE.md` / `AGENTS.md` / `GEMINI.md` / …).
13. **Drift handling** — locally changed files are **flagged, never silently
    clobbered**. The user chooses **overwrite from hub** or **capture up**
    (promote the local change into `base` / `os:*` / `machine:*`).
14. **Enroll / revoke machines** as one-action panel operations.

---

## Non-functional requirements

- **Security — zero-knowledge hub.** Each machine holds two *separate*
  credentials: a **machine token** (authenticates the machine to the hub) and an
  **`age` identity** (decrypts secrets locally). The hub can authenticate a
  machine but **can never read its secrets**. Secrets are stored as `age`
  ciphertext, decrypted only client-side. **No home-rolled crypto** — `age` is the
  audited backend.
- **Reliability.** The hub is authoritative and survives outages (laptops are
  replaceable clients). All disk writes are **atomic (temp + rename) with a
  one-deep backup**, so a crash mid-write never corrupts `settings.json`. Offline
  → keep last-known-good, retry with backoff; nothing breaks, updates just pause.
- **Cost / operations.** Solo-dev scale; optimize for **low cost and low
  maintenance** (Railway hub + Postgres). The zero-knowledge `age` vault is the
  default, behind a **swappable interface** so Infisical / Doppler / 1Password
  could back it later without changing the model.
- **Platform.** Windows + Linux machines. Secret identities held in the OS
  keychain (Windows Credential Manager / libsecret).

---

## Scope & phasing

- **In scope now — phase 1:** settings / env sync (requirements 6–14).
- **Later phases** (same control plane): **(2)** scheduled tasks;
  **(3)** project registry / visibility.
- **Out of scope:** syncing project-local `.claude/settings.local.json`; real
  cross-machine end-to-end automation; deferred terminal **AI features** (chat
  panel, inline command suggestions, Warp-style command blocks).

---

## Key open decision (build vs buy)

A verified build-vs-buy comparison found the **hub + secrets vault** (requirements
6–8, 11) could instead be satisfied by:

- **SOPS + age** (free, serverless, reuses the existing `age` / merge / template
  code) — lowest cost, keeps client-side encryption; or
- **1Password `op` CLI** (paid, but the only managed option with true
  zero-knowledge E2E; native `op://` references + templating + injection).

Both would let the custom **hub** backend be retired while still meeting the
zero-knowledge and low-cost goals. The design spec explicitly anticipates this
("swappable later"). Pricing figures for the managed options remain **unverified**
and should be confirmed on vendor pricing pages before committing.
