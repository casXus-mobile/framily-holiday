// FRamily text engine — runs every 10 min via pg_cron / scheduler.
// Dormant until settings.sms_live = '1' AND Twilio secrets exist. Pause switch: settings.sms_paused = '1'.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TZ = "America/New_York";

type Ev = { id: string; name_en: string; name_es: string; starts_at: string; venue?: string; address?: string; parking?: string; host?: string };
type Cand = { kind: string; family_id: string | null; name: string | null; phone: string; lang: string; event_id: string | null; events: Ev[] | null; extra: Record<string, any> | null };

function nyParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hour12: false, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { hour: parseInt(p.hour) % 24, dow: p.weekday, ymd: `${p.year}-${p.month}-${p.day}` };
}
function whenStr(iso: string, lang: string) {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat(lang === "es" ? "es-US" : "en-US", { timeZone: TZ, weekday: "short", month: "numeric", day: "numeric" }).format(d);
  const t = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "").replace(" ", "").toLowerCase();
  return `${day} ${t}`;
}
function timeStr(iso: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(":00", "").replace(" ", "").toLowerCase();
}
const nm = (e: Ev, lang: string) => (lang === "es" ? e.name_es || e.name_en : e.name_en);
const money = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
const first = (name: string | null) => (name || "").split(/\s+/)[0] || "";

