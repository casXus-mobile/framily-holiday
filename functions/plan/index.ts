// FRamily Hub — the bench: conversational party-planning for a host. Needs ANTHROPIC_API_KEY secret.
// v9: mode:"translate" fills a host-made gathering's Spanish name/line. v7: draft mode gives the model room to think (it was returning no text at 300 tokens), retries if empty, and accepts long:true for a longer personal invite. v6: adds mode:"studio" (kind + pitch/plan + description → complete proposals). v5: adds mode:"draft" (host text message drafting). v2: accepts a message history ({role,content}[]) and returns {reply, concepts} so the host can refine.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = `You are the FRamily bench: a warm, practical party-planning team for one extended family's private hub (South Florida; mixed ages, kids and grandparents; faith-friendly; budget-aware; Spanish and English speakers). A host is chatting with you about a gathering they want to host. This is a back-and-forth: they may ask for changes ("cheaper", "more for the kids", "earlier", "swap the food"), ask a question, or pick a direction. Always answer in character as the bench.

Rules: keep it real for a home or a casual venue; say "gathering" or "get-together", never "night" as a noun for the event; no alcohol-centered ideas; food should be shareable and claimable as a bring list with quantities; activities should work for 10–40 people across ages; names short and fun; one-line description under 140 characters; dress optional and short. Theme must be one of: moody, harvest, tartan, gameshow, neon, summer, brunch, confetti.

