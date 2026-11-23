// FRamily Hub — the bench: conversational party-planning for a host. Needs ANTHROPIC_API_KEY secret.
// v5: adds mode:"draft" (host text message drafting). v2: accepts a message history ({role,content}[]) and returns {reply, concepts} so the host can refine.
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
  let body: { token?: string; prompt?: string; messages?: Msg[]; concepts?: unknown; lang?: string; mode?: string; event?: Record<string, unknown>; audience?: string; draft?: string };
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const { token, prompt, lang } = body;
  if (!token) return json({ error: "missing" }, 400);
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ error: "planner_off" }, 503);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: fam } = await sb.from("families").select("id,can_host,is_admin,household,name").eq("token", token).maybeSingle();
  if (!fam || !(fam.can_host || fam.is_admin)) return json({ error: "not_allowed" }, 403);

  // ---- draft mode: a short host text message in the FRamily voice ----
  if (body.mode === "draft") {
    const ev = body.event || {}; const es = lang === "es";
    const aud = { all: "everyone invited", in: "people who already said they're in", pending: "people who haven't answered or said maybe", unpaid: "people who are in but haven't paid yet" }[body.audience || "all"] || "everyone invited";
    const sys = `You write one short text message (SMS) from a host to guests of a family gathering, in the FRamily voice: warm, first-person-plural, like a host at the door. Under 280 characters. No greeting name placeholders. No links (one is added automatically). No "night" as a noun for the event, no "event", no "doors". Dishes are welcome, never required. Gift of money is never pushed; if the audience is unpaid, a gentle Zelle reminder with "Jared Dunson · 954-376-0188" is fine when the message is about payment. Output ONLY the message text, no quotes, no preamble.${es ? " Write in Caribbean/Dominican Spanish (tú/ustedes; celular, carro, parqueo)." : ""}`;
    const user = `Gathering: ${ev.name || ""} · ${ev.when || ""} · ${ev.venue || ""}${ev.price ? ` · ${ev.price} per person` : ""}. Host household: ${fam.household || fam.name || "FRamily"}. Audience: ${aud}.
${body.draft ? `The host's rough draft or ask: ${String(body.draft).slice(0, 600)}` : "The host hasn't written anything — write a friendly check-in that fits this audience."}`;
    const callD = (model: string) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" }, body: JSON.stringify({ model, max_tokens: 300, system: sys, messages: [{ role: "user", content: user }] }) });
    let r = await callD("claude-haiku-5-5"); let j = await r.json();
    if (!r.ok && (r.status === 404 || r.status === 400)) { r = await callD("claude-sonnet-4-5"); j = await r.json(); }
    if (!r.ok) return json({ error: "ai", detail: j?.error?.message || r.status }, 502);
    const text = (j.content || []).map((c: { type: string; text?: string }) => c.text || "").join("").trim().replace(/^["“]|["”]$/g, "");
    return json({ ok: true, text: text.slice(0, 400) });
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