const CUSTOM = new Set<string>(); const STATUS = new Map<string, string>(); const SURPRISE = new Map<string, { name: string; fam: string | null }>();
const ready = (id: string) => (STATUS.get(id) || "published") === "published";
function compose(c: Cand, site: string): string | null {
  const es = c.lang === "es";
  const L = (id: string) => CUSTOM.has(id) ? `${Deno.env.get("SUPABASE_URL")}/functions/v1/og/${id}` : `${site}g/${id}`;
  const stop = es ? " · Responde STOP para salir" : " · Reply STOP to opt out";
  const evs = c.events || [];
  switch (c.kind) {
    case "invite": {
      const live = evs.filter(e => ["published", "poll"].includes(STATUS.get(e.id) || "published"));
      if (!live.length) return null;
      const hosts = [...new Set(live.map(e => e.host).filter(Boolean))];
      const who = hosts.length === 1 ? hosts[0] : "FRamily";
      if (live.length === 1 && STATUS.get(live[0].id) === "poll") {
        const e = live[0];
        return es
          ? `FRamily: ¡Hola ${first(c.name)}! 👋 ${who} quiere organizar ${nm(e, c.lang)} — ayúdanos a elegir la fecha 🗓️ 👉 ${L(e.id)}${stop}`
          : `FRamily: Hey ${first(c.name)}! 👋 ${who} wants to get ${nm(e, c.lang)} on the calendar — help pick the date 🗓️ 👉 ${L(e.id)}${stop}`;
      }
      const shown = live.slice(0, 3); const more = live.length - shown.length;
      const list = shown.map(e => STATUS.get(e.id) === "poll" ? `${nm(e, c.lang)} (${es ? "fecha por votar" : "date TBD, vote"})` : `${nm(e, c.lang)} ${whenStr(e.starts_at, c.lang)}`).join(", ") + (more > 0 ? (es ? ` y ${more} más` : ` and ${more} more`) : "");
      return es
        ? `FRamily: ¡Hola ${first(c.name)}! 🎉 ${who} te invita: ${list}. Confirma aquí 👉 ${L(live[0].id)}${stop}`
        : `FRamily: Hey ${first(c.name)}! 🎉 ${who} invited you: ${list}. Say you're in 👉 ${L(live[0].id)}${stop}`;
    }
    case "rsvp": {
      if (!evs.length) return null;
      const shown = evs.slice(0, 3); const more = evs.length - shown.length;
      const list = shown.map(e => `${nm(e, c.lang)} ${whenStr(e.starts_at, c.lang)}`).join(", ") + (more > 0 ? (es ? ` y ${more} más` : ` and ${more} more`) : "");
      return es
        ? `FRamily: ¡Listo, ${first(c.name)}! 🙌 Vas para ${list}. Cambia cuando quieras: ${L(evs[0].id)}${stop}`
        : `FRamily: You're in, ${first(c.name)}! 🙌 ${list}. Change anytime: ${L(evs[0].id)}${stop}`;
    }
    case "receipt": {
      const e = evs[0]; const amt = money(c.extra?.amount_cents || 0);
      return es ? `FRamily: ¡Recibido! 💸 ${amt} para ${nm(e, c.lang)}. Ya estás listo 🎉` : `FRamily: Got it! 💸 ${amt} for ${nm(e, c.lang)} — you're all set 🎉`;
    }
    case "b2_in": {
      const e = evs[0]; const x = c.extra || {};
      const home = (!!e.host && e.host !== "FRamily") || /'\s*$/.test(e.venue || "");
      let s = es ? `FRamily: ¡Ya casi! 🎉 ${nm(e, c.lang)} es ${whenStr(e.starts_at, c.lang)}` : `FRamily: Almost time! 🎉 ${nm(e, c.lang)} is ${whenStr(e.starts_at, c.lang)}`;
      s += e.address ? `, ${e.address}.` : ".";
      if (home && x.bring) s += es ? ` Llevas: ${x.bring} 🍽️.` : ` You're bringing: ${x.bring} 🍽️.`;
      else if (!home && e.parking) s += ` ${e.parking}.`;
      if (x.owed_cents > 0) s += es ? ` 💵 Pendiente ${money(x.owed_cents)} · Zelle ${x.zelle}.` : ` 💵 ${money(x.owed_cents)} still due · Zelle ${x.zelle}.`;
      s += es ? ` Responde Y si sigues en pie 🙌 ${L(e.id)}` : ` Reply Y if you're still coming 🙌 ${L(e.id)}`;
      return s;
    }
    case "deadline": {
      const e = evs[0]; const x = c.extra || {};
      const left = x.cap ? Math.max(0, x.cap - (x.in || 0)) : null;
      const tail = left !== null && left <= 8 ? (es ? ` Quedan ${left} lugares.` : ` ${left} spots left.`) : "";
      return es
        ? `FRamily: ⏰ Los RSVPs para ${nm(e, c.lang)} (${whenStr(e.starts_at, c.lang)}) cierran mañana.${tail} ¿Van? Toca Me apunto o No puedo 👉 ${L(e.id)}`
        : `FRamily: ⏰ RSVPs for ${nm(e, c.lang)} (${whenStr(e.starts_at, c.lang)}) close tomorrow.${tail} You in? Tap I'm in or Can't make it 👉 ${L(e.id)}`;
    }
    case "b2_maybe": {
      const e = evs[0];
      return es
        ? `FRamily: ${nm(e, c.lang)} es ${whenStr(e.starts_at, c.lang)} — ¿todavía decidiendo? 🤔 Toca Me apunto o No puedo 👉 ${L(e.id)}`
        : `FRamily: ${nm(e, c.lang)} is ${whenStr(e.starts_at, c.lang)} — still deciding? 🤔 Tap I'm in or Can't make it 👉 ${L(e.id)}`;
    }
    case "nudge": {
      const e = evs[0];
      return es
        ? `FRamily: ${nm(e, c.lang)} es ${whenStr(e.starts_at, c.lang)}${e.venue ? ` en ${e.venue}` : ""} 🎉 Nos encantaría verlos — ¿van? Toca Me apunto o No puedo 👉 ${L(e.id)}`
        : `FRamily: ${nm(e, c.lang)} is ${whenStr(e.starts_at, c.lang)}${e.venue ? ` at ${e.venue}` : ""} 🎉 We'd love to have you — are you coming? Tap I'm in or Can't make it 👉 ${L(e.id)}`;
    }
    case "morning": {
      const e = evs[0];
      return es
        ? `FRamily: ¡Es hoy! 🎉 ${nm(e, c.lang)} ${timeStr(e.starts_at)} · ${e.venue || e.address}. ¡Nos vemos! 👋 ${L(e.id)}`
        : `FRamily: It's today! 🎉 ${nm(e, c.lang)} ${timeStr(e.starts_at)} · ${e.venue || e.address}. See you there 👋 ${L(e.id)}`;
    }
    case "digest": {
      const e = evs[0]; const x = c.extra || {};
      let s = `FRamily digest 📊 ${nm(e, "en")} ${whenStr(e.starts_at, "en")}: ${x.in} in (${x.heads} people)`;
      if (x.maybe) s += `, ${x.maybe} maybe`;
      if (x.unpaid_cents > 0) s += ` · ${money(x.unpaid_cents)} unpaid`;
      if (x.new_week) s += ` · ${x.new_week} new this week`;
      if (x.bring) s += ` · bringing: ${x.bring}`;
      return s + `. ${L(e.id)}`;
    }
  }
  return null;
}

