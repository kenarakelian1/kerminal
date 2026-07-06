# Settings Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give kerminal a cross-machine settings/env-sync system: a Railway hub as source of truth, a background agent embedded in kerminal that pulls layered/templated config and writes it to disk, and a zero-knowledge `age` secrets vault.

**Architecture:** A small Fastify+Postgres **hub** stores desired config as scoped layers (`base` → `os:*` → `machine:*`) plus `age`-encrypted secret ciphertext. A **sync agent** running in kerminal's Electron main process authenticates to the hub, merges layers for the local OS/machine, renders templates, injects locally-decrypted secrets, and writes files atomically. A **control panel** in the renderer manages machines, config, and secrets. Pure logic (merge/template/secret-ref/age) lives in a `shared/` module imported by both hub and agent.

**Tech Stack:** Node 20+, ESM JavaScript (matches repo — no TypeScript), Vitest, Fastify 4, `pg` 8 (prod) / `@electric-sql/pglite` (test), `age-encryption` (pure-JS age), Electron 31 (`safeStorage`, `Tray`), electron-vite.

## Global Constraints

- **Language:** ESM JavaScript only (`import`/`export`), no TypeScript — match the existing kerminal codebase.
- **Node:** target Node 20+ (Electron 31 bundles Node 20; Railway uses Node 20).
- **Test runner:** Vitest. Unit/integration only, in-process fixtures — never hit a live Railway URL in the test loop.
- **DB access:** all hub DB access goes through a `db` object exposing `query(text, params) -> {rows}` and `exec(sql)`. Tests inject pglite; prod injects a `pg` Pool wrapper. No other DB coupling.
- **Zero-knowledge:** the hub NEVER receives secret plaintext and NEVER performs `age` encryption/decryption. All crypto happens in the agent (main process). Hub stores opaque base64 ciphertext + recipient list only.
- **Secret format:** references are exactly `${secret:NAME}` where `NAME` matches `[A-Z0-9_]+`.
- **Template placeholders:** exactly `{{ home }}`, `{{ os }}`, `{{ sep }}` (whitespace-insensitive inside braces). `os` ∈ `{windows, linux}`.
- **Scopes:** exactly `base`, `os:windows`, `os:linux`, `machine:<name>`. Merge precedence low→high: base, os, machine.
- **Atomic writes:** every managed file is written temp-then-rename with a one-deep `.bak` backup of the prior file.
- **Commit style:** conventional commits; end message bodies with the `Co-Authored-By` trailer used in this repo.
- **Repo:** all code lands in the existing `kerminal` repo. The hub is a self-contained sub-package at `hub/` with its own `package.json`.

---

## File Structure

```
shared/                     # pure logic, imported by hub + agent (no electron/node-only deps)
  contract.js               # constants: SCOPES, ITEM_FORMAT, API paths, scope helpers
  merge.js                  # deepMerge, resolveItem
  template.js               # renderTemplate
  secret-ref.js             # findSecretRefs, substituteSecretRefs
  age.js                    # newIdentity, encryptFor, decryptWith (age-encryption)
hub/
  package.json
  src/db.js                 # pgPool wrapper + pglite-compatible interface
  src/schema.sql            # DDL
  src/migrate.js            # applies schema.sql
  src/auth.js               # machine-token hashing + verification
  src/app.js                # buildApp(db) -> fastify instance (registers routes)
  src/routes/health.js
  src/routes/enroll.js
  src/routes/machines.js
  src/routes/managed-items.js
  src/routes/desired-state.js
  src/routes/secrets.js
  Dockerfile
  railway.json
  test/*.test.js
src/main/sync/
  identity.js               # load/save machine token + age identity via safeStorage
  hub-client.js             # fetch-based hub API client
  applier.js                # resolve+render+inject+diff+atomic-write
  paths.js                  # per-OS target path resolution + template vars
  agent.js                  # SyncAgent: loop, status, apply orchestration
src/main/sync-ipc.js        # ipcMain handlers bridging renderer <-> agent
src/main/tray.js            # system tray + launch-on-login
src/renderer/sync-ui.js     # control-panel rendering + actions
test/*.test.js              # vitest for shared + agent pure logic
vitest.config.js
```

---

## Milestone 0 — Test tooling

### Task 0: Add Vitest to kerminal

**Files:**
- Modify: `package.json` (scripts + devDeps)
- Create: `vitest.config.js`
- Create: `test/smoke.test.js`

**Interfaces:**
- Produces: `npm test` runs Vitest in `run` mode over `test/` and `shared/` and `hub/`.

- [ ] **Step 1: Install Vitest**

Run: `npm i -D vitest@^2`
Expected: adds `vitest` to devDependencies.

- [ ] **Step 2: Create `vitest.config.js`**

```js
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.js', 'shared/**/*.test.js', 'hub/test/**/*.test.js'],
    globals: false
  }
})
```

- [ ] **Step 3: Add test scripts to `package.json`**

Add to `"scripts"`:
```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 4: Create smoke test `test/smoke.test.js`**

```js
import { test, expect } from 'vitest'

test('vitest runs', () => {
  expect(1 + 1).toBe(2)
})
```

- [ ] **Step 5: Run tests**

Run: `npm test`
Expected: 1 passed.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json vitest.config.js test/smoke.test.js
git commit -m "test: add vitest tooling"
```

---

## Milestone 1 — Shared core logic (pure, fully unit-tested)

### Task 1: Contract constants

**Files:**
- Create: `shared/contract.js`
- Test: `shared/contract.test.js`

**Interfaces:**
- Produces:
  - `SCOPES = { BASE:'base', OS_WINDOWS:'os:windows', OS_LINUX:'os:linux' }`
  - `ITEM_FORMAT = { JSON:'json', TEXT:'text', TREE:'tree' }`
  - `API = { HEALTH, ENROLL, MACHINES, MANAGED_ITEMS, DESIRED_STATE, SECRETS }` (string paths)
  - `osScope(os) -> 'os:windows'|'os:linux'`
  - `machineScope(name) -> 'machine:<name>'`
  - `layerOrder(os, machine) -> ['base', osScope(os), machineScope(machine)]`

- [ ] **Step 1: Write failing test `shared/contract.test.js`**

```js
import { test, expect } from 'vitest'
import { SCOPES, ITEM_FORMAT, API, osScope, machineScope, layerOrder } from './contract.js'

test('scope + api constants', () => {
  expect(SCOPES.BASE).toBe('base')
  expect(ITEM_FORMAT.JSON).toBe('json')
  expect(API.DESIRED_STATE).toBe('/desired-state')
})

test('layerOrder is base -> os -> machine', () => {
  expect(osScope('windows')).toBe('os:windows')
  expect(machineScope('thinkpad')).toBe('machine:thinkpad')
  expect(layerOrder('linux', 'thinkpad')).toEqual(['base', 'os:linux', 'machine:thinkpad'])
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- shared/contract.test.js`
Expected: FAIL (Cannot find module './contract.js').

- [ ] **Step 3: Implement `shared/contract.js`**

```js
export const SCOPES = { BASE: 'base', OS_WINDOWS: 'os:windows', OS_LINUX: 'os:linux' }
export const ITEM_FORMAT = { JSON: 'json', TEXT: 'text', TREE: 'tree' }

export const API = {
  HEALTH: '/health',
  ENROLL: '/enroll',
  MACHINES: '/machines',
  MANAGED_ITEMS: '/managed-items',
  DESIRED_STATE: '/desired-state',
  SECRETS: '/secrets'
}

export function osScope(os) {
  if (os !== 'windows' && os !== 'linux') throw new Error(`unsupported os: ${os}`)
  return `os:${os}`
}

export function machineScope(name) {
  return `machine:${name}`
}

export function layerOrder(os, machine) {
  return [SCOPES.BASE, osScope(os), machineScope(machine)]
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- shared/contract.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/contract.js shared/contract.test.js
git commit -m "feat(shared): config contract constants"
```

### Task 2: Layer merge + item resolution

**Files:**
- Create: `shared/merge.js`
- Test: `shared/merge.test.js`

**Interfaces:**
- Consumes: `ITEM_FORMAT` from `shared/contract.js`.
- Produces:
  - `deepMerge(a, b)` — recursive plain-object merge, `b` wins on scalars/arrays.
  - `resolveItem(format, scopedContents)` where `scopedContents` is an **ordered** array (low→high precedence) of `{ scope, content }`:
    - `json`: parse each content string as JSON, deep-merge in order, return the merged **object**.
    - `text`: return the highest-precedence defined content **string**.
    - `tree`: each content is an object map `{ relpath: fileText }`; shallow-merge per relpath, highest wins; return the merged **map**.

- [ ] **Step 1: Write failing test `shared/merge.test.js`**

```js
import { test, expect } from 'vitest'
import { deepMerge, resolveItem } from './merge.js'
import { ITEM_FORMAT } from './contract.js'

test('deepMerge merges nested objects, b wins on scalars', () => {
  expect(deepMerge({ a: 1, n: { x: 1, y: 2 } }, { a: 2, n: { y: 3, z: 4 } }))
    .toEqual({ a: 2, n: { x: 1, y: 3, z: 4 } })
})

test('resolveItem json deep-merges across scopes', () => {
  const out = resolveItem(ITEM_FORMAT.JSON, [
    { scope: 'base', content: '{"permissions":{"allow":["Read"]},"model":"opus"}' },
    { scope: 'machine:pc', content: '{"model":"sonnet"}' }
  ])
  expect(out).toEqual({ permissions: { allow: ['Read'] }, model: 'sonnet' })
})

test('resolveItem text takes highest-precedence defined value', () => {
  const out = resolveItem(ITEM_FORMAT.TEXT, [
    { scope: 'base', content: 'base rules' },
    { scope: 'os:linux', content: 'linux rules' }
  ])
  expect(out).toBe('linux rules')
})

test('resolveItem tree merges per-file, highest wins', () => {
  const out = resolveItem(ITEM_FORMAT.TREE, [
    { scope: 'base', content: JSON.stringify({ 'a.md': 'A', 'b.md': 'B' }) },
    { scope: 'machine:pc', content: JSON.stringify({ 'b.md': 'B2' }) }
  ])
  expect(out).toEqual({ 'a.md': 'A', 'b.md': 'B2' })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- shared/merge.test.js`
Expected: FAIL (Cannot find module './merge.js').

- [ ] **Step 3: Implement `shared/merge.js`**

