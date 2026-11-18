// FRamily Hub — link previews.
//   /og/<event_id>?via=…      one host-created gathering
//   /og/l/<link_code>         a host/admin link covering several gatherings (2×2 preview grid)
//   /og/grid?ids=a,b,c,d      the composed 1200×630 grid image (cached in storage)
//   /og/cover/<event_id>      auto-made themed 1200×630 card for a custom gathering with no photo (cached)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const FN = `${Deno.env.get("SUPABASE_URL")}/functions/v1/og`;

async function site() { const { data: s } = await sb.from("settings").select("value").eq("key", "site_url").maybeSingle(); return (s?.value || "https://framilyfun.github.io/").replace(/\/?$/, "/"); }
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", timeZone: "America/New_York" });
// Custom gatherings always get the composed card (see cover()): host photo + card, or themed backdrop + card.
const thumb = (e: any, s: string) => e.custom ? `${FN}/cover/${e.id}` : (e.cover_url || `${s}img/og/${e.id}.jpg`);

// Theme palette — keep in step with THEMES in index.html (fg, accent). Backdrops live at img/og/bg/<theme>.jpg.
const THEMES: Record<string, [number, number]> = {
  moody: [0xf3e7d0, 0xd9b56c], harvest: [0x5a3a1e, 0x8a5a2b], tartan: [0xf4ecdc, 0xf2c02b], gameshow: [0xf3e7d0, 0xd4af37],
  neon: [0xf6ebd9, 0x5ee6c3], summer: [0x1f3a4d, 0xe8743b], brunch: [0x5a3340, 0xd98ba0], confetti: [0xfff7e6, 0xff6b6b],
};
const rgba = (hex: number, a = 0xff) => ((hex << 8) | a) >>> 0;
// Seasonal palette for the photo card — mirrors the site's seasons (index.html seasonOf/html[data-season]). [scrim, fg, accent]
const SEASON_PAL: Record<string, [number, number, number]> = {
  holiday: [0x101e16, 0xf3e7d0, 0xd9b56c], winter: [0x141923, 0xf4f3ee, 0xcfd8e3], spring: [0x2b5243, 0xfbf6ec, 0xf2b7c6],
  summer: [0x0b5570, 0xfff6e5, 0xffb703], fall: [0x46200f, 0xf6e7d3, 0xe08e3a],
};
function seasonOf(iso: string): string {
  const d = new Date(iso); const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).formatToParts(d);
  const m = +(p.find(x => x.type === "month")?.value || 1), day = +(p.find(x => x.type === "day")?.value || 1); const md = m * 100 + day;
  if (md >= 1115 || md <= 101) return "holiday"; if (md < 320) return "winter"; if (md < 621) return "spring"; if (md < 922) return "summer"; return "fall";
}
const WARM: Record<string, string[]> = {
  en: ["Come be with us.", "Save us a seat next to you.", "Bring the kids. Bring a friend.", "We'd love to see your face."],
  es: ["Ven a estar con nosotros.", "Guárdanos un lugar a tu lado.", "Trae a los niños. Trae a un amigo.", "Nos encantaría verte."],
};
let FONTS: { serif: Uint8Array; sans: Uint8Array } | null = null;
async function fonts(s: string) {
  if (FONTS) return FONTS;
  const [a, b] = await Promise.all([fetch(`${s}img/font/Fraunces-Display.ttf`), fetch(`${s}img/font/Hanken-SemiBold.ttf`)]);
  if (!a.ok || !b.ok) throw new Error("fonts");
  FONTS = { serif: new Uint8Array(await a.arrayBuffer()), sans: new Uint8Array(await b.arrayBuffer()) };
  return FONTS;
}
function wrap(text: string, max: number): string[] {
  const words = text.split(/\s+/); const lines: string[] = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) lines.push(cur); return lines.slice(0, 3);
}
function hline(img: Image, x: number, y: number, w: number, h: number, color: number) { img.composite(new Image(w, h).fill(color), x, y); }
function frame(img: Image, x: number, y: number, w: number, h: number, color: number, t = 2) {
  hline(img, x, y, w, t, color); hline(img, x, y + h - t, w, t, color); hline(img, x, y, t, h, color); hline(img, x + w - t, y, t, h, color);
}
async function cover(id: string, s: string): Promise<Response> {
  const { data: e } = await sb.from("events").select("id,name_en,starts_at,venue,theme,host_label,cover_url").eq("id", id).maybeSingle();
  if (!e) return Response.redirect(`${s}img/og/framily.jpg`, 302);
  const theme = THEMES[e.theme] ? e.theme : "moody";
  // cache key changes whenever the visible fields change (v2 = warm layout)
  let h = 7; for (const ch of `v4|${e.name_en}|${e.starts_at}|${e.venue}|${theme}|${e.host_label}|${e.cover_url || ""}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const key = `og/cover-${e.id}-${h.toString(36)}.jpg`;
  const { data: cached } = await sb.storage.from("inspo").download(key);
  if (cached) return new Response(await cached.arrayBuffer(), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
  let [fg, ac] = THEMES[theme];
  const W = 1200, H = 630;
  let img: Image | null = null;
  if (e.cover_url) {
    // host photo: cover-fit, then a left→right + bottom ink scrim so the card reads and faces stay visible on the right
    try {
      const r = await fetch(e.cover_url); if (!r.ok) throw 0;
      img = await Image.decode(new Uint8Array(await r.arrayBuffer())); img.cover(W, H);
      const [sc, sfg, sac] = SEASON_PAL[seasonOf(e.starts_at)] || SEASON_PAL.holiday;
      const scrim = new Image(W, H).fill((x: number, y: number) => { const a = 225 * Math.max(0, 1 - (x / W) / 0.8) + 110 * Math.pow(y / H, 2); return rgba(sc, Math.min(255, Math.round(a))); });
      img.composite(scrim, 0, 0); fg = sfg; ac = sac;
    } catch (_) { img = null; }
  }
  if (!img) {
    try { const r = await fetch(`${s}img/og/bg/${theme}.jpg`); if (!r.ok) throw 0; img = await Image.decode(new Uint8Array(await r.arrayBuffer())); img.cover(W, H); }
    catch (_) { img = new Image(W, H).fill(rgba(0x16301f)); }
  }
  frame(img, 40, 40, 1120, 550, rgba(ac, 0xcc), 2); frame(img, 48, 48, 1104, 534, rgba(ac, 0x80), 1);
  try {
    const f = await fonts(s);
    const host = (e.host_label || "FRamily").toUpperCase();
    img.composite(Image.renderText(f.sans, 24, `${host}  ·  INVITES YOU TO`, rgba(ac)), 100, 108);
    const lines = wrap(e.name_en || "A FRamily gathering", e.cover_url ? 18 : 24);
    const size = lines.length === 1 ? 84 : lines.length === 2 ? 70 : 56;
    let y = 150;
    for (const ln of lines) { img.composite(Image.renderText(f.serif, size, ln, rgba(fg)), 96, y); y += Math.round(size * 1.18); }
    hline(img, 100, y + 14, 140, 2, rgba(ac)); img.composite(new Image(8, 8).fill(rgba(ac)), 246, y + 11);
    const sub = `${when(e.starts_at).toUpperCase()}${e.venue && e.venue !== "TBD" ? "  ·  " + String(e.venue).toUpperCase() : ""}`;
    img.composite(Image.renderText(f.sans, 26, sub.slice(0, 52), rgba(ac)), 100, y + 36);
    const warm = WARM.en[h % WARM.en.length];
    img.composite(Image.renderText(f.serif, 30, warm, rgba(fg)), 100, Math.min(y + 80, 470));
    img.composite(Image.renderText(f.serif, 28, "FRamily", rgba(ac)), 100, 518);
    const cta = Image.renderText(f.sans, 20, "Tap to see the details and say you're in", rgba(fg, 0xdd));
    img.composite(cta, 1100 - cta.width, 526);
  } catch (_) { /* fonts unavailable — ship the backdrop with the frame */ }
  const out = await img.encodeJPEG(88);
  await sb.storage.from("inspo").upload(key, out, { contentType: "image/jpeg", upsert: true }).catch(() => {});
  return new Response(out, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
}

function page(title: string, desc: string, img: string, target: string, url: string) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · FRamily</title>
<meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta property="og:type" content="website"><meta property="og:site_name" content="FRamily">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:url" content="${esc(url)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(img)}">
<script>location.replace(${JSON.stringify(target)});</script>
<style>body{margin:0;background:#16301F;color:#F3E7D0;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh}a{color:#D9B56C}</style></head>
<body><p>Opening the FRamily hub… <a href="${esc(target)}">tap here</a> if it doesn't.</p></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}

async function grid(ids: string[], s: string): Promise<Response> {
  const key = `og/${ids.slice().sort().join("+")}.jpg`;
  const { data: cached } = await sb.storage.from("inspo").download(key);
  if (cached) return new Response(await cached.arrayBuffer(), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
  const { data: evs } = await sb.from("events").select("id,custom,cover_url").in("id", ids);
  const ordered = ids.map(id => (evs || []).find((e: any) => e.id === id)).filter(Boolean).slice(0, 4);
  const W = 1200, H = 630, G = 6;
  const canvas = new Image(W, H).fill(0x16301fff);
  const n = ordered.length;
  const cells = n === 1 ? [[0, 0, W, H]] : n === 2 ? [[0, 0, W / 2 - G / 2, H], [W / 2 + G / 2, 0, W / 2 - G / 2, H]] : n === 3
    ? [[0, 0, W / 2 - G / 2, H], [W / 2 + G / 2, 0, W / 2 - G / 2, H / 2 - G / 2], [W / 2 + G / 2, H / 2 + G / 2, W / 2 - G / 2, H / 2 - G / 2]]
    : [[0, 0, W / 2 - G / 2, H / 2 - G / 2], [W / 2 + G / 2, 0, W / 2 - G / 2, H / 2 - G / 2], [0, H / 2 + G / 2, W / 2 - G / 2, H / 2 - G / 2], [W / 2 + G / 2, H / 2 + G / 2, W / 2 - G / 2, H / 2 - G / 2]];
  for (let i = 0; i < n; i++) {
    const [x, y, w, h] = cells[i].map(Math.round);
    try {
      const r = await fetch(thumb(ordered[i], s)); if (!r.ok) continue;
      const im = await Image.decode(new Uint8Array(await r.arrayBuffer()));
      im.cover(w, h); canvas.composite(im, x, y);
    } catch (_) { /* leave the ink background */ }
  }
  const out = await canvas.encodeJPEG(84);
  await sb.storage.from("inspo").upload(key, out, { contentType: "image/jpeg", upsert: true }).catch(() => {});
  return new Response(out, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const parts = u.pathname.split("/").filter(Boolean); const i = parts.indexOf("og");
  const a = parts[i + 1] || u.searchParams.get("id") || "", b = parts[i + 2] || "";
  const s = await site();

  if (a === "cover" && b) return cover(b, s);
  if (a === "grid") { const ids = (u.searchParams.get("ids") || "").split(",").filter(Boolean).slice(0, 4); if (!ids.length) return Response.redirect(`${s}img/og/framily.jpg`, 302); return grid(ids, s); }

  if (a === "l" && b) {
    const { data: l } = await sb.from("links").select("code,event_ids,label,host_family").eq("code", b.toLowerCase()).maybeSingle();
    if (!l) return Response.redirect(s, 302);
    const { data: evs } = await sb.from("events").select("id,name_en,starts_at,venue,cover_url,custom,host_label,sort").in("id", l.event_ids).eq("active", true).order("sort");
    const list = evs || []; if (!list.length) return Response.redirect(s, 302);
    const { data: hf } = await sb.from("families").select("household,name").eq("id", l.host_family).maybeSingle();
    const who = hf?.household || hf?.name || "FRamily";
    const names = list.map((e: any) => e.name_en);
    const title = list.length === 1 ? `${names[0]} · ${when(list[0].starts_at)}` : `${names.slice(0, 2).join(", ")}${list.length > 2 ? ` + ${list.length - 2} more` : ""}`;
    const desc = `${who} invites you to ${list.length === 1 ? "this gathering" : `${list.length} FRamily gatherings`}. Tap to see the details and say you're in.`;
    const img = list.length === 1 ? thumb(list[0], s) : `${FN}/grid?ids=${list.slice(0, 4).map((e: any) => e.id).join(",")}`;
    const first = list[0];
    const target = first.custom ? `${FN}/${first.id}?via=${l.code}` : `${s}#${first.id}?via=${l.code}`;
    return page(title, desc, img, target, req.url);
  }

  // single host-created gathering
  const { data: e } = await sb.from("events").select("id,name_en,starts_at,venue,cover_url,host_label,custom").eq("id", a).maybeSingle();
  if (!e) return Response.redirect(s, 302);
  const q = u.search ? u.search.replace(/^\?/, "") : "";
  const target = `${s}#${esc(e.id)}${q ? "?" + q : ""}`;
  const title = `${e.name_en} · ${when(e.starts_at)}${e.venue && e.venue !== "TBD" ? " · " + e.venue : ""}`;
  return page(title, `${e.host_label || "FRamily"} invites you. Tap to see the details and say you're in.`, thumb(e, s), target, req.url);
});
