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
