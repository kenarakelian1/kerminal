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