function dedupe(c: Cand, ny: { ymd: string }): string {
  const ids = (c.events || []).map(e => e.id).sort().join("+");
  switch (c.kind) {
    case "invite": case "rsvp": return `${c.kind}:${c.family_id}:${ids}:${Date.now()}`; // marked via sms_mark, so unique per send
    case "receipt": return `receipt:${c.family_id}:${c.event_id}`;
    case "b2_in": case "b2_maybe": return `b2:${c.family_id}:${c.event_id}`;
    case "deadline": return `dl:${c.family_id}:${c.event_id}`;
    case "nudge": return `ng:${c.family_id}:${c.event_id}`;
    case "morning": return `m:${c.family_id}:${c.event_id}`;
    case "digest": return `d:${c.phone}:${c.event_id}:${ny.ymd}`;
  }
  return `${c.kind}:${c.phone}:${Date.now()}`;
}

function gateOpen(kind: string, ny: { hour: number; dow: string }): boolean {
  if (ny.hour < 9 || ny.hour >= 20) return false;
  if ((kind === "b2_in" || kind === "b2_maybe" || kind === "deadline" || kind === "nudge") && ny.hour < 10) return false;
  if (kind === "digest" && (ny.dow !== "Sun" || ny.hour < 18)) return false;
  return true;
}