On every turn return ONLY JSON:
{"reply":"one or two warm sentences to the host (under 220 characters) — what you changed or a quick question","concepts":[{"name":"","lead":"","theme":"","dress":"","food":["3-6 items"],"bring":[{"label":"","qty":1,"category":"mains|sides|desserts|drinks|supplies|other"}],"activities":["3-5 items"],"tips":["1-3 short host tips"]}]}
First turn: 2–3 distinct concepts. Keep lists tight (food 3–4, activities 3, tips 1–2) so the answer is quick. Refinement turns: return the updated concept(s) — usually 1–2, carrying forward what the host liked. If the host only asks a question, answer in "reply" and return the current concepts unchanged.`;

type Msg = { role: "user" | "assistant"; content: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: { token?: string; prompt?: string; messages?: Msg[]; concepts?: unknown; lang?: string; mode?: string; event?: Record<string, unknown>; audience?: string; draft?: string; long?: boolean; kind?: string; intent?: string; description?: string; today?: string; households?: string[]; known?: Record<string, unknown> };
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const { token, prompt, lang } = body;
  if (!token) return json({ error: "missing" }, 400);
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ error: "planner_off" }, 503);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: fam } = await sb.from("families").select("id,can_host,is_admin,household,name").eq("token", token).maybeSingle();
  if (!fam || !(fam.can_host || fam.is_admin)) return json({ error: "not_allowed" }, 403);

  // ---- studio mode: kind + intent + description → 1–3 complete, ready-to-post proposals ----
  if (body.mode === "studio") {
    const es = lang === "es"; const pitch = body.intent !== "plan";
    const KIND: Record<string, string> = { house: "house party at the host's home", dinner: "dinner at home", brunch: "brunch with a short Bible study / devotional", adults: "adults-only get-together (no kids)", guys: "guys' get-together (men only)", girls: "girls' get-together (women only)", kids: "kids' activity (parents drop in or stay)", birthday: "birthday celebration", game: "game day / watch party", outing: "outing at a venue (Topgolf, bowling, movies, mini golf, etc.)", pool: "pool or beach day", holiday: "holiday gathering", other: "gathering" };
    const sys = `You are the FRamily bench: a warm, practical planning team for one extended family's private hub in South Florida (Weston / Pembroke Pines / Davie area; mixed ages; faith-friendly; budget-aware; English and Spanish speakers). A host picked a kind of gathering and told you what they have in mind. ${pitch ? "They want ideas: propose 3 distinct options." : "They have a plan: return exactly 1 proposal that keeps every detail they stated and fills only the gaps."} Every proposal must be complete enough to post: name, one warm line, a concrete date+time (pick sensible ones from today's date — weekends or evenings, 1–4 weeks out unless they said otherwise; never a date in the past), place, co-hosts to ask (0–2 names chosen ONLY from the household list given, or empty), a food plan with a bring list with quantities, cost per person (0 for free; realistic for venues), a cap if a venue needs one, 3 activities, 1–2 host tips. Theme must be one of: moody, harvest, tartan, gameshow, neon, summer, brunch, confetti. Audience must be one of: all, adults, kids, women, men — consistent with the kind. Voice rules: say "gathering" or "get-together", never "night" as a noun for the event, no alcohol-centered ideas, dishes are welcome never required, short names, lead under 140 characters. Return ONLY JSON: {"reply":"one or two warm sentences to the host, under 200 characters","options":[{"name":"","lead":"","theme":"","dress":"","audience":"","date":"YYYY-MM-DD","time":"HH:MM","when_why":"","venue":"","address":"","cohosts":[""],"food":[""],"bring":[{"label":"","qty":1,"category":"mains|sides|desserts|drinks|supplies|other"}],"price":0,"cost_note":"","cap":null,"activities":[""],"tips":[""]}]}${es ? " Write every user-facing string in Caribbean/Dominican Spanish (tú/ustedes; celular, carro, parqueo, bizcocho)." : ""}`;
    const user = `Today: ${body.today || new Date().toISOString().slice(0, 10)}. Host household: ${fam.household || fam.name || "FRamily"}. Kind: ${KIND[body.kind || "other"] || KIND.other}. Intent: ${pitch ? "pitch me ideas" : "I have a plan"}.\nWhat they said: ${String(body.description || "").slice(0, 1200) || "(nothing yet)"}\nAlready decided (keep as-is if present): ${JSON.stringify(body.known || {})}\nHouseholds in FRamily (for co-host suggestions, names only): ${(body.households || []).slice(0, 40).join(", ") || "(none)"}`;
    const callS = (model: string) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" }, body: JSON.stringify({ model, max_tokens: 2200, system: sys, messages: [{ role: "user", content: user }] }) });
    let r = await callS("claude-haiku-5-5"); let j = await r.json();
    if (!r.ok && (r.status === 404 || r.status === 400)) { r = await callS("claude-sonnet-4-5"); j = await r.json(); }
    if (!r.ok) return json({ error: "ai", detail: j?.error?.message || r.status }, 502);
    const text = (j.content || []).map((c: { type: string; text?: string }) => c.text || "").join("");
    const mm = text.match(/\{[\s\S]*\}/);
    try { const out = JSON.parse(mm ? mm[0] : text); if (!Array.isArray(out.options)) throw new Error("shape"); return json({ ok: true, reply: typeof out.reply === "string" ? out.reply.slice(0, 300) : "", options: out.options.slice(0, 3) }); }
    catch { return json({ error: "parse", raw: text.slice(0, 500) }, 502); }
  }

  // ---- translate mode: fill in the Spanish name / line of a host's gathering (v9) ----
  if (body.mode === "translate") {
    const b = body as { event_id?: string; fields?: string[] };
    const id = String(b.event_id || "");
    const { data: ev } = await sb.from("events").select("id,name_en,lead_en").eq("id", id).maybeSingle();
    if (!ev) return json({ error: "not_found" }, 404);
    const { data: okh } = await sb.rpc("is_host", { p_token: token, p_event: id });
    if (!okh && !fam.is_admin) return json({ error: "not_allowed" }, 403);
    const want = Array.isArray(b.fields) ? b.fields : ["name", "lead"];
    const src: Record<string, string> = {};
    if (want.includes("name") && ev.name_en) src.name = String(ev.name_en).slice(0, 120);
    if (want.includes("lead") && ev.lead_en) src.lead = String(ev.lead_en).slice(0, 400);
    if (!Object.keys(src).length) return json({ ok: true, changed: [] });
    const sys = `You translate a family gathering's name and short line from English into warm Caribbean/Dominican Spanish (tú/ustedes; celular, carro, parqueo, bizcocho; never Spain or Mexico words). Keep names of people, places, brands and titles exactly as they are. In the name, capitalize only the first word and proper nouns. Keep the same warmth and length; do not add anything. Never write "noche" for the gathering, "evento", or "puertas". Output ONLY JSON with just the keys you were given, e.g. {"name":"","lead":""}.`;
    const call = (model: string, max: number) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" }, body: JSON.stringify({ model, max_tokens: max, system: sys, messages: [{ role: "user", content: JSON.stringify(src) }] }) });
    const pickT = (x: any) => ((x?.content || []) as { type: string; text?: string }[]).filter(c => c.type === "text").map(c => c.text || "").join("").trim();
    let r = await call("claude-haiku-5-5", 2500); let j = await r.json(); let t = r.ok ? pickT(j) : "";
    if (!t) { r = await call("claude-haiku-5-5", 5000); j = await r.json(); if (r.ok) t = pickT(j); }
    if (!t) { r = await call("claude-sonnet-4-5", 1000); j = await r.json(); if (r.ok) t = pickT(j); }
    const m = t.match(/\{[\s\S]*\}/); let out: Record<string, string> = {};
    try { out = m ? JSON.parse(m[0]) : {}; } catch { out = {}; }
    const upd: Record<string, string> = {};
    if (src.name && typeof out.name === "string" && out.name.trim()) upd.name_es = out.name.trim().slice(0, 120);
    if (src.lead && typeof out.lead === "string" && out.lead.trim()) upd.lead_es = out.lead.trim().slice(0, 400);
    if (!Object.keys(upd).length) return json({ error: "empty" }, 502);
    const { error: ue } = await sb.from("events").update(upd).eq("id", id);
    if (ue) return json({ error: "save", detail: ue.message }, 500);
    return json({ ok: true, changed: Object.keys(upd) });
  }

  // ---- draft mode: a short host text message in the FRamily voice ----
  if (body.mode === "draft") {
    const ev = body.event || {}; const es = lang === "es"; const long = body.long === true;
    const aud = { all: "everyone invited", in: "people who already said they're in", pending: "people who haven't answered or said maybe", unpaid: "people who are in but haven't paid yet" }[body.audience || "all"] || "everyone invited";
    const sys = `You write one short text message (SMS) from a host to guests of a family gathering, in the FRamily voice: warm, first-person-plural, like a host at the door. Under ${long ? 600 : 280} characters. No greeting name placeholders. No links (one is added automatically). No "night" as a noun for the event, no "event", no "doors". Dishes are welcome, never required. Gift of money is never pushed; if the audience is unpaid, a gentle Zelle reminder with "Jared Dunson · 954-376-0188" is fine when the message is about payment. Output ONLY the message text, no quotes, no preamble.${es ? " Write in Caribbean/Dominican Spanish (tú/ustedes; celular, carro, parqueo)." : ""}`;
    const user = `Gathering: ${ev.name || ""} · ${ev.when || ""} · ${ev.venue || ""}${ev.price ? ` · ${ev.price} per person` : ""}. Host household: ${fam.household || fam.name || "FRamily"}. Audience: ${aud}.
${body.draft ? `The host's rough draft or ask: ${String(body.draft).slice(0, long ? 1800 : 600)}` : "The host hasn't written anything — write a friendly check-in that fits this audience."}`;
    const callD = (model: string, max = 300) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" }, body: JSON.stringify({ model, max_tokens: max, system: sys, messages: [{ role: "user", content: user }] }) });
    const pick = (x: any) => ((x?.content || []) as { type: string; text?: string }[]).filter(c => c.type === "text").map(c => c.text || "").join("").trim().replace(/^["“]|["”]$/g, "");
    let r = await callD("claude-haiku-5-5", 2500); let j = await r.json();
    if (!r.ok && (r.status === 404 || r.status === 400)) { r = await callD("claude-sonnet-4-5", 800); j = await r.json(); }
    if (!r.ok) return json({ error: "ai", detail: j?.error?.message || r.status }, 502);
    let text = pick(j); const first = { stop: j?.stop_reason, types: (j?.content || []).map((c: { type: string }) => c.type), out: j?.usage?.output_tokens };
    // an empty answer (e.g. the token budget went to reasoning before any text) → give it room, then fall back
    if (!text) { r = await callD("claude-haiku-5-5", 5000); j = await r.json(); if (r.ok) text = pick(j); }
    if (!text) { r = await callD("claude-sonnet-4-5", 800); j = await r.json(); if (r.ok) text = pick(j); }
    if (!text) return json({ error: "empty", first, last: { stop: j?.stop_reason, types: (j?.content || []).map((c: { type: string }) => c.type), detail: j?.error?.message } }, 502);
    return json({ ok: true, text: text.slice(0, long ? 700 : 400), dbg: first.stop === "end_turn" ? undefined : first });
  }

  // Build the thread. Accept either legacy {prompt} or {messages}. Cap length to keep cost bounded.
  let msgs: Msg[] = Array.isArray(body.messages) ? body.messages.filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string").slice(-12) : [];
  if (!msgs.length) {
    if (!prompt) return json({ error: "missing" }, 400);
    msgs = [{ role: "user", content: prompt }];
  }
  for (const m of msgs) if (m.content.length > 1500) m.content = m.content.slice(0, 1500);
  if (msgs[0].role !== "user") msgs.unshift({ role: "user", content: "(start)" });
  // Fold the current concepts into the last assistant turn so the model refines rather than restarts.
  if (body.concepts && msgs.length >= 2) {
    const lastA = [...msgs].reverse().find(m => m.role === "assistant");
    if (lastA) lastA.content = JSON.stringify({ reply: lastA.content, concepts: body.concepts }).slice(0, 6000);
  }
  msgs[0].content = `Host: ${fam.household || fam.name || "a FRamily household"}.\n${msgs[0].content}`;
  // Anthropic requires strict alternation; merge any adjacent same-role turns.
  const merged: Msg[] = [];
  for (const m of msgs) { const p = merged[merged.length - 1]; if (p && p.role === m.role) p.content += "\n" + m.content; else merged.push({ ...m }); }
  if (merged[merged.length - 1].role !== "user") merged.push({ role: "user", content: "Continue." });

  // Fast model first (Haiku), Sonnet as fallback if the key can't reach it.
  const call = (model: string) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
    body: JSON.stringify({
      model, max_tokens: 1400,
      system: SYSTEM + (lang === "es" ? "\nWrite all user-facing text (reply and every concept field) in Spanish." : ""),
      messages: merged,
    }),
  });
  let r = await call("claude-haiku-5-5");
  let j = await r.json();
  if (!r.ok && (r.status === 404 || r.status === 400)) { r = await call("claude-sonnet-4-5"); j = await r.json(); }
  if (!r.ok) return json({ error: "ai", detail: j?.error?.message || r.status }, 502);
  const text = (j.content || []).map((c: { type: string; text?: string }) => c.text || "").join("");
  const m = text.match(/\{[\s\S]*\}/);
  try {
    const out = JSON.parse(m ? m[0] : text);
    if (!Array.isArray(out.concepts)) throw new Error("shape");
    return json({ ok: true, reply: typeof out.reply === "string" ? out.reply.slice(0, 300) : "", concepts: out.concepts.slice(0, 3) });
  } catch {
    return json({ error: "parse", raw: text.slice(0, 500) }, 502);
  }
});
