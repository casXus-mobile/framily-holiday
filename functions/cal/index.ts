// FRamily Hub — personal calendar feed (webcal) v8 (NY TZID, earliest of start/arrive, site deep links). Gatherings you're in + birthdays/anniversaries of connected households + opt-in 🇩🇴 / 🏫 layers.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { drHolidays, BC_OUT } from "./holidays.ts";

function esc(s: string) { return (s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
function ts(d: string) { return new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); }
// local wall-clock time in New York, for DTSTART;TZID=America/New_York (no "(GMT)" second line on iPhones)
function tsNY(d: string) { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(d)).map(x => [x.type, x.value])); return `${p.year}${p.month}${p.day}T${p.hour === "24" ? "00" : p.hour}${p.minute}${p.second}`; }
const VTZ = ["BEGIN:VTIMEZONE", "TZID:America/New_York", "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT", "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD", "END:VTIMEZONE"];
function fold(line: string) { const out: string[] = []; let s = line; while (s.length > 72) { out.push(s.slice(0, 72)); s = " " + s.slice(72); } out.push(s); return out.join("\r\n"); }
const slug = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const token = url.searchParams.get("t");
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return new Response("missing token", { status: 400 });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: fam } = await sb.from("families").select("id,name,lang,phone,household,cal_dr,cal_bc").eq("token", token).maybeSingle();
  if (!fam) return new Response("not found", { status: 404 });
  const { data: st } = await sb.from("settings").select("key,value").in("key", ["site_url"]);
  const SITE = ((st || []).find((r: any) => r.key === "site_url")?.value || "https://framilyfun.github.io/").replace(/\/?$/, "/");
  const es = fam.lang === "es";
  const now = ts(new Date().toISOString());
  const lines: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FRamily//Hub//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:FRamily", "X-WR-TIMEZONE:America/New_York", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H", ...VTZ];

  // gatherings I'm in (published only)
  const { data: rows } = await sb.from("rsvps").select("event_id,status,headcount,players,watchers,paid_confirmed,events(id,name_en,name_es,venue,address,arrive_at,starts_at,ends_at,price_cents,host_label,zelle,status,active,custom,surprise,surprise_person,surprise_name)").eq("family_id", fam.id).eq("status", "in");
  for (const r of rows || []) {
    const e: any = (r as any).events; if (!e || !e.active || e.status !== "published") continue;
    if (e.surprise && e.surprise_person) { const { data: hp } = await sb.from("people").select("family_id").eq("id", e.surprise_person).maybeSingle(); if (hp && hp.family_id === fam.id) continue; }
    const name = (e.surprise ? "🤫 " : "") + (es ? e.name_es : e.name_en);
    const startIso = [e.starts_at, e.arrive_at].filter(Boolean).map(x => new Date(x).getTime()).sort((a, b) => a - b)[0]; const start = new Date(startIso).toISOString();
    const end = e.ends_at ? new Date(e.ends_at) : new Date(new Date(e.starts_at).getTime() + 2.5 * 3600e3);
    const n = e.id === "topgolf" ? r.players : r.headcount;
    const cost = e.price_cents ? `${es ? "Tu total" : "Your total"}: $${(n * e.price_cents / 100).toFixed(0)} (${n} x $${e.price_cents / 100}) · ${r.paid_confirmed ? (es ? "pagado" : "paid") : `Zelle ${e.zelle || "954-376-0188"}`}` : "";
    const link = e.custom ? `${SITE}#${e.id}` : `${SITE}g/${e.id}`;
    const desc = [`${name} · FRamily`, e.venue, e.address, cost, `${es ? "Anfitrión" : "Host"}: ${e.host_label || "FRamily"}`, link].filter(Boolean).join("\n");
    lines.push("BEGIN:VEVENT", `UID:framily-${e.id}-${fam.id}@framily`, `DTSTAMP:${now}`, `DTSTART;TZID=America/New_York:${tsNY(start)}`, `DTEND;TZID=America/New_York:${tsNY(end.toISOString())}`, fold(`SUMMARY:${esc(name)} (FRamily)`), fold(`LOCATION:${esc([e.venue, e.address].filter(Boolean).join(", "))}`), fold(`DESCRIPTION:${esc(desc)}`), `URL:${link}`, "BEGIN:VALARM", "TRIGGER:-PT10H", "ACTION:DISPLAY", fold(`DESCRIPTION:${esc(name)} ${es ? "es hoy" : "is today"}`), "END:VALARM", "END:VEVENT");
  }

  // Secret Santa exchange at its own time (only households in the draw): e.g. 3:45 before a 5:30 gathering
  { const { data: sx } = await sb.from("santa_draws").select("label,exchange_at,event_id,events(id,name_en,name_es,starts_at,venue,address,custom,active)").eq("giver_family", fam.id).not("exchange_at", "is", null);
    const seen = new Set<string>();
    for (const d of (sx || []) as any[]) { if (seen.has(d.label)) continue; seen.add(d.label); const e = d.events; if (e && e.active === false) continue;
      const st = new Date(d.exchange_at); const evStart = e ? new Date(e.starts_at) : null;
      const en = evStart && evStart.getTime() > st.getTime() ? evStart : new Date(st.getTime() + 3600e3);
      const nm = `🎁 ${es ? "Intercambio" : "Gift Exchange"} · ${d.label}`;
      const link = e ? (e.custom ? `${SITE}#${e.id}` : `${SITE}g/${e.id}`) : SITE;
      const desc = [`${nm} · FRamily`, e ? (es ? e.name_es : e.name_en) : "", e?.venue, e?.address, es ? "Abre FRamily → Yo para ver a quién le tocó cada uno." : "Open FRamily → Me to see who each of you drew.", link].filter(Boolean).join("\n");
      lines.push("BEGIN:VEVENT", `UID:framily-santa-${slug(d.label)}-${fam.id}@framily`, `DTSTAMP:${now}`, `DTSTART;TZID=America/New_York:${tsNY(st.toISOString())}`, `DTEND;TZID=America/New_York:${tsNY(en.toISOString())}`, fold(`SUMMARY:${esc(nm)} (FRamily)`), fold(`LOCATION:${esc([e?.venue, e?.address].filter(Boolean).join(", "))}`), fold(`DESCRIPTION:${esc(desc)}`), `URL:${link}`, "END:VEVENT");
    } }

  // birthdays + anniversaries of connected households (yearly, all-day)
  const { data: cx } = await sb.rpc("cal_connections", { p_family: fam.id });
  const year = new Date().getFullYear();
  const allDay = (uid: string, md: string, summary: string, desc: string) => {
    const [mm, dd] = md.split("-"); if (!mm || !dd) return;
    const start = `${year}${mm}${dd}`;
    const d2 = new Date(Date.UTC(year, +mm - 1, +dd + 1)); const endS = `${d2.getUTCFullYear()}${String(d2.getUTCMonth() + 1).padStart(2, "0")}${String(d2.getUTCDate()).padStart(2, "0")}`;
    lines.push("BEGIN:VEVENT", `UID:${uid}@framily`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${endS}`, "RRULE:FREQ=YEARLY", fold(`SUMMARY:${esc(summary)}`), fold(`DESCRIPTION:${esc(desc)}`), "TRANSP:TRANSPARENT", "END:VEVENT");
  };
  for (const b of (cx?.birthdays || [])) {
    const who = b.own ? b.name : `${b.name} (${b.household})`;
    // never surface the year — it's only kept so kids' ages stay current
    allDay(`framily-bday-${slug(b.household)}-${slug(b.name)}-${b.md}`, b.md, `🎂 ${who}${es ? " · cumpleaños" : "'s birthday"}`, `${es ? "Cumpleaños de" : "Birthday of"} ${b.name} · FRamily`);
  }
  for (const a of (cx?.anniversaries || [])) {
    const yrs = a.year ? ` · ${es ? "desde" : "since"} ${a.year}` : "";
    allDay(`framily-anniv-${slug(a.household)}-${a.md}`, a.md, `💍 ${a.household}${es ? " · aniversario" : " anniversary"}`, `${es ? "Aniversario de" : "Anniversary of"} ${a.household}${yrs} · FRamily`);
  }

  // opt-in layers
  const dayEv = (uid: string, start: string, endExcl: string, summary: string, desc: string) => {
    lines.push("BEGIN:VEVENT", `UID:${uid}@framily`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${start.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${endExcl.replace(/-/g, "")}`, fold(`SUMMARY:${esc(summary)}`), fold(`DESCRIPTION:${esc(desc)}`), "TRANSP:TRANSPARENT", "END:VEVENT");
  };
  const nextDay = (d: string) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
  if (fam.cal_dr) {
    for (const y of [year - 1, year, year + 1, year + 2]) for (const h of drHolidays(y)) dayEv(`framily-dr-${h.date}`, h.date, nextDay(h.date), `🇩🇴 ${es ? h.es : h.en}`, es ? "Día feriado en República Dominicana · FRamily" : "Public holiday in the Dominican Republic · FRamily");
  }
  if (fam.cal_bc) {
    for (const d of BC_OUT) {
      const br = (d.kind || "").startsWith("break:") ? d.kind!.slice(6) : null;
      dayEv(`framily-bcps-${d.date}`, d.date, nextDay(br || d.date), `🏫 ${es ? d.es : d.en}`, es ? "Escuelas públicas de Broward · FRamily" : "Broward County Public Schools · FRamily");
    }
  }

  lines.push("END:VCALENDAR");
  return new Response(lines.join("\r\n") + "\r\n", { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*" } });
});
