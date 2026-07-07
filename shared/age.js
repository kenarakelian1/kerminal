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
