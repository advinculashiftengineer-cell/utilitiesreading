// Shared by the AI functions: provider calls (Gemini first, then Groq) and the small job store.
// The AI is run by a *background* function (up to 15 minutes), so a slow model can't hit Netlify's 10-second limit.
import { getStore } from "@netlify/blobs";
import { env } from "./auth.mjs";

export const MAX_PROMPT = 60_000;
export const jobs = () => getStore({ name: "aurelia", consistency: "strong" });
export const jobKey = (id) => `ai-jobs/${id}`;
export const validId = (id) => /^[A-Za-z0-9]{12,40}$/.test(String(id));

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

export async function gemini(prompt, ms) {
  const model = env("GEMINI_MODEL") || "gemini-flash-latest";
  const d = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { "x-goog-api-key": env("GEMINI_API_KEY") },
    { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 4096 } },
    ms,
  );
  const text = (d?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("empty answer" + (d?.promptFeedback?.blockReason ? ` (blocked: ${d.promptFeedback.blockReason})` : ""));
  return { text, provider: "Gemini" };
}

export async function groq(prompt, ms) {
  const model = env("GROQ_MODEL") || "llama-3.3-70b-versatile";
  const d = await post(
    "https://api.groq.com/openai/v1/chat/completions",
    { Authorization: "Bearer " + env("GROQ_API_KEY") },
    { model, messages: [{ role: "user", content: prompt }], temperature: 0.3, max_tokens: 1600 },
    ms,
  );
  const text = String(d?.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new Error("empty answer");
  return { text, provider: "Groq" };
}

// Returns {text, provider}, or throws an Error whose .userMessage is safe to show on the page.
export async function runProviders(prompt, { geminiMs = 50_000, groqMs = 40_000 } = {}) {
  const tries = [];
  if (env("GEMINI_API_KEY")) tries.push([gemini, geminiMs]);
  if (env("GROQ_API_KEY")) tries.push([groq, groqMs]);
  if (!tries.length) {
    const e = new Error("no keys");
    e.userMessage = "AI isn't set up yet: add GEMINI_API_KEY (free from Google AI Studio) or GROQ_API_KEY (free from Groq) in Netlify and redeploy (see README).";
    throw e;
  }
  const failed = [];
  for (const [fn, ms] of tries) {
    try {
      return await fn(prompt, ms);
    } catch (err) {
      failed.push(`${fn.name}: ${err?.name === "AbortError" ? "timed out" : err?.message}`);
    }
  }
  console.error("ai failed:", failed.join(" | "));
  const e = new Error(failed.join(" | "));
  e.userMessage = failed.some((f) => /HTTP 429/.test(f))
    ? "The free AI limit was reached for now. Please try again in a minute."
    : failed.some((f) => /HTTP 40[13]|HTTP 400/.test(f))
      ? "The AI service refused the request. Check the API key and model name in Netlify, then try again."
      : failed.some((f) => /timed out/.test(f))
        ? "The AI service was too slow. Please try again."
        : "The AI service couldn't answer. Check the API key in Netlify, then try again.";
  throw e;
}
