// BACKGROUND function: builds the report (with the AI analysis), then emails it or makes the PDF. It can run up to
// 15 minutes, so a slow AI model never hits Netlify's 10-second limit.
//   POST /api/report-run {id, mode}   mode = "email" (Send report button) | "pdf" (Download PDF button) | "daily" (the scheduled job; optional label Daily | Weekly | Monthly)
// Netlify answers the browser with an empty 202 at once; the result is saved under `id` and fetched through
//   GET /api/report?id=...  (email / daily status)   and   GET /api/report-pdf?id=...  (the finished PDF).
import { authed, env } from "../lib/auth.mjs";
import { validId } from "../lib/aiCore.mjs";
import { aiFor } from "../lib/aiReport.mjs";
import { getWeather } from "../lib/weather.mjs";
import { getIndoor } from "../lib/indoor.mjs";
import { savedRecipients } from "../lib/settings.mjs";
import { emailConfigured, makeReport, pdfFor, sendReport, store, tz, ymdIn } from "../lib/report.mjs";
import { pdfName } from "../lib/pdf.mjs";

export const jobKey = (id) => `report-jobs/${id}`;

export default async (req) => {
  if (req.method !== "POST" || !authed(req)) return;
  let id = "", mode = "", label = "";
  try { const b = JSON.parse(await req.text()); id = String(b.id || ""); mode = String(b.mode || ""); label = ["Daily", "Weekly", "Monthly"].includes(b.label) ? b.label : ""; } catch { return; }
  if (!validId(id) || !["email", "pdf", "daily"].includes(mode)) return;

  const s = store();
  const put = (o) => s.setJSON(jobKey(id), { ...o, t: Date.now() });
  await put({ status: "pending" });
  try {
    if (mode !== "pdf" && !emailConfigured(await savedRecipients(s)))
      return await put({ status: "error", error: "Email isn't set up yet: add the email settings in Netlify (Gmail: GMAIL_USER with GMAIL_APP_PASSWORD or the Gmail OAuth keys; or SMTP_HOST / SMTP_USER / SMTP_PASS / MAIL_FROM; see README)." });

    const st = (await s.get("report-state", { type: "json" })) ?? {};
    const today = ymdIn(tz());
    if (mode === "email") {
      if (Date.now() - (st.lastManual || 0) < 20000) return await put({ status: "error", error: "Please wait a few seconds before sending again." });
      await s.setJSON("report-state", { ...st, lastManual: Date.now() });
    }
    if (mode === "daily") {
      if (env("DAILY_REPORT").toLowerCase() === "off" || st.lastDaily === today) return await put({ status: "done", skipped: true });
    }

    const r = await makeReport(s);
    [r.weather, r.indoor] = await Promise.all([getWeather(), getIndoor()]);
    const ai = await aiFor(r, r._src);

    if (mode === "pdf") {
      const bytes = await pdfFor(r, ai);
      await s.set(jobKey(id) + "-pdf", Buffer.from(bytes).toString("base64"));
      return await put({ status: "done", name: pdfName(r), ai: !!ai.text, aiNote: ai.text ? "" : ai.note || "" });
    }

    const sent = await sendReport(r, ai, mode === "daily" ? label : "");
    if (mode === "daily") await s.setJSON("report-state", { ...((await s.get("report-state", { type: "json" })) ?? {}), lastDaily: today });
    await put({ status: "done", ...sent });
  } catch (e) {
    console.error("report-run failed:", e?.message);
    const bad = /auth|credential|535|invalid login|invalid_grant|unauthorized_client|invalid_client/i.test(String(e?.message));
    await put({ status: "error", error: bad ? "The mail service rejected the login — check the email settings in Netlify (user, password or key, and the sender address)." : "Couldn't send the report. Check the function log in Netlify." });
  }
};

export const config = { path: "/api/report-run", background: true };
