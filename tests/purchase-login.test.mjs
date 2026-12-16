import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans } from '../supabase/functions/_shared/manhlocket.mjs'

for (const name of ['create-locket-order', 'create-locket-gold-order']) {
  test(name + ' refuses guest purchases before reservation or payment', async () => {
    const source = readFileSync('supabase/functions/' + name + '/index.ts', 'utf8').replace(/^import .*$/gm, '')
    const mod = name === 'create-locket-order'
    let serve
    vm.runInNewContext(stripTypeScriptTypes(source), {
      Deno: { serve: handler => { serve = handler } }, Response, modPlans,
      site: 'https://example.invalid', clients: () => ({db:{}}), buyerId: () => null
    })
    for (const action of (mod ? ['begin', 'create', 'wallet', undefined] : ['begin'])) {
      for (const [expectedAmount, promo] of [[10000, null], [0, 'FREE100']]) {
        const res = await serve(new Request('https://edge.invalid', {
          method: 'POST', headers: {Origin:'https://www.huuanh.shop'},
          body: JSON.stringify({action, expectedAmount, promo, plan:mod ? 'month' : 'gold-1',
            handle:'test', requestId:crypto.randomUUID(), expectedOwner:crypto.randomUUID()})
        }))
        assert.equal(res.status, 401)
        assert.equal((await res.json()).error, 'session_expired')
      }
    }
  })
}
