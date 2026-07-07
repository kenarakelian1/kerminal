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
