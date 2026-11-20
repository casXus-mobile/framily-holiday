// FRamily Hub — wish list helpers.
//   POST {token, person, url}         → unfurl a product link: {title, image, price, site}
//   POST {token, person, data}        → upload a photo (data URL) → {url}
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const dec = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
function meta(html: string, keys: string[]): string | null {
  for (const k of keys) {
    const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*content=["']([^"']+)["']`, "i");
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i");
    const m = html.match(re) || html.match(re2); if (m) return dec(m[1]);
  }
  return null;
}
function price(html: string): string | null {
  const p = meta(html, ["product:price:amount", "og:price:amount", "price", "twitter:data1"]);
  if (p && /\d/.test(p)) { const n = p.replace(/[^\d.]/g, ""); if (n) return `$${(+n).toFixed(2).replace(/\.00$/, "")}`; }
  // JSON-LD offers
  const ld = html.match(/"price"\s*:\s*"?(\d+(?:\.\d{1,2})?)"?/); if (ld) return `$${(+ld[1]).toFixed(2).replace(/\.00$/, "")}`;
  const m = html.match(/\$\s?(\d{1,4}(?:,\d{3})*(?:\.\d{2})?)/); if (m) return `$${m[1]}`;
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: { token?: string; person?: string; url?: string; data?: string };
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const { token, person } = body;
  if (!token || !person) return json({ error: "missing" }, 400);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: fam } = await sb.from("families").select("id").eq("token", token).maybeSingle();
  if (!fam) return json({ error: "bad_token" }, 403);
  const { data: p } = await sb.from("people").select("id").eq("id", person).eq("family_id", fam.id).maybeSingle();
  if (!p) return json({ error: "not_yours" }, 403);

  if (body.data) {
    const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(body.data);
    if (!m) return json({ error: "bad_image" }, 400);
    const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
    if (bytes.length > 2_500_000) return json({ error: "too_big" }, 413);
    const path = `wish/${person}/${crypto.randomUUID()}.${m[2] === "jpeg" ? "jpg" : m[2]}`;
    const { error } = await sb.storage.from("inspo").upload(path, bytes, { contentType: m[1], upsert: false });
    if (error) return json({ error: "upload", detail: error.message }, 500);
    return json({ ok: true, url: sb.storage.from("inspo").getPublicUrl(path).data.publicUrl });
  }

  let url = (body.url || "").trim(); if (!url) return json({ error: "missing" }, 400);
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  let u: URL; try { u = new URL(url); } catch { return json({ error: "bad_url" }, 400); }
  const site = u.hostname.replace(/^www\./, "");

  // Amazon wish list → try to read every item; fall back to "the list as one card"
  if (/amazon\./i.test(u.hostname) && /\/hz\/wishlist\/ls\//i.test(u.pathname)) {
    const items: { title: string; url: string; image: string | null; price: string | null }[] = [];
    let listTitle: string | null = null;
    try {
      const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetch(url, { redirect: "follow", signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "Accept": "text/html", "Accept-Language": "en-US,en;q=0.9" } });
      clearTimeout(tm);
      if (r.ok) {
        const html = await r.text();
        listTitle = (html.match(/id="profile-list-name"[^>]*>([^<]{1,80})</) || html.match(/<title[^>]*>([^<]{1,80})</))?.[1]?.trim() || null;
        const re = /id="itemName_([A-Z0-9]+)"[^>]*title="([^"]{1,200})"[^>]*href="([^"]+)"/g; let m;
        while ((m = re.exec(html)) && items.length < 40) {
          const id = m[1]; const title = dec(m[2]); const href = m[3].startsWith("http") ? m[3] : `${u.origin}${m[3]}`;
          const img = html.match(new RegExp(`id="itemImage_${id}"[\\s\\S]{0,400}?<img[^>]+src="([^"]+)"`))?.[1] || null;
          const pr = html.match(new RegExp(`id="itemPrice_${id}"[\\s\\S]{0,300}?\\$\\s?([\\d,]+(?:\\.\\d{2})?)`))?.[1] || null;
          items.push({ title, url: href.split("?")[0], image: img, price: pr ? `$${pr}` : null });
        }
      }
    } catch (_) { /* blocked or slow — fall through */ }
    return json({ ok: true, url, site, list: true, listTitle, items });
  }
  try {
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 6000);
    const r = await fetch(url, { redirect: "follow", signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" } });
    clearTimeout(tm);
    if (!r.ok) return json({ ok: true, url, site, title: null, image: null, price: null, partial: true });
    const html = (await r.text()).slice(0, 400_000);
    let title = meta(html, ["og:title", "twitter:title"]) || (html.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1] ? dec(html.match(/<title[^>]*>([^<]{1,200})<\/title>/i)![1]) : null);
    if (title) title = title.replace(/\s*[|·–-]\s*(Amazon\.com|Target|Walmart\.com|Etsy|Best Buy).*$/i, "").slice(0, 120);
    let image = meta(html, ["og:image", "og:image:secure_url", "twitter:image", "image"]);
    if (image && image.startsWith("/")) image = `${u.origin}${image}`;
    if (!image) { const m = html.match(/"hiRes"\s*:\s*"(https?:[^"]+)"/) || html.match(/id="landingImage"[^>]*src="(https?:[^"]+)"/); if (m) image = m[1]; }
    return json({ ok: true, url, site, title, image, price: price(html), partial: !title });
  } catch (_) {
    return json({ ok: true, url, site, title: null, image: null, price: null, partial: true });
  }
});
