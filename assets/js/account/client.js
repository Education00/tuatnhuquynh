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
      : { flowType: 'pkce', storageKey: 'huuanh-account-session' }
})

export const $ = (selector) => document.querySelector(selector)

export function unwrap(result) {
  if (result.error) throw result.error
  return result.data
}
