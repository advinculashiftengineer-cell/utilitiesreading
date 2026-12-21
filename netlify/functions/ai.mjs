// GET /api/ai?id=...  - the dashboard asks here whether its AI analysis (started through /api/ai-run) is ready.
// Answers {status:"pending"} or {status:"done", text, provider} or {status:"error", error}. Needs the sign-in token.
import { authed } from "../lib/auth.mjs";
import { jobKey, jobs, validId } from "../lib/aiCore.mjs";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export default async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!validId(id)) return json({ error: "bad request" }, 400);

  const s = jobs(), job = await s.get(jobKey(id), { type: "json" });
  if (!job) return json({ status: "pending" });
  if (job.status === "pending") {
    if (Date.now() - (job.t || 0) > 10 * 60_000) { await s.delete(jobKey(id)); return json({ status: "error", error: "The AI request didn't finish. Please try again." }); }
    return json({ status: "pending" });
  }
  await s.delete(jobKey(id)); // each answer is handed over once, then removed
  return job.status === "done" ? json({ status: "done", text: job.text, provider: job.provider }) : json({ status: "error", error: job.error || "The AI service couldn't answer." });
};

export const config = { path: "/api/ai" };
