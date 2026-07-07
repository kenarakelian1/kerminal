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
