import { PayOS } from "npm:@payos/node@2.0.6";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

export const site = "https://uplocket-design-preview.hacteeeee.chatgpt.site";
export function clients() {
  const keys = ["PAYOS_CLIENT_ID", "PAYOS_API_KEY", "PAYOS_CHECKSUM_KEY"].map(k => Deno.env.get(k));
  if (keys.some(k => !k)) return null;
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {auth:{persistSession:false}});
  const payos = new PayOS({clientId:keys[0]!, apiKey:keys[1]!, checksumKey:keys[2]!});
  return {db, payos};
}
