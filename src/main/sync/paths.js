// Per-OS template variables and target-path resolution.
import { renderTemplate } from '../../../shared/template.js'

export function templateVars(os, home) {
  return { home, os, sep: os === 'windows' ? '\\' : '/' }
}

// Resolve a managed item's target path template ({{ home }} etc.) to a concrete
// filesystem path. Forward slashes are fine on Windows (Node normalizes them).
export function resolveTarget(targetTemplate, vars) {
  return renderTemplate(targetTemplate, vars)
}
