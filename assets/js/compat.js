const memory = { local: new Map(), session: new Map() }

export async function withTimeout(ms, run) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await run(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export function readStorage(kind, key) {
  try {
    const target = kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage
    if (target) return target.getItem(key)
  } catch {}
  return memory[kind].has(key) ? memory[kind].get(key) : null
}

export function writeStorage(kind, key, value) {
  const stringValue = String(value)
  try {
    const target = kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage
    if (target) {
      target.setItem(key, stringValue)
      memory[kind].delete(key)
      return
    }
  } catch {}
  memory[kind].set(key, stringValue)
}

export function removeStorage(kind, key) {
  memory[kind].delete(key)
  try {
    const target = kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage
    if (target) target.removeItem(key)
  } catch {}
}
