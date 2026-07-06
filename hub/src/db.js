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
