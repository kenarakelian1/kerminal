import { schemaSql } from './db.js'

export async function migrate(db) {
  await db.exec(schemaSql())
}
