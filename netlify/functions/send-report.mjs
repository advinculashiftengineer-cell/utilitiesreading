// GET /api/report?id=...  - the "Send report" button asks here whether the emailed report (started through
// /api/report-run) has gone out. Answers {status:"pending"} | {status:"done", to, subject, pdf, ai, aiNote} | {status:"error", error}.
import { authed } from "../lib/auth.mjs";
import { validId } from "../lib/aiCore.mjs";
import { store } from "../lib/report.mjs";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export default async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!validId(id)) return json({ error: "bad request" }, 400);

  const s = store(), key = `report-jobs/${id}`, job = await s.get(key, { type: "json" });
  if (!job) return json({ status: "pending" });
  if (job.status === "pending") {
    if (Date.now() - (job.t || 0) > 10 * 60_000) { await s.delete(key); return json({ status: "error", error: "The report didn't finish. Please try again." }); }
    return json({ status: "pending" });
  }
  await s.delete(key);
  const { t, ...out } = job;
  return json(out);
};

export const config = { path: "/api/report" };
