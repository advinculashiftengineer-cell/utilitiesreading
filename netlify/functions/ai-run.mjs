// POST /api/ai-run {id, prompt}  - BACKGROUND function: starts an AI analysis and saves the answer under `id`.
// Netlify answers the browser with an empty 202 at once; the work continues for up to 15 minutes.
// The dashboard then asks /api/ai?id=... for the result. Needs the normal sign-in token.
import { authed } from "../lib/auth.mjs";
import { MAX_PROMPT, jobKey, jobs, runProviders, validId } from "../lib/aiCore.mjs";
import { extraContext } from "../lib/aiReport.mjs";
import { getIndoor } from "../lib/indoor.mjs";
import { getWeather } from "../lib/weather.mjs";

export default async (req) => {
  if (req.method !== "POST" || !authed(req)) return;
  let id = "", prompt = "", enrich = false;
  try {
    const b = JSON.parse(await req.text());
    id = String(b.id || "");
    prompt = String(b.prompt || "");
    enrich = b.enrich === true;
  } catch { return; }
  if (!validId(id) || prompt.length < 20 || prompt.length > MAX_PROMPT) return;

  const s = jobs();
  await s.setJSON(jobKey(id), { status: "pending", t: Date.now() });
  try {
    if (enrich) {
      try {
        const [indoor, weather] = await Promise.all([getIndoor(), getWeather()]);
        const add = extraContext(indoor, weather);
        if (add && prompt.length + add.length <= MAX_PROMPT) prompt += add;
      } catch (e) { console.error("extra context skipped:", e?.message); }
    }
    const r = await runProviders(prompt);
    await s.setJSON(jobKey(id), { status: "done", text: r.text, provider: r.provider, t: Date.now() });
  } catch (e) {
    await s.setJSON(jobKey(id), { status: "error", error: e?.userMessage || "The AI service couldn't answer. Try again.", t: Date.now() });
  }
};

export const config = { path: "/api/ai-run", background: true };