```js
import { ITEM_FORMAT } from './contract.js'

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function deepMerge(a, b) {
  if (!isPlainObject(a) || !isPlainObject(b)) return b
  const out = { ...a }
  for (const k of Object.keys(b)) {
    out[k] = isPlainObject(a[k]) && isPlainObject(b[k]) ? deepMerge(a[k], b[k]) : b[k]
  }
  return out
}

export function resolveItem(format, scopedContents) {
  if (format === ITEM_FORMAT.JSON) {
    return scopedContents.reduce((acc, { content }) => deepMerge(acc, JSON.parse(content)), {})
  }
  if (format === ITEM_FORMAT.TEXT) {
    if (scopedContents.length === 0) return undefined
    return scopedContents[scopedContents.length - 1].content
  }
  if (format === ITEM_FORMAT.TREE) {
    return scopedContents.reduce((acc, { content }) => ({ ...acc, ...JSON.parse(content) }), {})
  }
  throw new Error(`unknown format: ${format}`)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- shared/merge.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add shared/merge.js shared/merge.test.js
git commit -m "feat(shared): layer merge + item resolution"
```

### Task 3: Template rendering

**Files:**
- Create: `shared/template.js`
- Test: `shared/template.test.js`

**Interfaces:**
- Produces: `renderTemplate(str, vars)` replacing `{{ key }}` (whitespace-insensitive) with `vars[key]`; unknown keys are left verbatim.

- [ ] **Step 1: Write failing test `shared/template.test.js`**

```js
import { test, expect } from 'vitest'
import { renderTemplate } from './template.js'

test('renders known vars, leaves unknown intact', () => {
  const vars = { home: '/home/ken', os: 'linux', sep: '/' }
  expect(renderTemplate('{{ home }}{{sep}}.claude', vars)).toBe('/home/ken/.claude')
  expect(renderTemplate('os={{os}}', vars)).toBe('os=linux')
  expect(renderTemplate('{{ unknown }}', vars)).toBe('{{ unknown }}')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- shared/template.test.js`
Expected: FAIL (Cannot find module './template.js').

- [ ] **Step 3: Implement `shared/template.js`**

```js
export function renderTemplate(str, vars) {
  return str.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, key) => (key in vars ? String(vars[key]) : m))
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- shared/template.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/template.js shared/template.test.js
git commit -m "feat(shared): template rendering"
```

### Task 4: Secret-reference substitution

**Files:**
- Create: `shared/secret-ref.js`
- Test: `shared/secret-ref.test.js`

**Interfaces:**
- Produces:
  - `findSecretRefs(str) -> string[]` (unique names, in first-seen order).
  - `substituteSecretRefs(str, secrets)` — replaces `${secret:NAME}`; throws `Error('missing secret: NAME')` if a referenced name is absent from `secrets`.

- [ ] **Step 1: Write failing test `shared/secret-ref.test.js`**

```js
import { test, expect } from 'vitest'
import { findSecretRefs, substituteSecretRefs } from './secret-ref.js'

test('findSecretRefs returns unique names', () => {
  expect(findSecretRefs('${secret:A_KEY} and ${secret:B} and ${secret:A_KEY}'))
    .toEqual(['A_KEY', 'B'])
})

test('substituteSecretRefs replaces from map', () => {
  expect(substituteSecretRefs('key=${secret:A_KEY}', { A_KEY: 'xyz' })).toBe('key=xyz')
})

test('substituteSecretRefs throws on missing', () => {
  expect(() => substituteSecretRefs('${secret:MISSING}', {})).toThrow('missing secret: MISSING')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- shared/secret-ref.test.js`
Expected: FAIL (Cannot find module './secret-ref.js').

- [ ] **Step 3: Implement `shared/secret-ref.js`**

```js
const REF = /\$\{secret:([A-Z0-9_]+)\}/g

export function findSecretRefs(str) {
  const seen = []
  for (const m of str.matchAll(REF)) if (!seen.includes(m[1])) seen.push(m[1])
  return seen
}

export function substituteSecretRefs(str, secrets) {
  return str.replace(REF, (_m, name) => {
    if (!(name in secrets)) throw new Error(`missing secret: ${name}`)
    return secrets[name]
  })
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- shared/secret-ref.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add shared/secret-ref.js shared/secret-ref.test.js
git commit -m "feat(shared): secret-reference substitution"
```

### Task 5: `age` crypto wrapper

**Files:**
- Create: `shared/age.js`
- Test: `shared/age.test.js`

**Interfaces:**
- Consumes: the `age-encryption` npm package.
- Produces (all async):
  - `newIdentity() -> { identity: string, recipient: string }`
  - `encryptFor(recipients: string[], plaintext: string) -> string` (base64 of the age ciphertext)
  - `decryptWith(identity: string, ciphertextB64: string) -> string`

> **Install note:** `age-encryption`'s named exports have shifted across versions. This task is TDD precisely so the round-trip test catches an API mismatch — if the import fails, inspect `node_modules/age-encryption` exports and adapt the three wrapper calls. Keep the wrapper's own signatures exactly as above; only the internal library calls may change.

- [ ] **Step 1: Install `age-encryption`**

Run: `npm i age-encryption`
Expected: added to dependencies.

- [ ] **Step 2: Write failing test `shared/age.test.js`**

```js
import { test, expect } from 'vitest'
import { newIdentity, encryptFor, decryptWith } from './age.js'

test('encrypt to a recipient, decrypt with its identity', async () => {
  const { identity, recipient } = await newIdentity()
  const ct = await encryptFor([recipient], 'super-secret-value')
  expect(typeof ct).toBe('string')
  expect(await decryptWith(identity, ct)).toBe('super-secret-value')
})

test('multi-recipient: either identity decrypts', async () => {
  const a = await newIdentity()
  const b = await newIdentity()
  const ct = await encryptFor([a.recipient, b.recipient], 'shared')
  expect(await decryptWith(a.identity, ct)).toBe('shared')
  expect(await decryptWith(b.identity, ct)).toBe('shared')
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- shared/age.test.js`
Expected: FAIL (Cannot find module './age.js').

- [ ] **Step 4: Implement `shared/age.js`**

```js
import { Encrypter, Decrypter, generateIdentity, identityToRecipient } from 'age-encryption'

export async function newIdentity() {
  const identity = await generateIdentity()
  const recipient = await identityToRecipient(identity)
  return { identity, recipient }
}

export async function encryptFor(recipients, plaintext) {
  const enc = new Encrypter()
  for (const r of recipients) enc.addRecipient(r)
  const bytes = await enc.encrypt(plaintext)
  return Buffer.from(bytes).toString('base64')
}

export async function decryptWith(identity, ciphertextB64) {
  const dec = new Decrypter()
  dec.addIdentity(identity)
  const out = await dec.decrypt(Buffer.from(ciphertextB64, 'base64'), 'text')
  return out
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- shared/age.test.js`
Expected: PASS (2 tests). If the import throws, adapt the library calls per the install note, keeping wrapper signatures.

- [ ] **Step 6: Commit**

```bash
git add shared/age.js shared/age.test.js package.json package-lock.json
git commit -m "feat(shared): age encrypt/decrypt wrapper"
```

---

## Milestone 2 — Hub foundation

### Task 6: Hub package + DB wrapper + schema + migration

**Files:**
- Create: `hub/package.json`
- Create: `hub/src/db.js`
- Create: `hub/src/schema.sql`
- Create: `hub/src/migrate.js`
- Test: `hub/test/migrate.test.js`

**Interfaces:**
- Produces:
  - `pgDb(connectionString) -> { query(text, params), exec(sql), close() }` (prod, `pg`).
  - `migrate(db) -> Promise<void>` applies `schema.sql` (idempotent via `IF NOT EXISTS`).
  - Test helper `pgliteDb() -> db` lives in the test file, wrapping `@electric-sql/pglite` to the same `{ query, exec, close }` interface.
- Schema tables: `machines`, `managed_items`, `secrets`, `audit_log` (columns per spec §5).

- [ ] **Step 1: Create `hub/package.json`**

```json
{
  "name": "kerminal-hub",
  "version": "0.1.0",
  "type": "module",
  "private": true,
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js"
  },
  "dependencies": {
    "fastify": "^4.28.0",
    "pg": "^8.12.0"
  }
}
```

- [ ] **Step 2: Install hub deps + pglite for tests**

Run: `cd hub && npm i && npm i -D @electric-sql/pglite && cd ..`
Expected: `hub/node_modules` created.

- [ ] **Step 3: Create `hub/src/schema.sql`**

```sql
CREATE TABLE IF NOT EXISTS machines (
  id                 TEXT PRIMARY KEY,
  name               TEXT UNIQUE NOT NULL,
  os                 TEXT NOT NULL,
  age_pubkey         TEXT NOT NULL,
  machine_token_hash TEXT NOT NULL,
  last_seen          TIMESTAMPTZ,
  status             TEXT NOT NULL DEFAULT 'online',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS managed_items (
  id                   TEXT PRIMARY KEY,
  tool                 TEXT NOT NULL,
  item_key             TEXT NOT NULL,
  target_path_template TEXT NOT NULL,
  kind                 TEXT NOT NULL,
  format               TEXT NOT NULL,
  scope                TEXT NOT NULL,
  content              TEXT NOT NULL,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_key, scope)
);

CREATE TABLE IF NOT EXISTS secrets (
  name       TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  recipients TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        BIGSERIAL PRIMARY KEY,
  actor     TEXT,
  action    TEXT NOT NULL,
  target    TEXT,
  at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- [ ] **Step 4: Create `hub/src/db.js`**

```js
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import pg from 'pg'

const here = dirname(fileURLToPath(import.meta.url))
export const SCHEMA_PATH = join(here, 'schema.sql')
export const schemaSql = () => readFileSync(SCHEMA_PATH, 'utf-8')

export function pgDb(connectionString) {
  const pool = new pg.Pool({ connectionString })
  return {
    query: (text, params) => pool.query(text, params),
    exec: (sql) => pool.query(sql),
    close: () => pool.end()
  }
}
```

- [ ] **Step 5: Create `hub/src/migrate.js`**

```js
import { schemaSql } from './db.js'

export async function migrate(db) {
  await db.exec(schemaSql())
}
```

- [ ] **Step 6: Write failing test `hub/test/migrate.test.js`**

```js
import { test, expect, beforeAll, afterAll } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { schemaSql } from '../src/db.js'
import { migrate } from '../src/migrate.js'

export function pgliteDb() {
  const pg = new PGlite()
  return {
    query: (text, params) => pg.query(text, params),
    exec: (sql) => pg.exec(sql),
    close: () => pg.close()
  }
}