let STATUS_CB = "";
async function twilio(to: string, body: string) {
  const sid = Deno.env.get("TWILIO_SID"), tok = Deno.env.get("TWILIO_TOKEN"), from = Deno.env.get("TWILIO_FROM");
  if (!sid || !tok || !from) throw new Error("twilio_secrets_missing");
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${sid}:${tok}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: "+1" + to, From: from, Body: body, ...(STATUS_CB ? { StatusCallback: STATUS_CB } : {}) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || `twilio_${r.status}`);
  return j.sid as string;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const { data: st } = await sb.from("settings").select("key,value").in("key", ["sms_paused", "sms_live", "site_url", "cron_key", "inbound_key"]);
  const S = Object.fromEntries((st || []).map((r: any) => [r.key, r.value]));
  STATUS_CB = S.inbound_key ? `${Deno.env.get("SUPABASE_URL")}/functions/v1/sms-status?k=${S.inbound_key}` : "";
  if (!S.cron_key || url.searchParams.get("k") !== S.cron_key) return new Response("nope", { status: 403 });
  await sb.rpc("events_publish_due");
  if (S.sms_paused === "1") return Response.json({ paused: true });
  const live = S.sms_live === "1" && !dry;
  const site = (S.site_url || "").replace(/\/?$/, "/");
  const ny = nyParts();

  { const { data: cu } = await sb.from("events").select("id,custom,status,surprise,surprise_person,surprise_name"); CUSTOM.clear(); STATUS.clear(); SURPRISE.clear();
    const pids = (cu || []).filter((r: any) => r.surprise && r.surprise_person).map((r: any) => r.surprise_person);
    const famOf = new Map<string, string>();
    if (pids.length) { const { data: pp } = await sb.from("people").select("id,family_id").in("id", pids); (pp || []).forEach((p: any) => famOf.set(p.id, p.family_id)); }
    (cu || []).forEach((r: any) => { if (r.custom) CUSTOM.add(r.id); STATUS.set(r.id, r.status); if (r.surprise) SURPRISE.set(r.id, { name: r.surprise_name || "", fam: r.surprise_person ? (famOf.get(r.surprise_person) || null) : null }); }); }
  const { data: cands, error } = await sb.rpc("sms_candidates");
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // one text per phone per kind-batch: dedupe household by phone
  const out: any[] = []; let sent = 0, queued = 0, skipped = 0;
  const { data: nud } = await sb.rpc("sms_nudge_candidates");
  const all = [...(cands as Cand[]), ...(((nud as Cand[]) || []))];
  // reminders for the same phone in the same run go out as ONE text
  const MERGE = new Set(["b2_in", "b2_maybe", "morning", "deadline", "nudge"]);
  const batch = new Map<string, { id: string; c: Cand; body: string }[]>();
  for (const c of all) {
    if (!gateOpen(c.kind, ny)) { skipped++; continue; }
    if (c.kind !== "invite" && (c.events || []).some(e => !ready(e.id))) { skipped++; continue; }
    { const sp = (c.events || []).map(e => SURPRISE.get(e.id)).filter(Boolean) as { name: string; fam: string | null }[];
      if (sp.some(x => x.fam && x.fam === c.family_id)) { skipped++; continue; } }
    let body = compose(c, site); if (!body) { skipped++; continue; }
    { const sp = (c.events || []).map(e => SURPRISE.get(e.id)).filter(Boolean) as { name: string }[];
      if (sp.length && c.kind !== "digest") body = (c.lang === "es" ? `🤫 Sorpresa para ${sp[0].name} — ni una palabra. ` : `🤫 Surprise for ${sp[0].name} — keep it quiet. `) + body; }
    const key = dedupe(c, ny);
    const ids = (c.events || []).map(e => e.id);
    if (!live) { out.push({ kind: c.kind, to: c.phone, body }); queued++; continue; }
    const ins = await sb.from("sms_outbox").insert({ dedupe_key: key, kind: c.kind, family_id: c.family_id, event_id: c.event_id, to_phone: c.phone, body }).select("id").single();
    if (ins.error) { skipped++; continue; } // duplicate → already handled
    if (MERGE.has(c.kind)) { const a = batch.get(c.phone) || []; a.push({ id: ins.data.id, c, body }); batch.set(c.phone, a); continue; }
    try {
      const sid = await twilio(c.phone, body);
      await sb.from("sms_outbox").update({ status: "sent", sent_at: new Date().toISOString(), twilio_sid: sid }).eq("id", ins.data.id);
      await sb.from("sms_log").insert({ family_id: c.family_id, event_id: c.event_id, kind: c.kind, to_phone: c.phone, body, sent_at: new Date().toISOString(), twilio_sid: sid, status: "sent" });
      if (c.family_id) await sb.rpc("sms_mark", { p_kind: c.kind, p_family: c.family_id, p_events: ids });
      sent++;
    } catch (e) {
      await sb.from("sms_outbox").update({ status: "error", error: String(e) }).eq("id", ins.data.id);
      skipped++;
    }
  }
  for (const [phone, items] of batch) {
    const body = items.map((x, i) => i ? x.body.replace(/^FRamily: /, "") : x.body).join("\n\n");
    const idsRow = items.map(x => x.id);
    try {
      const sid = await twilio(phone, body);
      await sb.from("sms_outbox").update({ status: "sent", sent_at: new Date().toISOString(), twilio_sid: sid }).in("id", idsRow);
      await sb.from("sms_log").insert({ family_id: items[0].c.family_id, event_id: items[0].c.event_id, kind: items.length > 1 ? "combo" : items[0].c.kind, to_phone: phone, body, sent_at: new Date().toISOString(), twilio_sid: sid, status: "sent" });
      sent++;
    } catch (e) {
      await sb.from("sms_outbox").update({ status: "error", error: String(e) }).in("id", idsRow);
      skipped += items.length;
    }
  }
  // one-off texts queued directly in the outbox (e.g. Secret Santa draws)
  let oneoff = 0, released = 0;
  if (gateOpen("rsvp", ny)) {
    // host-written messages (send now / scheduled) → outbox rows, one per household phone
    if (live) { const rel = await sb.rpc("host_messages_release", { p_site: site, p_fn: Deno.env.get("SUPABASE_URL") }); released = rel.data || 0; }
    const { data: q } = await sb.from("sms_outbox").select("id,to_phone,body,family_id,event_id,kind").eq("status", "queued").is("sent_at", null).in("kind", ["santa", "oneoff"]).limit(50);
    for (const row of q || []) {
      if (!live) { out.push({ kind: row.kind, to: row.to_phone, body: row.body }); queued++; continue; }
      try {
        const sid = await twilio(row.to_phone, row.body);
        await sb.from("sms_outbox").update({ status: "sent", sent_at: new Date().toISOString(), twilio_sid: sid }).eq("id", row.id);
        await sb.from("sms_log").insert({ family_id: row.family_id, event_id: row.event_id, kind: row.kind, to_phone: row.to_phone, body: row.body, sent_at: new Date().toISOString(), twilio_sid: sid, status: "sent" });
        oneoff++;
      } catch (e) { await sb.from("sms_outbox").update({ status: "error", error: String(e) }).eq("id", row.id); }
    }
  }
  return Response.json({ live, ny, candidates: all.length, sent, oneoff, released, queued, skipped, preview: live ? undefined : out.slice(0, 20) });
});
