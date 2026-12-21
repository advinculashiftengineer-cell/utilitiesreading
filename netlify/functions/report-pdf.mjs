// GET /api/report-pdf?id=...  - the "Download PDF" button. The PDF (with the AI analysis) is built by /api/report-run;
// this returns it once it is ready: 202 {status:"pending"} while the AI is still writing, then the PDF itself.
// Without ?id it returns a quick PDF with no AI page. Needs the normal sign-in token.
import { authed } from "../lib/auth.mjs";
import { validId } from "../lib/aiCore.mjs";
import { makeReport, pdfFor, store } from "../lib/report.mjs";
import { getWeather } from "../lib/weather.mjs";
import { getIndoor } from "../lib/indoor.mjs";
import { pdfName } from "../lib/pdf.mjs";

const json = (obj, status) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const pdf = (bytes, name, extra = {}) =>
  new Response(bytes, { status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store", ...extra } });

export default async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  const id = new URL(req.url).searchParams.get("id");
  try {
    const s = store();
    if (!id) { const r = await makeReport(s); [r.weather, r.indoor] = await Promise.all([getWeather(), getIndoor()]); return pdf(await pdfFor(r), pdfName(r)); }
    if (!validId(id)) return json({ error: "bad request" }, 400);

    const key = `report-jobs/${id}`, job = await s.get(key, { type: "json" });
    if (!job || job.status === "pending") {
      if (job && Date.now() - (job.t || 0) > 10 * 60_000) { await s.delete(key); return json({ error: "The PDF didn't finish. Please try again." }, 500); }
      return json({ status: "pending" }, 202);
    }
    await s.delete(key);
    if (job.status !== "done") return json({ error: job.error || "Couldn't build the PDF." }, 500);
    const b64 = await s.get(key + "-pdf");
    await s.delete(key + "-pdf");
    if (!b64) return json({ error: "The PDF is no longer available. Please try again." }, 410);
    return pdf(Buffer.from(b64, "base64"), job.name || "Aurelia-Utility-Report.pdf", { "X-AI": job.ai ? "1" : "0", "X-AI-Note": encodeURIComponent(job.aiNote || "") });
  } catch (e) {
    console.error("report-pdf failed:", e?.message);
    return json({ error: "Couldn't build the PDF. Check the function log in Netlify." }, 500);
  }
};

export const config = { path: "/api/report-pdf" };
