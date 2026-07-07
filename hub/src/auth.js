import { createHash, randomBytes, timingSafeEqual } from 'crypto'

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

export function newToken() {
  return randomBytes(32).toString('base64url')
}

export async function authenticate(db, req) {
  const id = req.headers['x-machine-id']
  const token = req.headers['x-machine-token']
  if (typeof id !== 'string' || typeof token !== 'string' || !id || !token) {
    throw new Error('unauthorized')
  }
  const { rows } = await db.query('SELECT * FROM machines WHERE id=$1', [id])
  const machine = rows[0]
  if (!machine) throw new Error('unauthorized')

  const expected = Buffer.from(machine.machine_token_hash ?? '', 'hex')
  const actual = Buffer.from(hashToken(token), 'hex')
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error('unauthorized')
  }

  delete machine.machine_token_hash
  return machine
}
