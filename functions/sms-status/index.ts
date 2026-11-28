// Twilio status callback: POST form (MessageSid, MessageStatus, ErrorCode). URL must carry ?k=<settings.inbound_key>.
// Writes delivery status back onto sms_outbox so hosts can see delivered / failed per household.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const { data: st } = await sb.from("settings").select("value").eq("key", "inbound_key").maybeSingle();
  if (!st?.value || url.searchParams.get("k") !== st.value) return new Response("nope", { status: 403 });
  if (req.method !== "POST") return new Response("ok");
  const form = await req.formData();
  const sid = String(form.get("MessageSid") || form.get("SmsSid") || "");
  const status = String(form.get("MessageStatus") || form.get("SmsStatus") || "");
  const err = form.get("ErrorCode") ? String(form.get("ErrorCode")) : null;
  if (!sid || !status) return new Response("ok");
  const final = ["delivered", "undelivered", "failed"].includes(status);
  const upd: Record<string, unknown> = { delivery: status, delivery_error: err };
  if (final) upd.delivered_at = new Date().toISOString();
  await sb.from("sms_outbox").update(upd).eq("twilio_sid", sid);
  await sb.from("sms_log").update({ status: status + (err ? ` ${err}` : "") }).eq("twilio_sid", sid);
  return new Response("ok");
});
