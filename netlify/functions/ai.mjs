// POST /api/ai {prompt}  - the dashboard's "AI analysis" tab on Netlify.
// Tries Google Gemini first, then Groq (both have free tiers). The API keys live only in Netlify's environment variables.
//   GEMINI_API_KEY  (free key: https://aistudio.google.com/apikey)     optional GEMINI_MODEL, default gemini-flash-latest
//   GROQ_API_KEY    (free key: https://console.groq.com/keys)          optional GROQ_MODEL,   default llama-3.3-70b-versatile
// Needs the normal sign-in token. Only the figures summary written by the dashboard is sent; nothing is logged.
import { authed, env } from "../lib/auth.mjs";

const MAX_PROMPT = 60_000;
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function post(url, headers, body, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return data;
  } finally {
    clearTimeout(t);
  }
}

async function gemini(prompt, ms) {
  const model = env("GEMINI_MODEL") || "gemini-flash-latest";
  const d = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { "x-goog-api-key": env("GEMINI_API_KEY") },
    { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 2048 } },
    ms,
  );
  const text = (d?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("empty answer" + (d?.promptFeedback?.blockReason ? ` (blocked: ${d.promptFeedback.blockReason})` : ""));
  return { text, provider: "Gemini" };
}

async function groq(prompt, ms) {
  const model = env("GROQ_MODEL") || "llama-3.3-70b-versatile";
  const d = await post(
    "https://api.groq.com/openai/v1/chat/completions",
    { Authorization: "Bearer " + env("GROQ_API_KEY") },
    { model, messages: [{ role: "user", content: prompt }], temperature: 0.3, max_tokens: 1400 },
    ms,
  );
  const text = String(d?.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new Error("empty answer");
  return { text, provider: "Groq" };
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!authed(req)) return json({ error: "unauthorized" }, 401);

  const raw = await req.text();
  if (raw.length > MAX_PROMPT + 1000) return json({ error: "There is too much data to send. Filter to one utility and try again." }, 413);
  let prompt = "";
  try { prompt = String(JSON.parse(raw).prompt || ""); } catch { /* handled below */ }
  if (prompt.length < 20 || prompt.length > MAX_PROMPT) return json({ error: "Nothing to analyse." }, 400);

  const tries = [];
  if (env("GEMINI_API_KEY")) tries.push(gemini);
  if (env("GROQ_API_KEY")) tries.push(groq);
  if (!tries.length)
    return json({ error: "AI isn't set up yet: add GEMINI_API_KEY (free from Google AI Studio) or GROQ_API_KEY (free from Groq) in Netlify and redeploy (see README)." }, 500);

  // Netlify stops a function after about 10 seconds by default, so the time is shared between providers.
  const started = Date.now(), budget = 9000;
  const failed = [];
  for (let i = 0; i < tries.length; i++) {
    const left = budget - (Date.now() - started);
    if (left < 1500) break;
    const ms = tries.length - i > 1 ? Math.min(left - 2500, 6500) : left - 300;
    try {
      return json(await tries[i](prompt, Math.max(ms, 1200)));
    } catch (e) {
      failed.push(`${tries[i].name}: ${e?.name === "AbortError" ? "timed out" : e?.message}`);
    }
  }
  console.error("ai failed:", failed.join(" | "));
  const limited = failed.some((f) => /HTTP 429/.test(f)), slow = failed.some((f) => /timed out/.test(f));
  return json(
    { error: limited ? "The free AI limit was reached for now. Please try again in a minute." : slow ? "The AI service was too slow. Try again, or raise the function timeout in Netlify (see README)." : "The AI service couldn't answer. Check the API key in Netlify, then try again." },
    502,
  );
};

export const config = { path: "/api/ai" };
