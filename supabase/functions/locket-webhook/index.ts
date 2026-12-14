import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { receiveWebhook } from "./receive.mjs";

Deno.serve(async (request) => {
  try {
    return await receiveWebhook(request, Deno.env.get("LOCKET_MXH1S_PARTNER_KEY"),
      async (event: {body_hash: string, payload: unknown}) => {
        const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
          {auth:{persistSession:false,autoRefreshToken:false}});
        const {error} = await db.from("locket_webhook_events").upsert(event,
          {onConflict:"body_hash",ignoreDuplicates:true});
        if (error) throw error;
      });
  } catch {
    return new Response(null, {status:503});
  }
});
