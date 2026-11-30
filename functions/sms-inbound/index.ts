// Twilio inbound webhook: POST form (From, Body). URL must carry ?k=<settings.inbound_key>.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const twiml = (msg?: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${msg ? `<Message>${msg.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</Message>` : ""}</Response>`, { headers: { "Content-Type": "text/xml" } });

async function send(to: string, body: string) {
  const sid = Deno.env.get("TWILIO_SID"), tok = Deno.env.get("TWILIO_TOKEN"), from = Deno.env.get("TWILIO_FROM");
  if (!sid || !tok || !from) return;
  await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST", headers: { Authorization: "Basic " + btoa(`${sid}:${tok}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: to, From: from, Body: body }),
  });
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const { data: st } = await sb.from("settings").select("key,value").in("key", ["inbound_key", "forward_phone", "site_url"]);
  const S = Object.fromEntries((st || []).map((r: any) => [r.key, r.value]));
  if (!S.inbound_key || url.searchParams.get("k") !== S.inbound_key) return new Response("nope", { status: 403 });

  const form = await req.formData();
  const from = String(form.get("From") || ""); const body = String(form.get("Body") || "").trim();
  const phone = from.replace(/\D/g, "").slice(-10);
  const { data: fam } = await sb.from("families").select("id,name,lang,text_only,sms_stopped").eq("phone", phone).maybeSingle();
  const es = fam?.lang === "es";
  await sb.from("sms_log").insert({ family_id: fam?.id || null, kind: "inbound", to_phone: phone, body, sent_at: new Date().toISOString(), status: "received" });

  const u = body.toUpperCase();
  // text-only family: YES / NO / MAYBE answers their latest invite
  if (fam?.text_only && !fam.sms_stopped) {
    const w = u.replace(/^[¡¿\s]+/, "").replace(/[.!?\s]+$/, "");
    const stt = /^(Y|YES|SI|SÍ|YEP|YUP|OK|👍)$/.test(w) ? "in" : /^(N|NO|NOPE)$/.test(w) ? "out" : /^(MAYBE|QUIZAS|QUIZÁS|TAL VEZ|TALVEZ)$/.test(w) ? "maybe" : null;
    if (stt) {
      const { data: r } = await sb.rpc("sms_rsvp_reply", { p_phone: phone, p_status: stt });
      if (r) {
        const name = es ? (r.name_es || r.name_en) : r.name_en;
        if (stt === "in") return twiml(es ? `FRamily: ¡Qué bueno, contamos contigo para ${name}! 🙌 Te recordamos antes.` : `FRamily: Wonderful, you're in for ${name}! 🙌 We'll remind you before.`);
        if (stt === "out") return twiml(es ? `FRamily: ¡Te vamos a extrañar en ${name}! 💛 Responde SÍ si cambias de plan.` : `FRamily: We'll miss you at ${name}! 💛 Reply YES if plans change.`);
        return twiml(es ? `FRamily: No hay problema 🤔 Responde SÍ o NO para ${name} cuando sepas.` : `FRamily: No problem 🤔 Reply YES or NO for ${name} when you know.`);
      }
    }
  }
  if (/^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT|ALTO)$/.test(u)) {
    if (fam) await sb.from("families").update({ sms_optin: false, sms_stopped: true }).eq("id", fam.id);
    return twiml(); // Twilio's own opt-out reply handles the confirmation
  }
  if (/^(START|YES|UNSTOP|INICIO)$/.test(u)) {
    if (fam) await sb.from("families").update({ sms_optin: true, sms_stopped: false }).eq("id", fam.id);
    return twiml(es ? "FRamily: Listo, recordatorios activados de nuevo." : "FRamily: You're back on. Reminders are on again.");
  }
  if (/^(HELP|INFO|AYUDA)$/.test(u)) {
    return twiml(es ? `FRamily: Recordatorios de eventos. Detalles: ${S.site_url} · Responde STOP para salir.` : `FRamily: Event reminders from the FRamily. Details: ${S.site_url} · Reply STOP to opt out.`);
  }
  if (/^(Y|YES|SI|SÍ|YEP|YUP|👍)$/.test(u)) {
    const { data: n } = await sb.rpc("sms_confirm", { p_phone: phone });
    return twiml(n ? (es ? "FRamily: ¡Perfecto, nos vemos! 🎉" : "FRamily: Perfect, see you there! 🎉") : (es ? "FRamily: ¡Gracias!" : "FRamily: Thanks!"));
  }
  // anything else → forward to the FRamily phone
  if (S.forward_phone) await send("+1" + S.forward_phone, `FRamily inbox · ${fam?.name || phone} (${phone}): ${body}`);
  return twiml();
});
