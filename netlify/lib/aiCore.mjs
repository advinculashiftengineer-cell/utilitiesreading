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
      // Keep a short reason from the provider (never the key) so the Netlify log says what went wrong.
      const why = String(data?.error?.status || data?.error?.code || "") + (data?.error?.message ? ": " + String(data.error.message).replace(/\s+/g, " ").slice(0, 160) : "");
      const e = new Error(`HTTP ${r.status}` + (why.trim() ? ` (${why.trim()})` : ""));
      e.status = r.status;
      throw e;
    }
    return data;
  } finally {
    clearTimeout(t);
  }
}

export async function gemini(prompt, ms) {
  // Free-tier quota is counted per model, so if one is out of quota or unavailable, try the lighter one.
  const models = env("GEMINI_MODEL") ? [env("GEMINI_MODEL")] : ["gemini-flash-latest", "gemini-flash-lite-latest"];
  let last;
  for (const model of models) {
    try {
      const d = await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": env("GEMINI_API_KEY") },
        { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 16384 } },
        ms,
      );
      const text = (d?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      if (!text) throw new Error("empty answer" + (d?.promptFeedback?.blockReason ? ` (blocked: ${d.promptFeedback.blockReason})` : ""));
      return { text, provider: "Gemini" };
    } catch (err) {
      last = err;
      if (!/HTTP (429|404|503)/.test(String(err?.message))) throw err;
    }
  }
  throw last;
}

export async function groq(prompt, ms) {
  // If a model isn't available to this Groq account (404 model_not_found), try the next one.
  const models = env("GROQ_MODEL") ? [env("GROQ_MODEL")] : ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"];
  let last;
  for (const model of models) {
    try {
      const d = await post(
        "https://api.groq.com/openai/v1/chat/completions",
        { Authorization: "Bearer " + env("GROQ_API_KEY") },
        { model, messages: [{ role: "user", content: prompt }], temperature: 0.3, max_tokens: 4096 },
        ms,
      );
      const text = String(d?.choices?.[0]?.message?.content || "").trim();
      if (!text) throw new Error("empty answer");
      return { text, provider: "Groq" };
    } catch (err) {
      last = err;
      if (!/HTTP (404|400)/.test(String(err?.message))) throw err;
    }
  }
  throw last;
}

// Returns {text, provider}, or throws an Error whose .userMessage is safe to show on the page.
export async function runProviders(prompt, { geminiMs = 180_000, groqMs = 120_000 } = {}) {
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
    : failed.some((f) => /HTTP 40[0134]/.test(f))
      ? "The AI service refused the request. Check the API key and model name in Netlify, then try again."
      : failed.some((f) => /timed out/.test(f))
        ? "The AI service was too slow. Please try again."
        : "The AI service couldn't answer. Check the API key in Netlify, then try again.";
  throw e;
}
