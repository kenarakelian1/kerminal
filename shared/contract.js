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