let db
beforeAll(async () => { db = pgliteDb(); await migrate(db) })
afterAll(async () => { await db.close() })

test('schema creates the four tables', async () => {
  const { rows } = await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name"
  )
  const names = rows.map(r => r.table_name)
  expect(names).toEqual(['audit_log', 'machines', 'managed_items', 'secrets'])
})

test('migrate is idempotent', async () => {
  await migrate(db)
  expect(schemaSql()).toContain('IF NOT EXISTS')
})
```

- [ ] **Step 7: Run test**

Run: `npm test -- hub/test/migrate.test.js`
Expected: PASS (2 tests).

- [ ] **Step 8: Commit**

```bash
git add hub/package.json hub/package-lock.json hub/src/db.js hub/src/schema.sql hub/src/migrate.js hub/test/migrate.test.js
git commit -m "feat(hub): db wrapper, schema, migration"
```

> **Note for later tasks:** the `pgliteDb()` helper defined in this test file is copied into a shared test helper in Task 7 Step 1 (`hub/test/helpers.js`) so every hub test uses one implementation.

### Task 7: Fastify app factory + health route + test helper

**Files:**
- Create: `hub/test/helpers.js`
- Create: `hub/src/app.js`
- Create: `hub/src/routes/health.js`
- Test: `hub/test/health.test.js`

**Interfaces:**
- Consumes: `migrate`, `API.HEALTH`.
- Produces:
  - `buildApp(db) -> fastify` (registers all routes; later tasks add to this file).
  - `hub/test/helpers.js` exporting `pgliteDb()` and `makeApp()` (returns `{ app, db }` with schema migrated).

- [ ] **Step 1: Create `hub/test/helpers.js`**

```js
import { PGlite } from '@electric-sql/pglite'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'

export function pgliteDb() {
  const pg = new PGlite()
  return {
    query: (text, params) => pg.query(text, params),
    exec: (sql) => pg.exec(sql),
    close: () => pg.close()
  }
}

export async function makeApp() {
  const db = pgliteDb()
  await migrate(db)
  const app = buildApp(db)
  await app.ready()
  return { app, db }
}
```

- [ ] **Step 2: Write failing test `hub/test/health.test.js`**

```js
import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

