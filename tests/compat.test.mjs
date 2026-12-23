import test from 'node:test'
import assert from 'node:assert/strict'
import { readStorage, removeStorage, withTimeout, writeStorage } from '../assets/js/compat.js'

test('withTimeout resolves fast calls and aborts hung calls without AbortSignal.timeout', async () => {
  const savedTimeout = AbortSignal.timeout
  try {
    Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true, writable: true })
    const ok = await withTimeout(1000, async (signal) => {
      assert.ok(signal instanceof AbortSignal)
      assert.equal(signal.aborted, false)
      return 'done'
    })
    assert.equal(ok, 'done')

    await assert.rejects(
      () =>
        withTimeout(25, (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')))
          })
        ),
      /aborted/
    )
  } finally {
    Object.defineProperty(AbortSignal, 'timeout', { value: savedTimeout, configurable: true, writable: true })
  }
})

test('storage helpers fall back to memory when browser storage throws and stay synced when available', () => {
  const savedLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const savedSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  try {
    const blocked = {
      getItem() { throw new Error('SecurityError') },
      setItem() { throw new Error('QuotaExceededError') },
      removeItem() { throw new Error('SecurityError') }
    }
    Object.defineProperty(globalThis, 'localStorage', { value: blocked, configurable: true })
    Object.defineProperty(globalThis, 'sessionStorage', { value: blocked, configurable: true })

    assert.equal(readStorage('local', 'compat-k'), null)
    writeStorage('local', 'compat-k', 'mem-val')
    assert.equal(readStorage('local', 'compat-k'), 'mem-val')
    removeStorage('local', 'compat-k')
    assert.equal(readStorage('local', 'compat-k'), null)

    const backing = new Map()
    const working = {
      getItem: (k) => (backing.has(k) ? backing.get(k) : null),
      setItem: (k, v) => backing.set(k, v),
      removeItem: (k) => backing.delete(k)
    }
    Object.defineProperty(globalThis, 'sessionStorage', { value: working, configurable: true })
    writeStorage('session', 's-k', 'live-val')
    assert.equal(backing.get('s-k'), 'live-val')
    backing.delete('s-k')
    assert.equal(readStorage('session', 's-k'), null)
  } finally {
    if (savedLocal) Object.defineProperty(globalThis, 'localStorage', savedLocal)
    else delete globalThis.localStorage
    if (savedSession) Object.defineProperty(globalThis, 'sessionStorage', savedSession)
    else delete globalThis.sessionStorage
  }
})
