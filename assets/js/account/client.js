import { customerStorageKey } from './store-session.js'

export const authUrl = 'https://kvhqzctzfaukormgtbov.supabase.co'
export const publicKey = 'sb_publishable_3vAcVmxLsy0T3rFACzDzUg_zqy71KVe'
export const adminStorageKey = 'huuanh-admin'
export const client = window.supabase.createClient(authUrl, publicKey, {
  auth:
    location.origin === 'https://adminhuuanh.huuanh.shop' && location.pathname.startsWith('/quan-tri/')
      ? {
          flowType: 'pkce',
          storageKey: adminStorageKey,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false
        }
      : {
          flowType: 'pkce',
          storageKey: customerStorageKey,
          detectSessionInUrl: location.origin === 'https://www.huuanh.shop' && location.pathname.startsWith('/tai-khoan/')
        }
})

export const $ = (selector) => document.querySelector(selector)

export function unwrap(result) {
  if (result.error) throw result.error
  return result.data
}