test('GET /health returns ok', async () => {
  const { app } = await makeApp()
  const res = await app.inject({ method: 'GET', url: '/health' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ ok: true })
  await app.close()
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- hub/test/health.test.js`
Expected: FAIL (Cannot find module '../src/app.js').

- [ ] **Step 4: Create `hub/src/routes/health.js`**

```js
export default async function healthRoutes(app) {
  app.get('/health', async () => ({ ok: true }))
}
```

- [ ] **Step 5: Create `hub/src/app.js`**

```js
import Fastify from 'fastify'
import healthRoutes from './routes/health.js'

export function buildApp(db) {
  const app = Fastify({ logger: false })
  app.decorate('db', db)
  app.register(healthRoutes)
  return app
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm test -- hub/test/health.test.js`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add hub/src/app.js hub/src/routes/health.js hub/test/helpers.js hub/test/health.test.js
git commit -m "feat(hub): fastify app factory + health route"
```

---

## Milestone 3 — Enrollment & auth

### Task 8: Token hashing + auth helper

**Files:**
- Create: `hub/src/auth.js`
- Test: `hub/test/auth.test.js`

**Interfaces:**
- Produces:
  - `hashToken(token) -> string` (sha256 hex).
  - `newToken() -> string` (32 random bytes, base64url).
  - `authenticate(db, req) -> machineRow` — reads `x-machine-id` + `x-machine-token` headers, verifies hash, returns the machine row; throws `Error('unauthorized')` otherwise.

- [ ] **Step 1: Write failing test `hub/test/auth.test.js`**

```js
import { test, expect } from 'vitest'
import { hashToken, newToken } from '../src/auth.js'

test('newToken is random and hashable', () => {
  const a = newToken(); const b = newToken()
  expect(a).not.toBe(b)
  expect(hashToken(a)).toHaveLength(64)
  expect(hashToken(a)).toBe(hashToken(a))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- hub/test/auth.test.js`
Expected: FAIL (Cannot find module '../src/auth.js').

- [ ] **Step 3: Implement `hub/src/auth.js`**

```js
import { createHash, randomBytes } from 'crypto'

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

export function newToken() {
  return randomBytes(32).toString('base64url')
}

export async function authenticate(db, req) {
  const id = req.headers['x-machine-id']
  const token = req.headers['x-machine-token']
  if (!id || !token) throw new Error('unauthorized')
  const { rows } = await db.query('SELECT * FROM machines WHERE id=$1', [id])
  const machine = rows[0]
  if (!machine || machine.machine_token_hash !== hashToken(token)) throw new Error('unauthorized')
  return machine
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- hub/test/auth.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add hub/src/auth.js hub/test/auth.test.js
git commit -m "feat(hub): token hashing + auth helper"
```

### Task 9: Enrollment route

**Files:**
- Create: `hub/src/routes/enroll.js`
- Modify: `hub/src/app.js` (register route)
- Test: `hub/test/enroll.test.js`

**Interfaces:**
- Consumes: `newToken`, `hashToken`, `API.ENROLL`.
- Produces: `POST /enroll` with body `{ name, os, agePubkey }` → inserts a machine (id = random uuid-ish), returns `{ id, token }` (token shown once). Re-enrolling an existing `name` rotates its token and updates `os`/`agePubkey`.

- [ ] **Step 1: Write failing test `hub/test/enroll.test.js`**

```js
import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

test('POST /enroll registers a machine and returns a one-time token', async () => {
  const { app, db } = await makeApp()
  const res = await app.inject({
    method: 'POST', url: '/enroll',
    payload: { name: 'thinkpad', os: 'linux', agePubkey: 'age1xxx' }
  })
  expect(res.statusCode).toBe(200)
  const body = res.json()
  expect(body.id).toBeTruthy()
  expect(body.token).toBeTruthy()

  const { rows } = await db.query('SELECT name, os, age_pubkey FROM machines WHERE id=$1', [body.id])
  expect(rows[0]).toMatchObject({ name: 'thinkpad', os: 'linux', age_pubkey: 'age1xxx' })
  await app.close()
})

test('re-enrolling same name rotates token, keeps one row', async () => {
  const { app, db } = await makeApp()
  await app.inject({ method: 'POST', url: '/enroll', payload: { name: 'pc', os: 'windows', agePubkey: 'age1a' } })
  const second = await app.inject({ method: 'POST', url: '/enroll', payload: { name: 'pc', os: 'windows', agePubkey: 'age1b' } })
  expect(second.statusCode).toBe(200)
  const { rows } = await db.query("SELECT COUNT(*)::int AS c FROM machines WHERE name='pc'")
  expect(rows[0].c).toBe(1)
  await app.close()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- hub/test/enroll.test.js`
Expected: FAIL (404 — route not registered).

- [ ] **Step 3: Implement `hub/src/routes/enroll.js`**

```js
import { randomUUID } from 'crypto'
import { newToken, hashToken } from '../auth.js'

export default async function enrollRoutes(app) {
  app.post('/enroll', async (req, reply) => {
    const { name, os, agePubkey } = req.body || {}
    if (!name || !os || !agePubkey) return reply.code(400).send({ error: 'name, os, agePubkey required' })
    const token = newToken()
    const hash = hashToken(token)
    const { rows } = await app.db.query('SELECT id FROM machines WHERE name=$1', [name])
    let id
    if (rows[0]) {
      id = rows[0].id
      await app.db.query(
        'UPDATE machines SET os=$1, age_pubkey=$2, machine_token_hash=$3, status=$4 WHERE id=$5',
        [os, agePubkey, hash, 'online', id]
      )
    } else {
      id = randomUUID()
      await app.db.query(
        'INSERT INTO machines (id, name, os, age_pubkey, machine_token_hash) VALUES ($1,$2,$3,$4,$5)',
        [id, name, os, agePubkey, hash]
      )
    }
    await app.db.query('INSERT INTO audit_log (actor, action, target) VALUES ($1,$2,$3)', [name, 'enroll', id])
    return { id, token }
  })
}
```

- [ ] **Step 4: Register in `hub/src/app.js`**

Add import and registration:
```js
import enrollRoutes from './routes/enroll.js'
```
and inside `buildApp`, after `app.register(healthRoutes)`:
```js
  app.register(enrollRoutes)
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- hub/test/enroll.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add hub/src/routes/enroll.js hub/src/app.js hub/test/enroll.test.js
git commit -m "feat(hub): machine enrollment route"
```

### Task 10: Machines listing route (authenticated)

**Files:**
- Create: `hub/src/routes/machines.js`
- Modify: `hub/src/app.js`
- Test: `hub/test/machines.test.js`

**Interfaces:**
- Consumes: `authenticate`, `API.MACHINES`.
- Produces: `GET /machines` (auth required) → `{ machines: [{ id, name, os, agePubkey, lastSeen, status }] }`; also updates the caller's `last_seen`. Unauthenticated → 401.

- [ ] **Step 1: Write failing test `hub/test/machines.test.js`**

```js
import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

async function enroll(app, name, os = 'linux') {
  const res = await app.inject({ method: 'POST', url: '/enroll', payload: { name, os, agePubkey: 'age1' + name } })
  return res.json()
}

test('GET /machines requires auth', async () => {
  const { app } = await makeApp()
  const res = await app.inject({ method: 'GET', url: '/machines' })
  expect(res.statusCode).toBe(401)
  await app.close()
})

test('GET /machines lists all machines for an authed caller', async () => {
  const { app } = await makeApp()
  const a = await enroll(app, 'pc', 'windows')
  await enroll(app, 'thinkpad', 'linux')
  const res = await app.inject({
    method: 'GET', url: '/machines',
    headers: { 'x-machine-id': a.id, 'x-machine-token': a.token }
  })
  expect(res.statusCode).toBe(200)
  const names = res.json().machines.map(m => m.name).sort()
  expect(names).toEqual(['pc', 'thinkpad'])
  await app.close()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- hub/test/machines.test.js`
Expected: FAIL (404).

- [ ] **Step 3: Implement `hub/src/routes/machines.js`**

```js
import { authenticate } from '../auth.js'

export default async function machinesRoutes(app) {
  app.get('/machines', async (req, reply) => {
    let me
    try { me = await authenticate(app.db, req) } catch { return reply.code(401).send({ error: 'unauthorized' }) }
    await app.db.query('UPDATE machines SET last_seen=now(), status=$1 WHERE id=$2', ['online', me.id])
    const { rows } = await app.db.query(
      'SELECT id, name, os, age_pubkey, last_seen, status FROM machines ORDER BY name'
    )
    return {
      machines: rows.map(r => ({
        id: r.id, name: r.name, os: r.os, agePubkey: r.age_pubkey,
        lastSeen: r.last_seen, status: r.status
      }))
    }
  })
}
```

- [ ] **Step 4: Register in `hub/src/app.js`**

```js
import machinesRoutes from './routes/machines.js'
```
and:
```js
  app.register(machinesRoutes)
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- hub/test/machines.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add hub/src/routes/machines.js hub/src/app.js hub/test/machines.test.js
git commit -m "feat(hub): authenticated machines listing"
```

---

## Milestone 4 — Managed items & desired-state

### Task 11: Managed-items upsert + list route

**Files:**
- Create: `hub/src/routes/managed-items.js`
- Modify: `hub/src/app.js`
- Test: `hub/test/managed-items.test.js`

**Interfaces:**
- Consumes: `authenticate`, `API.MANAGED_ITEMS`.
- Produces (auth required):
  - `PUT /managed-items` body `{ tool, itemKey, targetPathTemplate, kind, format, scope, content }` → upsert on `(item_key, scope)`; returns `{ id }`.
  - `GET /managed-items` → `{ items: [...] }` (all rows, camelCased).

- [ ] **Step 1: Write failing test `hub/test/managed-items.test.js`**

```js
import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

async function authHeaders(app) {
  const r = await app.inject({ method: 'POST', url: '/enroll', payload: { name: 'pc', os: 'windows', agePubkey: 'age1pc' } })
  const { id, token } = r.json()
  return { 'x-machine-id': id, 'x-machine-token': token }
}

test('PUT upserts a managed item; GET lists it', async () => {
  const { app } = await makeApp()
  const headers = await authHeaders(app)
  const put = await app.inject({
    method: 'PUT', url: '/managed-items', headers,
    payload: {
      tool: 'claude-code', itemKey: 'claude.settings', targetPathTemplate: '{{home}}{{sep}}.claude{{sep}}settings.json',
      kind: 'file', format: 'json', scope: 'base', content: '{"model":"opus"}'
    }
  })
  expect(put.statusCode).toBe(200)

  // upsert (same key+scope) does not duplicate
  await app.inject({
    method: 'PUT', url: '/managed-items', headers,
    payload: {
      tool: 'claude-code', itemKey: 'claude.settings', targetPathTemplate: '{{home}}{{sep}}.claude{{sep}}settings.json',
      kind: 'file', format: 'json', scope: 'base', content: '{"model":"sonnet"}'
    }
  })

  const list = await app.inject({ method: 'GET', url: '/managed-items', headers })
  const items = list.json().items.filter(i => i.itemKey === 'claude.settings')
  expect(items).toHaveLength(1)
  expect(items[0].content).toBe('{"model":"sonnet"}')
  await app.close()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- hub/test/managed-items.test.js`
Expected: FAIL (404).

- [ ] **Step 3: Implement `hub/src/routes/managed-items.js`**

```js
import { randomUUID } from 'crypto'
import { authenticate } from '../auth.js'

async function requireAuth(app, req, reply) {
  try { return await authenticate(app.db, req) } catch { reply.code(401).send({ error: 'unauthorized' }); return null }
}

export default async function managedItemsRoutes(app) {
  app.put('/managed-items', async (req, reply) => {
    const me = await requireAuth(app, req, reply); if (!me) return
    const { tool, itemKey, targetPathTemplate, kind, format, scope, content } = req.body || {}
    if (!tool || !itemKey || !targetPathTemplate || !kind || !format || !scope || content == null)
      return reply.code(400).send({ error: 'missing fields' })
    const { rows } = await app.db.query('SELECT id FROM managed_items WHERE item_key=$1 AND scope=$2', [itemKey, scope])
    let id
    if (rows[0]) {
      id = rows[0].id
      await app.db.query(
        'UPDATE managed_items SET tool=$1, target_path_template=$2, kind=$3, format=$4, content=$5, updated_at=now() WHERE id=$6',
        [tool, targetPathTemplate, kind, format, content, id]
      )
    } else {
      id = randomUUID()
      await app.db.query(
        'INSERT INTO managed_items (id, tool, item_key, target_path_template, kind, format, scope, content) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, tool, itemKey, targetPathTemplate, kind, format, scope, content]
      )
    }
    return { id }
  })

  app.get('/managed-items', async (req, reply) => {
    const me = await requireAuth(app, req, reply); if (!me) return
    const { rows } = await app.db.query('SELECT * FROM managed_items ORDER BY item_key, scope')
    return {
      items: rows.map(r => ({
        id: r.id, tool: r.tool, itemKey: r.item_key, targetPathTemplate: r.target_path_template,
        kind: r.kind, format: r.format, scope: r.scope, content: r.content
      }))
    }
  })
}
```

- [ ] **Step 4: Register in `hub/src/app.js`**

```js
import managedItemsRoutes from './routes/managed-items.js'
```
and:
```js
  app.register(managedItemsRoutes)
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- hub/test/managed-items.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add hub/src/routes/managed-items.js hub/src/app.js hub/test/managed-items.test.js
git commit -m "feat(hub): managed-items upsert + list"
```

### Task 12: Desired-state route (server-side layer grouping)

**Files:**
- Create: `hub/src/routes/desired-state.js`
- Modify: `hub/src/app.js`
- Test: `hub/test/desired-state.test.js`

**Interfaces:**
- Consumes: `authenticate`, `layerOrder` from `../../shared/contract.js`, `API.DESIRED_STATE`.
- Produces: `GET /desired-state` (auth; uses caller's `name`+`os`) → `{ items: [{ itemKey, tool, targetPathTemplate, kind, format, layers: [{scope, content}] }] }` where `layers` are **ordered** base→os→machine and only include scopes relevant to this machine. The agent does the actual merge/render.

- [ ] **Step 1: Write failing test `hub/test/desired-state.test.js`**

```js
import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

async function auth(app, name, os) {
  const r = await app.inject({ method: 'POST', url: '/enroll', payload: { name, os, agePubkey: 'age1' + name } })
  const { id, token } = r.json()
  return { 'x-machine-id': id, 'x-machine-token': token }
}
async function putItem(app, headers, scope, content) {
  await app.inject({
    method: 'PUT', url: '/managed-items', headers,
    payload: { tool: 'claude-code', itemKey: 'claude.settings', targetPathTemplate: 't', kind: 'file', format: 'json', scope, content }
  })
}

test('desired-state returns ordered layers relevant to this machine only', async () => {
  const { app } = await makeApp()
  const h = await auth(app, 'pc', 'windows')
  await putItem(app, h, 'base', '{"a":1}')
  await putItem(app, h, 'os:windows', '{"b":2}')
  await putItem(app, h, 'os:linux', '{"never":true}')
  await putItem(app, h, 'machine:pc', '{"c":3}')

  const res = await app.inject({ method: 'GET', url: '/desired-state', headers: h })
  expect(res.statusCode).toBe(200)
  const item = res.json().items.find(i => i.itemKey === 'claude.settings')
  expect(item.layers.map(l => l.scope)).toEqual(['base', 'os:windows', 'machine:pc'])
  expect(item.layers.map(l => l.content)).toEqual(['{"a":1}', '{"b":2}', '{"c":3}'])
  await app.close()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- hub/test/desired-state.test.js`
Expected: FAIL (404).

- [ ] **Step 3: Implement `hub/src/routes/desired-state.js`**

```js
import { authenticate } from '../auth.js'
import { layerOrder } from '../../../shared/contract.js'

export default async function desiredStateRoutes(app) {
  app.get('/desired-state', async (req, reply) => {
    let me
    try { me = await authenticate(app.db, req) } catch { return reply.code(401).send({ error: 'unauthorized' }) }
    const order = layerOrder(me.os, me.name) // ['base','os:<os>','machine:<name>']
    const { rows } = await app.db.query('SELECT * FROM managed_items WHERE scope = ANY($1)', [order])

    const byKey = new Map()
    for (const r of rows) {
      if (!byKey.has(r.item_key)) {
        byKey.set(r.item_key, {
          itemKey: r.item_key, tool: r.tool, targetPathTemplate: r.target_path_template,
          kind: r.kind, format: r.format, _scopes: new Map()
        })
      }
      byKey.get(r.item_key)._scopes.set(r.scope, r.content)
    }
    const items = [...byKey.values()].map(it => {
      const layers = order
        .filter(s => it._scopes.has(s))
        .map(s => ({ scope: s, content: it._scopes.get(s) }))
      const { _scopes, ...rest } = it
      return { ...rest, layers }
    })
    return { items }
  })
}
```

- [ ] **Step 4: Register in `hub/src/app.js`**

```js
import desiredStateRoutes from './routes/desired-state.js'
```
and:
```js
  app.register(desiredStateRoutes)
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- hub/test/desired-state.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add hub/src/routes/desired-state.js hub/src/app.js hub/test/desired-state.test.js
git commit -m "feat(hub): desired-state layer grouping per machine"
```

---

## Milestone 5 — Secrets storage (opaque)

### Task 13: Secrets store + fetch routes

**Files:**
- Create: `hub/src/routes/secrets.js`
- Modify: `hub/src/app.js`
- Test: `hub/test/secrets.test.js`

**Interfaces:**
- Consumes: `authenticate`, `API.SECRETS`.
- Produces (auth required; hub stores opaque strings, does NOT crypt):
  - `PUT /secrets` body `{ name, ciphertext, recipients: string[] }` → upsert by `name`.
  - `GET /secrets` → `{ secrets: [{ name, ciphertext, recipients, updatedAt }] }`.
  - `GET /secrets/recipients` → `{ recipients: string[] }` — the age pubkeys of all machines (used client-side to encrypt before `PUT`).

- [ ] **Step 1: Write failing test `hub/test/secrets.test.js`**

```js
import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

async function auth(app, name, pub) {
  const r = await app.inject({ method: 'POST', url: '/enroll', payload: { name, os: 'linux', agePubkey: pub } })
  const { id, token } = r.json()
  return { 'x-machine-id': id, 'x-machine-token': token }
}

test('recipients lists all machine pubkeys', async () => {
  const { app } = await makeApp()
  const h = await auth(app, 'pc', 'age1pc')
  await auth(app, 'thinkpad', 'age1tp')
  const res = await app.inject({ method: 'GET', url: '/secrets/recipients', headers: h })
  expect(res.json().recipients.sort()).toEqual(['age1pc', 'age1tp'])
  await app.close()
})

test('PUT then GET a secret round-trips opaque ciphertext', async () => {
  const { app } = await makeApp()
  const h = await auth(app, 'pc', 'age1pc')
  await app.inject({
    method: 'PUT', url: '/secrets', headers: h,
    payload: { name: 'ANTHROPIC_API_KEY', ciphertext: 'BASE64CT', recipients: ['age1pc'] }
  })
  const res = await app.inject({ method: 'GET', url: '/secrets', headers: h })
  const s = res.json().secrets.find(x => x.name === 'ANTHROPIC_API_KEY')
  expect(s.ciphertext).toBe('BASE64CT')
  expect(s.recipients).toEqual(['age1pc'])
  await app.close()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- hub/test/secrets.test.js`
Expected: FAIL (404).

- [ ] **Step 3: Implement `hub/src/routes/secrets.js`**

```js
import { authenticate } from '../auth.js'

async function requireAuth(app, req, reply) {
  try { return await authenticate(app.db, req) } catch { reply.code(401).send({ error: 'unauthorized' }); return null }
}

export default async function secretsRoutes(app) {
  app.get('/secrets/recipients', async (req, reply) => {
    if (!(await requireAuth(app, req, reply))) return
    const { rows } = await app.db.query('SELECT age_pubkey FROM machines ORDER BY age_pubkey')
    return { recipients: rows.map(r => r.age_pubkey) }
  })

  app.put('/secrets', async (req, reply) => {
    if (!(await requireAuth(app, req, reply))) return
    const { name, ciphertext, recipients } = req.body || {}
    if (!name || !ciphertext || !Array.isArray(recipients)) return reply.code(400).send({ error: 'missing fields' })
    const recJson = JSON.stringify(recipients)
    const { rows } = await app.db.query('SELECT name FROM secrets WHERE name=$1', [name])
    if (rows[0]) {
      await app.db.query('UPDATE secrets SET ciphertext=$1, recipients=$2, updated_at=now() WHERE name=$3', [ciphertext, recJson, name])
    } else {
      await app.db.query('INSERT INTO secrets (name, ciphertext, recipients) VALUES ($1,$2,$3)', [name, ciphertext, recJson])
    }
    return { ok: true }
  })

  app.get('/secrets', async (req, reply) => {
    if (!(await requireAuth(app, req, reply))) return
    const { rows } = await app.db.query('SELECT name, ciphertext, recipients, updated_at FROM secrets ORDER BY name')
    return {
      secrets: rows.map(r => ({
        name: r.name, ciphertext: r.ciphertext, recipients: JSON.parse(r.recipients), updatedAt: r.updated_at
      }))
    }
  })
}
```

- [ ] **Step 4: Register in `hub/src/app.js`**

```js
import secretsRoutes from './routes/secrets.js'
```
and:
```js
  app.register(secretsRoutes)
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- hub/test/secrets.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add hub/src/routes/secrets.js hub/src/app.js hub/test/secrets.test.js
git commit -m "feat(hub): opaque secrets store + recipients"
```

### Task 14: Hub server entrypoint

**Files:**
- Create: `hub/src/server.js`
- Test: none (thin wiring; covered by manual Railway smoke later)

**Interfaces:**
- Consumes: `pgDb`, `migrate`, `buildApp`.
- Produces: a runnable server reading `DATABASE_URL` and `PORT` from env, migrating on boot, listening on `0.0.0.0`.

- [ ] **Step 1: Implement `hub/src/server.js`**

```js
import { pgDb } from './db.js'
import { migrate } from './migrate.js'
import { buildApp } from './app.js'

const db = pgDb(process.env.DATABASE_URL)
await migrate(db)
const app = buildApp(db)
const port = Number(process.env.PORT || 3000)
await app.listen({ host: '0.0.0.0', port })
console.log(`[hub] listening on ${port}`)
```

- [ ] **Step 2: Sanity-check it imports (no DB connection made until listen)**

Run: `node --check hub/src/server.js`
Expected: no output (syntax OK).

- [ ] **Step 3: Commit**

```bash
git add hub/src/server.js
git commit -m "feat(hub): server entrypoint with migrate-on-boot"
```

---

## Milestone 6 — Agent identity & crypto (main process)

### Task 15: Machine identity storage

**Files:**
- Create: `src/main/sync/identity.js`
- Test: `test/identity.test.js`

**Interfaces:**
- Produces:
  - `loadIdentity(dir) -> { machineId, token, ageIdentity, agePubkey } | null` — reads `<dir>/sync-identity.json`, decrypting with a provided codec.
  - `saveIdentity(dir, identity, codec) -> void`.
  - The `codec` param abstracts Electron `safeStorage` so tests can inject a plaintext codec: `{ encrypt(str)->Buffer, decrypt(buf)->str }`.

> Electron's `safeStorage` isn't available in Vitest (no Electron runtime), so `identity.js` takes a `codec`. The real `safeStorage` codec is wired in `sync-ipc.js` (Task 20).

- [ ] **Step 1: Write failing test `test/identity.test.js`**

```js
import { test, expect } from 'vitest'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { loadIdentity, saveIdentity } from '../src/main/sync/identity.js'

const plainCodec = {
  encrypt: (s) => Buffer.from(s, 'utf-8'),
  decrypt: (b) => Buffer.from(b).toString('utf-8')
}

test('save then load round-trips identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kid-'))
  expect(loadIdentity(dir, plainCodec)).toBeNull()
  const id = { machineId: 'm1', token: 'tok', ageIdentity: 'AGE-SECRET', agePubkey: 'age1pub' }
  saveIdentity(dir, id, plainCodec)
  expect(loadIdentity(dir, plainCodec)).toEqual(id)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/identity.test.js`
Expected: FAIL (Cannot find module).

- [ ] **Step 3: Implement `src/main/sync/identity.js`**

```js
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

function file(dir) { return join(dir, 'sync-identity.json') }

export function loadIdentity(dir, codec) {
  const f = file(dir)
  if (!existsSync(f)) return null
  const enc = Buffer.from(JSON.parse(readFileSync(f, 'utf-8')).blob, 'base64')
  return JSON.parse(codec.decrypt(enc))
}

export function saveIdentity(dir, identity, codec) {
  const enc = codec.encrypt(JSON.stringify(identity))
  writeFileSync(file(dir), JSON.stringify({ blob: Buffer.from(enc).toString('base64') }), 'utf-8')
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- test/identity.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/sync/identity.js test/identity.test.js
git commit -m "feat(agent): encrypted machine-identity storage"
```

---

## Milestone 7 — Agent applier (the heart)

### Task 16: Path resolution + template vars

**Files:**
- Create: `src/main/sync/paths.js`
- Test: `test/paths.test.js`

**Interfaces:**
- Consumes: `renderTemplate`.
- Produces:
  - `templateVars(os, home) -> { home, os, sep }` (`sep` = `\\` for windows else `/`).
  - `resolveTargetPath(template, os, home) -> string`.

- [ ] **Step 1: Write failing test `test/paths.test.js`**

```js
import { test, expect } from 'vitest'
import { templateVars, resolveTargetPath } from '../src/main/sync/paths.js'

test('windows vars and path', () => {
  const p = resolveTargetPath('{{home}}{{sep}}.claude{{sep}}settings.json', 'windows', 'C:\\Users\\ken')
  expect(p).toBe('C:\\Users\\ken\\.claude\\settings.json')
})

test('linux vars and path', () => {
  expect(templateVars('linux', '/home/ken')).toEqual({ home: '/home/ken', os: 'linux', sep: '/' })
  expect(resolveTargetPath('{{home}}{{sep}}.claude', 'linux', '/home/ken')).toBe('/home/ken/.claude')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/paths.test.js`
Expected: FAIL (Cannot find module).

- [ ] **Step 3: Implement `src/main/sync/paths.js`**

```js
import { renderTemplate } from '../../../shared/template.js'

export function templateVars(os, home) {
  return { home, os, sep: os === 'windows' ? '\\' : '/' }
}

export function resolveTargetPath(template, os, home) {
  return renderTemplate(template, templateVars(os, home))
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- test/paths.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/sync/paths.js test/paths.test.js
git commit -m "feat(agent): per-OS path + template vars"
```

### Task 17: Applier — plan phase (resolve → render → inject → diff)

**Files:**
- Create: `src/main/sync/applier.js`
- Test: `test/applier-plan.test.js`

**Interfaces:**
- Consumes: `resolveItem`, `renderTemplate`, `templateVars`, `resolveTargetPath`, `substituteSecretRefs`, `ITEM_FORMAT`.
- Produces: `planItem(item, ctx) -> { itemKey, targetPath, kind, nextContent, refs }` where:
  - `ctx = { os, home, secrets }`.
  - Resolve layers with `resolveItem(item.format, item.layers)`.
  - For `json` → serialize merged object with 2-space indent; for `text` → the string; for `tree` → an object map (each file rendered/injected).
  - Render `{{home/os/sep}}` in content, then `substituteSecretRefs` using `ctx.secrets`.
  - `refs` = the secret names the item referenced (from `findSecretRefs`).
  - `planDrift(targetPath, nextContent, readFileFn) -> { status: 'clean'|'drift'|'new', current }`: compares existing on-disk content (via injected `readFileFn`) to `nextContent`.

> Note: `tree` items produce a map; drift/writing for trees is handled by iterating files in Task 18. Task 17 covers `json`/`text` single-file planning + drift; the tree branch of `planItem` returns `nextContent` as the rendered map and `kind:'tree'`.

- [ ] **Step 1: Write failing test `test/applier-plan.test.js`**

```js
import { test, expect } from 'vitest'
import { planItem, planDrift } from '../src/main/sync/applier.js'
import { ITEM_FORMAT } from '../shared/contract.js'

const baseCtx = { os: 'linux', home: '/home/ken', secrets: { ANTHROPIC_API_KEY: 'sk-xyz' } }

test('planItem merges json layers, injects secrets, renders template', () => {
  const item = {
    itemKey: 'claude.settings',
    targetPathTemplate: '{{home}}{{sep}}.claude{{sep}}settings.json',
    kind: 'file', format: ITEM_FORMAT.JSON,
    layers: [
      { scope: 'base', content: '{"apiKey":"${secret:ANTHROPIC_API_KEY}","model":"opus"}' },
      { scope: 'machine:pc', content: '{"model":"sonnet"}' }
    ]
  }
  const plan = planItem(item, baseCtx)
  expect(plan.targetPath).toBe('/home/ken/.claude/settings.json')
  expect(JSON.parse(plan.nextContent)).toEqual({ apiKey: 'sk-xyz', model: 'sonnet' })
  expect(plan.refs).toEqual(['ANTHROPIC_API_KEY'])
})

test('planDrift detects new, clean, drift', () => {
  const files = { '/x': 'ON DISK' }
  const read = (p) => (p in files ? files[p] : null)
  expect(planDrift('/missing', 'X', read).status).toBe('new')
  expect(planDrift('/x', 'ON DISK', read).status).toBe('clean')
  expect(planDrift('/x', 'DIFFERENT', read).status).toBe('drift')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/applier-plan.test.js`
Expected: FAIL (Cannot find module).

- [ ] **Step 3: Implement `src/main/sync/applier.js` (plan phase)**

```js
import { resolveItem } from '../../../shared/merge.js'
import { renderTemplate } from '../../../shared/template.js'
import { substituteSecretRefs, findSecretRefs } from '../../../shared/secret-ref.js'
import { ITEM_FORMAT } from '../../../shared/contract.js'
import { templateVars, resolveTargetPath } from './paths.js'

function renderAndInject(str, vars, secrets) {
  return substituteSecretRefs(renderTemplate(str, vars), secrets)
}

export function planItem(item, ctx) {
  const vars = templateVars(ctx.os, ctx.home)
  const resolved = resolveItem(item.format, item.layers)
  const targetPath = resolveTargetPath(item.targetPathTemplate, ctx.os, ctx.home)

  let nextContent
  let refs = []
  if (item.format === ITEM_FORMAT.JSON) {
    const raw = JSON.stringify(resolved, null, 2)
    refs = findSecretRefs(raw)
    nextContent = renderAndInject(raw, vars, ctx.secrets)
  } else if (item.format === ITEM_FORMAT.TEXT) {
    refs = findSecretRefs(resolved || '')
    nextContent = renderAndInject(resolved || '', vars, ctx.secrets)
  } else if (item.format === ITEM_FORMAT.TREE) {
    const out = {}
    for (const [rel, text] of Object.entries(resolved)) {
      findSecretRefs(text).forEach(r => { if (!refs.includes(r)) refs.push(r) })
      out[rel] = renderAndInject(text, vars, ctx.secrets)
    }
    nextContent = out
  } else {
    throw new Error(`unknown format: ${item.format}`)
  }
  return { itemKey: item.itemKey, targetPath, kind: item.kind, nextContent, refs }
}

export function planDrift(targetPath, nextContent, readFileFn) {
  const current = readFileFn(targetPath)
  if (current === null || current === undefined) return { status: 'new', current: null }
  return { status: current === nextContent ? 'clean' : 'drift', current }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- test/applier-plan.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/main/sync/applier.js test/applier-plan.test.js
git commit -m "feat(agent): applier plan phase (resolve/render/inject/diff)"
```

### Task 18: Applier — write phase (atomic + backup)

**Files:**
- Modify: `src/main/sync/applier.js` (add `writePlan`)
- Test: `test/applier-write.test.js`

**Interfaces:**
- Consumes: node `fs`.
- Produces: `writePlan(plan, opts) -> { written: string[] }` where `opts = { overwriteDrift: boolean }`. Behavior:
  - `new`/`clean`(if changed)/`drift`(only if `overwriteDrift`): write atomically (write `<path>.tmp`, back up existing to `<path>.bak`, rename tmp→path). Create parent dirs.
  - `tree` kind: apply per-file into the target directory (each relpath under `targetPath`).
  - Returns paths actually written.

- [ ] **Step 1: Write failing test `test/applier-write.test.js`**

```js
import { test, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePlan } from '../src/main/sync/applier.js'

test('writes new file, creating dirs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-'))
  const target = join(dir, '.claude', 'settings.json')
  const res = writePlan({ kind: 'file', targetPath: target, nextContent: '{"a":1}', status: 'new' }, { overwriteDrift: false })
  expect(res.written).toEqual([target])
  expect(readFileSync(target, 'utf-8')).toBe('{"a":1}')
})

test('backs up prior file on overwrite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-'))
  const target = join(dir, 'f.txt')
  writeFileSync(target, 'OLD', 'utf-8')
  writePlan({ kind: 'file', targetPath: target, nextContent: 'NEW', status: 'drift' }, { overwriteDrift: true })
  expect(readFileSync(target, 'utf-8')).toBe('NEW')
  expect(readFileSync(target + '.bak', 'utf-8')).toBe('OLD')
})

test('skips drift when overwriteDrift is false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-'))
  const target = join(dir, 'f.txt')
  writeFileSync(target, 'OLD', 'utf-8')
  const res = writePlan({ kind: 'file', targetPath: target, nextContent: 'NEW', status: 'drift' }, { overwriteDrift: false })
  expect(res.written).toEqual([])
  expect(readFileSync(target, 'utf-8')).toBe('OLD')
})

test('tree writes each file under target dir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-'))
  const target = join(dir, 'skills')
  writePlan({ kind: 'tree', targetPath: target, nextContent: { 'a/x.md': 'X', 'y.md': 'Y' }, status: 'new' }, { overwriteDrift: true })
  expect(readFileSync(join(target, 'a', 'x.md'), 'utf-8')).toBe('X')
  expect(readFileSync(join(target, 'y.md'), 'utf-8')).toBe('Y')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/applier-write.test.js`
Expected: FAIL (writePlan is not a function).

- [ ] **Step 3: Add `writePlan` to `src/main/sync/applier.js`**

Append:
```js
import { existsSync, mkdirSync, writeFileSync, renameSync, copyFileSync } from 'fs'
import { dirname, join as pathJoin } from 'path'

function atomicWrite(target, content) {
  mkdirSync(dirname(target), { recursive: true })
  if (existsSync(target)) copyFileSync(target, target + '.bak')
  const tmp = target + '.tmp'
  writeFileSync(tmp, content, 'utf-8')
  renameSync(tmp, target)
}

export function writePlan(plan, opts) {
  const written = []
  const allowWrite = plan.status === 'new' || plan.status === 'clean' ||
    (plan.status === 'drift' && opts.overwriteDrift)
  if (!allowWrite) return { written }

  if (plan.kind === 'tree') {
    for (const [rel, text] of Object.entries(plan.nextContent)) {
      const p = pathJoin(plan.targetPath, rel)
      atomicWrite(p, text)
      written.push(p)
    }
  } else {
    atomicWrite(plan.targetPath, plan.nextContent)
    written.push(plan.targetPath)
  }
  return { written }
}
```

> The extra `fs`/`path` imports are added at the top of the file alongside the existing imports; keeping them near `writePlan` is fine for readability but move them up if your linter requires imports-first.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- test/applier-write.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/main/sync/applier.js test/applier-write.test.js
git commit -m "feat(agent): applier atomic write + backup + tree"
```

---

## Milestone 8 — Hub client & sync agent

### Task 19: Hub client

**Files:**
- Create: `src/main/sync/hub-client.js`
- Test: `test/hub-client.test.js`

**Interfaces:**
- Produces: `makeHubClient({ baseUrl, machineId, token, fetchFn }) -> { enroll, getMachines, getDesiredState, getRecipients, getSecrets, putSecret, putManagedItem }`. Uses injected `fetchFn` (defaults to global `fetch`) so tests stub it. All authed calls send `x-machine-id`/`x-machine-token` headers.

- [ ] **Step 1: Write failing test `test/hub-client.test.js`**

```js
import { test, expect } from 'vitest'
import { makeHubClient } from '../src/main/sync/hub-client.js'

function stubFetch(routes) {
  return async (url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${new URL(url).pathname}`
    const handler = routes[key]
    if (!handler) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => handler({ url, opts }) }
  }
}

test('getDesiredState sends auth headers and returns items', async () => {
  let seen
  const fetchFn = stubFetch({
    'GET /desired-state': ({ opts }) => { seen = opts.headers; return { items: [{ itemKey: 'x' }] } }
  })
  const client = makeHubClient({ baseUrl: 'http://hub.test', machineId: 'm1', token: 'tok', fetchFn })
  const out = await client.getDesiredState()
  expect(out.items[0].itemKey).toBe('x')
  expect(seen['x-machine-id']).toBe('m1')
  expect(seen['x-machine-token']).toBe('tok')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/hub-client.test.js`
Expected: FAIL (Cannot find module).

- [ ] **Step 3: Implement `src/main/sync/hub-client.js`**

```js
import { API } from '../../../shared/contract.js'

export function makeHubClient({ baseUrl, machineId, token, fetchFn = fetch }) {
  const authHeaders = () => ({
    'content-type': 'application/json',
    'x-machine-id': machineId,
    'x-machine-token': token
  })
  const url = (p) => new URL(p, baseUrl).toString()

  async function call(method, path, body, withAuth = true) {
    const res = await fetchFn(url(path), {
      method,
      headers: withAuth ? authHeaders() : { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    })
    if (!res.ok) throw new Error(`hub ${method} ${path} -> ${res.status}`)
    return res.json()
  }

  return {
    enroll: (name, os, agePubkey) => call('POST', API.ENROLL, { name, os, agePubkey }, false),
    getMachines: () => call('GET', API.MACHINES),
    getDesiredState: () => call('GET', API.DESIRED_STATE),
    getRecipients: () => call('GET', API.SECRETS + '/recipients'),
    getSecrets: () => call('GET', API.SECRETS),
    putSecret: (name, ciphertext, recipients) => call('PUT', API.SECRETS, { name, ciphertext, recipients }),
    putManagedItem: (item) => call('PUT', API.MANAGED_ITEMS, item)
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- test/hub-client.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/sync/hub-client.js test/hub-client.test.js
git commit -m "feat(agent): hub http client"
```

### Task 20: Sync agent orchestration

**Files:**
- Create: `src/main/sync/agent.js`
- Test: `test/agent.test.js`

**Interfaces:**
- Consumes: `makeHubClient`, `planItem`, `planDrift`, `writePlan`, `decryptWith`.
- Produces: `createAgent({ client, ageIdentity, os, home, readFileFn, now }) -> { syncOnce(opts), getStatus() }`:
  - `syncOnce({ overwriteDrift })`:
    1. fetch `getSecrets()`, decrypt each with `ageIdentity` → `{name: value}`.
    2. fetch `getDesiredState()`.
    3. for each item: `planItem` then `planDrift`; collect drifts; `writePlan`.
    4. update status `{ lastSync, ok, drifts: [{itemKey, targetPath}], written }`.
  - `getStatus()` returns the last status object.
  - Failures set `{ ok:false, error }` but never throw (keep last-known-good).

- [ ] **Step 1: Write failing test `test/agent.test.js`**

```js
import { test, expect } from 'vitest'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createAgent } from '../src/main/sync/agent.js'
import { newIdentity, encryptFor } from '../shared/age.js'

test('syncOnce writes merged+injected settings and reports status', async () => {
  const { identity, recipient } = await newIdentity()
  const ct = await encryptFor([recipient], 'sk-123')
  const dir = mkdtempSync(join(tmpdir(), 'agent-'))

  const client = {
    getSecrets: async () => ({ secrets: [{ name: 'ANTHROPIC_API_KEY', ciphertext: ct, recipients: [recipient] }] }),
    getDesiredState: async () => ({
      items: [{
        itemKey: 'claude.settings', tool: 'claude-code',
        targetPathTemplate: '{{home}}{{sep}}.claude{{sep}}settings.json',
        kind: 'file', format: 'json',
        layers: [{ scope: 'base', content: '{"apiKey":"${secret:ANTHROPIC_API_KEY}"}' }]
      }]
    })
  }
  const agent = createAgent({ client, ageIdentity: identity, os: 'linux', home: dir, readFileFn: () => null })
  await agent.syncOnce({ overwriteDrift: false })

  const written = join(dir, '.claude', 'settings.json')
  expect(JSON.parse(readFileSync(written, 'utf-8'))).toEqual({ apiKey: 'sk-123' })
  const status = agent.getStatus()
  expect(status.ok).toBe(true)
  expect(status.drifts).toEqual([])
})

test('syncOnce records error without throwing', async () => {
  const client = { getSecrets: async () => { throw new Error('offline') }, getDesiredState: async () => ({ items: [] }) }
  const agent = createAgent({ client, ageIdentity: 'x', os: 'linux', home: '/tmp', readFileFn: () => null })
  await agent.syncOnce({ overwriteDrift: false })
  expect(agent.getStatus().ok).toBe(false)
  expect(agent.getStatus().error).toContain('offline')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- test/agent.test.js`
Expected: FAIL (Cannot find module).

- [ ] **Step 3: Implement `src/main/sync/agent.js`**

```js
import { planItem, planDrift, writePlan } from './applier.js'
import { decryptWith } from '../../../shared/age.js'

export function createAgent({ client, ageIdentity, os, home, readFileFn, now = () => new Date().toISOString() }) {
  let status = { lastSync: null, ok: null, drifts: [], written: [], error: null }

  async function syncOnce({ overwriteDrift }) {
    try {
      const { secrets: secretRows } = await client.getSecrets()
      const secrets = {}
      for (const s of secretRows) secrets[s.name] = await decryptWith(ageIdentity, s.ciphertext)

      const { items } = await client.getDesiredState()
      const ctx = { os, home, secrets }
      const drifts = []
      const written = []
      for (const item of items) {
        const plan = planItem(item, ctx)
        if (plan.kind !== 'tree') {
          const d = planDrift(plan.targetPath, plan.nextContent, readFileFn)
          plan.status = d.status
          if (d.status === 'drift') drifts.push({ itemKey: plan.itemKey, targetPath: plan.targetPath })
        } else {
          plan.status = 'new' // trees are written per-file; overwrite policy still honored via opts
        }
        const res = writePlan(plan, { overwriteDrift })
        written.push(...res.written)
      }
      status = { lastSync: now(), ok: true, drifts, written, error: null }
    } catch (err) {
      status = { ...status, lastSync: now(), ok: false, error: String(err.message || err) }
    }
  }

  return { syncOnce, getStatus: () => status }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- test/agent.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/main/sync/agent.js test/agent.test.js
git commit -m "feat(agent): sync orchestration (decrypt, plan, write, status)"
```

---

## Milestone 9 — Electron integration

### Task 21: Sync IPC + main-process wiring

**Files:**
- Create: `src/main/sync-ipc.js`
- Modify: `src/main/index.js` (init sync on ready)
- Modify: `src/preload/index.js` (expose `window.kerminal.sync`)

**Interfaces:**
- Consumes: `createAgent`, `makeHubClient`, `loadIdentity`, `saveIdentity`, `newIdentity`, Electron `safeStorage`, `app.getPath('userData')`.
- Produces:
  - `initSync(app, ipcMain)` — builds a `safeStorage` codec, loads identity (if present), builds client+agent, registers IPC:
    - `sync:status` (invoke) → agent status + `{ enrolled, hubUrl }`.
    - `sync:enroll` (invoke, `{ hubUrl, name }`) → generates age identity, calls `client.enroll`, saves identity, returns status.
    - `sync:now` (invoke, `{ overwriteDrift }`) → runs `syncOnce`, returns status.
    - starts a 5-minute interval calling `syncOnce({ overwriteDrift:false })` once enrolled.
  - Preload exposes `sync: { status, enroll, now }`.

> No Vitest here (needs Electron runtime). Verified via `npm run build` + manual launch in Task 24.

- [ ] **Step 1: Implement `src/main/sync-ipc.js`**

```js
import { app, safeStorage } from 'electron'
import { hostname } from 'os'
import { makeHubClient } from './sync/hub-client.js'
import { createAgent } from './sync/agent.js'
import { loadIdentity, saveIdentity } from './sync/identity.js'
import { newIdentity } from '../../shared/age.js'

function codec() {
  return {
    encrypt: (s) => safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(s)
      : Buffer.from(s, 'utf-8'),
    decrypt: (b) => safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(Buffer.from(b))
      : Buffer.from(b).toString('utf-8')
  }
}

const OS = process.platform === 'win32' ? 'windows' : 'linux'

export function initSync(ipcMain, getSettings, saveSettings) {
  const dir = app.getPath('userData')
  const cod = codec()
  let identity = loadIdentity(dir, cod)
  let hubUrl = getSettings().hubUrl || ''
  let agent = null
  let client = null

  function rebuild() {
    if (!identity || !hubUrl) return
    client = makeHubClient({ baseUrl: hubUrl, machineId: identity.machineId, token: identity.token })
    agent = createAgent({
      client, ageIdentity: identity.ageIdentity, os: OS,
      home: app.getPath('home'), readFileFn: readFileOrNull
    })
  }
  rebuild()

  ipcMain.handle('sync:status', async () => ({
    enrolled: !!identity, hubUrl, os: OS,
    status: agent ? agent.getStatus() : null
  }))

  ipcMain.handle('sync:enroll', async (_e, { hubUrl: url, name }) => {
    hubUrl = url
    const s = getSettings(); saveSettings({ ...s, hubUrl })
    const idn = await newIdentity()
    const tmpClient = makeHubClient({ baseUrl: hubUrl, machineId: 'pending', token: 'pending' })
    const { id, token } = await tmpClient.enroll(name || hostname(), OS, idn.recipient)
    identity = { machineId: id, token, ageIdentity: idn.identity, agePubkey: idn.recipient }
    saveIdentity(dir, identity, cod)
    rebuild()
    await agent.syncOnce({ overwriteDrift: false })
    return { enrolled: true, hubUrl, status: agent.getStatus() }
  })

  ipcMain.handle('sync:now', async (_e, { overwriteDrift }) => {
    if (!agent) return { enrolled: false, hubUrl, status: null }
    await agent.syncOnce({ overwriteDrift: !!overwriteDrift })
    return { enrolled: true, hubUrl, status: agent.getStatus() }
  })

  setInterval(() => { if (agent) agent.syncOnce({ overwriteDrift: false }) }, 5 * 60 * 1000)
}

function readFileOrNull(p) {
  try { return require('fs').readFileSync(p, 'utf-8') } catch { return null }
}
```

- [ ] **Step 2: Wire into `src/main/index.js`**

Add import near the top (after existing imports):
```js
import { initSync } from './sync-ipc.js'
```
Inside `app.whenReady().then(() => { ... })`, after `createWindow()`:
```js
  initSync(ipcMain, loadSettings, saveSettings)
```
(`loadSettings`/`saveSettings` are already imported from `./store.js`.)

- [ ] **Step 3: Expose in `src/preload/index.js`**

Add to the `contextBridge.exposeInMainWorld('kerminal', { ... })` object:
```js
  sync: {
    status: () => ipcRenderer.invoke('sync:status'),
    enroll: (hubUrl, name) => ipcRenderer.invoke('sync:enroll', { hubUrl, name }),
    now: (overwriteDrift) => ipcRenderer.invoke('sync:now', { overwriteDrift })
  },
```

- [ ] **Step 4: Verify build compiles**

Run: `npm run build`
Expected: electron-vite build completes without errors.

- [ ] **Step 5: Commit**

```bash
git add src/main/sync-ipc.js src/main/index.js src/preload/index.js
git commit -m "feat(agent): electron sync IPC + preload surface"
```

### Task 22: System tray + launch-on-login

**Files:**
- Create: `src/main/tray.js`
- Modify: `src/main/index.js` (create tray; hide-to-tray on close)

**Interfaces:**
- Consumes: Electron `Tray`, `Menu`, `nativeImage`, `app.setLoginItemSettings`.
- Produces: `initTray(app, getWindow) -> Tray` with menu items: **Show kerminal**, **Sync now** (sends `tray:sync-now` to the window), **Start on login** (checkbox toggling `app.setLoginItemSettings({ openAtLogin })`), **Quit**. Closing the window hides it instead of quitting (a `quitting` flag lets the tray's Quit actually exit).

> Electron GUI code; verified manually in Task 24. Uses a 1x1 fallback image if no icon asset exists yet.

- [ ] **Step 1: Implement `src/main/tray.js`**

```js
import { Tray, Menu, nativeImage, app } from 'electron'

export function initTray(getWindow, setQuitting) {
  const img = nativeImage.createEmpty() // replace with build/tray.png when branding lands
  const tray = new Tray(img)
  const show = () => { const w = getWindow(); if (w) { w.show(); w.focus() } }

  function build() {
    const loginEnabled = app.getLoginItemSettings().openAtLogin
    return Menu.buildFromTemplate([
      { label: 'Show kerminal', click: show },
      { label: 'Sync now', click: () => { const w = getWindow(); if (w) w.webContents.send('tray:sync-now') } },
      { type: 'separator' },
      {
        label: 'Start on login', type: 'checkbox', checked: loginEnabled,
        click: (mi) => app.setLoginItemSettings({ openAtLogin: mi.checked })
      },
      { type: 'separator' },
      { label: 'Quit', click: () => { setQuitting(true); app.quit() } }
    ])
  }

  tray.setToolTip('kerminal')
  tray.setContextMenu(build())
  tray.on('click', show)
  return tray
}
```

- [ ] **Step 2: Wire hide-to-tray into `src/main/index.js`**

Add import:
```js
import { initTray } from './tray.js'
```
Add a module-level flag near `let mainWindow = null`:
```js
let isQuitting = false
let tray = null
```
Replace the `mainWindow.on('closed', ...)` handler with a close-to-tray handler (keep PTY cleanup on real quit):
```js
  mainWindow.on('close', (e) => {
    if (!isQuitting) { e.preventDefault(); mainWindow.hide(); return }
    if (ptyProcess) { try { ptyProcess.kill() } catch { /* noop */ } ptyProcess = null }
  })
```
In `app.whenReady().then(...)`, after `initSync(...)`:
```js
  tray = initTray(() => mainWindow, (v) => { isQuitting = v })
```
Change `window-all-closed` so hiding to tray doesn't quit the app:
```js
app.on('window-all-closed', () => { /* stay alive in tray */ })
app.on('before-quit', () => { isQuitting = true })
```

- [ ] **Step 3: Verify build compiles**

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/main/tray.js src/main/index.js
git commit -m "feat(agent): system tray + launch-on-login + hide-to-tray"
```

---

## Milestone 10 — Control panel UI

### Task 23: Sync control panel (renderer)

**Files:**
- Create: `src/renderer/sync-ui.js`
- Modify: `src/renderer/index.html` (add a Sync panel container + open button)
- Modify: `src/renderer/main.js` (import and init the panel)

**Interfaces:**
- Consumes: `window.kerminal.sync`, `tray:sync-now` via `window.kerminal` (add a small listener in preload if needed — see step).
- Produces: `initSyncPanel(root)` that renders enrollment (hub URL + machine name → Enroll), a status line (enrolled?, hub, last sync, online/offline), a **Sync now** button, an **Overwrite drift** toggle, and a drift list. Re-reads status after each action.

> Renderer/DOM code; verified manually in Task 24. Keep styling minimal and consistent with existing `styles.css` classes.

- [ ] **Step 1: Add a preload listener for tray-triggered sync**

In `src/preload/index.js`, extend the `sync` object with:
```js
    onTraySyncNow: (cb) => {
      const h = () => cb()
      ipcRenderer.on('tray:sync-now', h)
      return () => ipcRenderer.removeListener('tray:sync-now', h)
    }
```

- [ ] **Step 2: Implement `src/renderer/sync-ui.js`**

```js
export function initSyncPanel(root) {
  root.innerHTML = `
    <div class="sync-panel">
      <h2>Settings Sync</h2>
      <div id="sync-status" class="sync-status">Loading…</div>
      <div id="sync-enroll" class="sync-enroll" hidden>
        <input id="sync-hub" placeholder="https://hub.up.railway.app" />
        <input id="sync-name" placeholder="machine name (optional)" />
        <button id="sync-enroll-btn">Enroll this machine</button>
      </div>
      <div class="sync-actions">
        <label><input type="checkbox" id="sync-overwrite" /> overwrite local drift</label>
        <button id="sync-now-btn">Sync now</button>
      </div>
      <ul id="sync-drifts" class="sync-drifts"></ul>
    </div>`

  const $ = (id) => root.querySelector(id)

  async function refresh() {
    const s = await window.kerminal.sync.status()
    $('#sync-enroll').hidden = s.enrolled
    const st = s.status
    $('#sync-status').textContent = s.enrolled
      ? `Enrolled · hub ${s.hubUrl} · ${st ? (st.ok ? 'synced ' + (st.lastSync || '') : 'offline: ' + (st.error || '')) : 'not synced yet'}`
      : 'Not enrolled on this machine.'
    const drifts = (st && st.drifts) || []
    $('#sync-drifts').innerHTML = drifts.map(d => `<li>drift: ${d.itemKey} → ${d.targetPath}</li>`).join('')
  }

  $('#sync-enroll-btn').addEventListener('click', async () => {
    const hub = $('#sync-hub').value.trim()
    const name = $('#sync-name').value.trim()
    if (!hub) return
    await window.kerminal.sync.enroll(hub, name)
    await refresh()
  })

  $('#sync-now-btn').addEventListener('click', async () => {
    await window.kerminal.sync.now($('#sync-overwrite').checked)
    await refresh()
  })

  if (window.kerminal.sync.onTraySyncNow) {
    window.kerminal.sync.onTraySyncNow(async () => { await window.kerminal.sync.now(false); await refresh() })
  }

  refresh()
  return { refresh }
}
```

- [ ] **Step 3: Add a container + open control to `src/renderer/index.html`**

Add near the settings drawer markup (adjust to match existing structure):
```html
<div id="sync-drawer" class="drawer" hidden></div>
<button id="open-sync" class="titlebar-btn" title="Settings Sync">⟳</button>
```

- [ ] **Step 4: Init from `src/renderer/main.js`**

Add:
```js
import { initSyncPanel } from './sync-ui.js'

const syncDrawer = document.getElementById('sync-drawer')
if (syncDrawer) initSyncPanel(syncDrawer)
const openSync = document.getElementById('open-sync')
if (openSync) openSync.addEventListener('click', () => {
  syncDrawer.hidden = !syncDrawer.hidden
})
```

- [ ] **Step 5: Verify build compiles**

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 6: Commit**

```bash
git add src/renderer/sync-ui.js src/renderer/index.html src/renderer/main.js src/preload/index.js
git commit -m "feat(ui): settings-sync control panel"
```

---

## Milestone 11 — Deploy & end-to-end verification

### Task 24: Railway hub deploy config

**Files:**
- Create: `hub/Dockerfile`
- Create: `hub/railway.json`
- Create: `hub/.dockerignore`

**Interfaces:**
- Produces: a Railway-deployable hub service. Postgres provided by the Railway Postgres plugin (`DATABASE_URL`). Migrations run on boot (Task 14).

- [ ] **Step 1: Create `hub/Dockerfile`**

```dockerfile
FROM node:20-slim
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY src ./src
ENV NODE_ENV=production
CMD ["node", "src/server.js"]
```

- [ ] **Step 2: Create `hub/.dockerignore`**

```
node_modules
test
```

- [ ] **Step 3: Create `hub/railway.json`**

```json
{
  "$schema": "https://railway.app/railway.schema.json",
  "build": { "builder": "DOCKERFILE", "dockerfilePath": "Dockerfile" },
  "deploy": { "startCommand": "node src/server.js", "restartPolicyType": "ON_FAILURE" }
}
```

- [ ] **Step 4: Commit**

```bash
git add hub/Dockerfile hub/railway.json hub/.dockerignore
git commit -m "chore(hub): railway deploy config"
```

- [ ] **Step 5: Deploy to Railway (manual, user-run)**

From `hub/`:
```bash
railway init            # or: railway link  (into an existing project)
railway add             # add the PostgreSQL plugin
railway up               # build + deploy the Dockerfile
railway domain           # generate a public URL
```
Expected: a public hub URL; `railway logs` shows `[hub] listening on ...`.

- [ ] **Step 6: Smoke-test the deployed hub (against the Railway URL, not localhost)**

Run: `curl https://<your-hub>.up.railway.app/health`
Expected: `{"ok":true}`.

### Task 25: End-to-end manual verification

**Files:** none (verification task).

- [ ] **Step 1: Full test suite green**

Run: `npm test`
Expected: all suites pass.

- [ ] **Step 2: Build kerminal**

Run: `npm run build`
Expected: success.

- [ ] **Step 3: Launch and enroll**

Run: `npm start`
- Open the Sync panel (⟳). Enter the Railway hub URL, click **Enroll this machine**.
- Expected: status shows "Enrolled · hub … · synced".

- [ ] **Step 4: Seed a managed item and a secret from a second machine (or via curl using this machine's token)**

Using the enrolled machine's `id`/`token` (from `%APPDATA%/kerminal/sync-identity.json` decrypted at runtime — or add a temporary debug print), PUT a base `claude.settings` item and set a secret via the panel/API, then **Sync now**.
- Expected: `~/.claude/settings.json` on disk contains the merged content with the secret injected; a `.bak` exists if a prior file was present.

- [ ] **Step 5: Drift check**

Manually edit the synced `settings.json`, click **Sync now** with **overwrite local drift** unchecked.
- Expected: the file is left as-is and the drift appears in the panel. Re-check the box and Sync now → file overwritten, `.bak` updated.

- [ ] **Step 6: Tray + persistence**

Close the window → app stays in tray. Tray → **Sync now** works. Tray → **Start on login** toggles the OS login item. Tray → **Quit** exits.

- [ ] **Step 7: Commit a short verification note**

```bash
git commit --allow-empty -m "test: phase-1 settings-sync verified end-to-end on Railway"
```

---

## Self-Review Notes (author)

- **Spec coverage:** hub/agent/panel (Tasks 6–23), trust model + separate token/age identity (Tasks 8/15/21), layering base→os→machine (Tasks 2/12/17), templating (Task 16), secret refs (Task 4), per-tool profiles via generic `tool`/`item_key` rows (Task 11), directories-as-trees (Tasks 2/17/18), zero-knowledge `age` vault (Tasks 5/13/20), pull-dominant + drift not clobbered (Tasks 17/18/20/23), atomic writes + backup (Task 18), tray/autostart/offline-resilience (Tasks 20/22), testing strategy (all core tasks + Task 25), Railway deploy (Task 24). Shared-instruction-rendered-per-tool is representable today (each tool gets its own `managed_item` whose content is the same canonical text); a dedicated single-source UI affordance is deferred and noted here as the one spec "optional" not built in phase 1.
- **Placeholder scan:** no TBD/TODO; every code step has complete code. The one flagged runtime risk (`age-encryption` export names) is handled by a TDD round-trip in Task 5.
- **Type consistency:** `db.{query,exec,close}`, `client.*` method names, `plan.{itemKey,targetPath,kind,nextContent,refs,status}`, and `status.{lastSync,ok,drifts,written,error}` are used consistently across producing/consuming tasks.
- **Deviation from spec (intentional):** spec §4 says "the hub re-encrypts secrets"; to preserve zero-knowledge, re-encryption on enrollment is done client-side by an authorized machine. Phase-1 ships single-recipient/self-encryption on enroll; multi-machine re-encryption on new-machine approval is the first follow-up (documented, small: fetch recipients, decrypt-all, re-encrypt-all, PUT).
