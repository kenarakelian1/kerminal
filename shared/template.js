export function renderTemplate(str, vars) {
  return str.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, key) => (key in vars ? String(vars[key]) : m))
}
