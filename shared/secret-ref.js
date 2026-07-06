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
