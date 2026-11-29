// FRamily Hub — day-of forecast for a gathering, at its address, for the arrival hour.
//   GET /weather?id=<event_id>   → {ok, when, temp, feels, rain, wind, code, label_en, label_es, icon} or {ok:false, reason}
// Open-Meteo (free, no key). Geocodes once (street address via Nominatim → falls back to ZIP), caches lat/lng on the event;
// forecast cached on the event for 60 minutes. Only inside the 16-day window.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=900" } });
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// WMO weather codes → icon + words
function describe(code: number, night: boolean): [string, string, string] {
  if (code === 0) return [night ? "🌙" : "☀️", night ? "Clear" : "Sunny", night ? "Despejado" : "Soleado"];
  if (code <= 2) return [night ? "🌙" : "🌤️", "Mostly clear", "Mayormente despejado"];
  if (code === 3) return ["☁️", "Cloudy", "Nublado"];
  if (code <= 48) return ["🌫️", "Foggy", "Neblina"];
  if (code <= 57) return ["🌦️", "Drizzle", "Llovizna"];
  if (code <= 67) return ["🌧️", "Rain", "Lluvia"];
  if (code <= 77) return ["🌨️", "Snow", "Nieve"];
  if (code <= 82) return ["🌦️", "Showers", "Chubascos"];
  if (code <= 86) return ["🌨️", "Snow showers", "Nevadas"];
  return ["⛈️", "Thunderstorms", "Tormentas"];
}

async function geocode(addressIn: string): Promise<[number, number] | null> {
  let address = (addressIn || "").trim();
  if (!address) return null;
  if (!/\b[A-Z]{2}\b\s*\d{5}?\s*$/.test(address) && !/\bFL\b/i.test(address)) address += ", FL"; // family is South Florida; bare street lines get a state
  const UA = { "User-Agent": "FRamilyHub/1.0 (framilyfun.github.io)" };
  // 1. US Census geocoder — free, no key, solid for US street addresses
  try {
    const r = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(address)}`, { headers: UA });
    if (r.ok) { const j = await r.json(); const m = j?.result?.addressMatches?.[0]?.coordinates; if (m) return [+m.y, +m.x]; }
  } catch (_) { /* next */ }
  // 2. Nominatim
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=${encodeURIComponent(address)}`, { headers: UA });
    if (r.ok) { const j = await r.json(); if (j?.[0]) return [+j[0].lat, +j[0].lon]; }
  } catch (_) { /* next */ }
  // 3. ZIP centroid
  const zip = address.match(/\b(\d{5})\b/)?.[1];
  if (zip) {
    try {
      const r = await fetch(`https://api.zippopotam.us/us/${zip}`, { headers: UA });
      if (r.ok) { const j = await r.json(); const p = j?.places?.[0]; if (p) return [+p.latitude, +p.longitude]; }
    } catch (_) { /* next */ }
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${zip}&count=1&countryCode=US`);
      if (r.ok) { const j = await r.json(); if (j?.results?.[0]) return [j.results[0].latitude, j.results[0].longitude]; }
    } catch (_) { /* nothing */ }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const u = new URL(req.url); const id = u.searchParams.get("id") || "";
  if (!id) return json({ ok: false, reason: "missing" }, 400);
  const { data: e } = await sb.from("events").select("id,address,venue,arrive_at,starts_at,lat,lng,weather,weather_at").eq("id", id).maybeSingle();
  if (!e) return json({ ok: false, reason: "no_event" }, 404);
  const when = new Date(e.arrive_at || e.starts_at);
  const days = (when.getTime() - Date.now()) / 86400e3;
  if (days < -0.5) return json({ ok: false, reason: "past" });
  let lat = e.lat, lng = e.lng;
  if (lat == null || lng == null) {
    const g = await geocode(e.address || e.venue || ""); if (!g) return json({ ok: false, reason: "no_geo" });
    [lat, lng] = g; await sb.from("events").update({ lat, lng }).eq("id", id);
  }
  if (days > 15.5) return json({ ok: false, reason: "too_far", days: Math.ceil(days) });
  if (e.weather && e.weather_at && Date.now() - new Date(e.weather_at).getTime() < 3600e3) return json(e.weather);

  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,is_day&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=America%2FNew_York&forecast_days=16`);
  if (!r.ok) return json({ ok: false, reason: "upstream" });
  const j = await r.json();
  // pick the hour closest to arrival, in New York time
  const key = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).format(when).replace(" ", "T").slice(0, 13) + ":00";
  let i = (j.hourly.time as string[]).indexOf(key); if (i < 0) return json({ ok: false, reason: "no_hour" });
  const code = j.hourly.weather_code[i]; const night = !j.hourly.is_day[i];
  const [icon, en, es] = describe(code, night);
  // rain chance = max over arrival hour ±2h, so a passing shower shows
  let rain = 0; for (let k = Math.max(0, i - 2); k <= Math.min(j.hourly.time.length - 1, i + 2); k++) rain = Math.max(rain, j.hourly.precipitation_probability[k] || 0);
  const out = { ok: true, when: key, temp: Math.round(j.hourly.temperature_2m[i]), feels: Math.round(j.hourly.apparent_temperature[i]), rain, wind: Math.round(j.hourly.wind_speed_10m[i]), code, icon, label_en: en, label_es: es, fetched: new Date().toISOString() };
  await sb.from("events").update({ weather: out, weather_at: new Date().toISOString() }).eq("id", id);
  return json(out);
});
