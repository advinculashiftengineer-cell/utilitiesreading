// Scheduled function: starts the daily report. Netlify cron runs in UTC.
//   "0 10 * * *"  = 6:00 PM Philippine time (UTC+8, no daylight saving)
// Change the time by editing the line at the bottom and redeploying. Set DAILY_REPORT=off in Netlify to pause it.
// A scheduled function may only run for 30 seconds, and the AI analysis can take longer, so this just hands the work to the
// background function /api/report-run (which has up to 15 minutes) and returns.
import { env, makeToken } from "../lib/auth.mjs";
import { getWeather } from "../lib/weather.mjs";
import { savedRecipients } from "../lib/settings.mjs";
import { emailConfigured, makeReport, sendReport, store, tz, ymdIn } from "../lib/report.mjs";

export default async () => {
  if (env("DAILY_REPORT").toLowerCase() === "off") return console.log("Daily report is switched off (DAILY_REPORT=off).");
  const s = store();
  if (!emailConfigured(await savedRecipients(s))) return console.log("Daily report skipped: the email settings are not set.");

  const st = (await s.get("report-state", { type: "json" })) ?? {};
  const today = ymdIn(tz());
  if (st.lastDaily === today) return console.log("Daily report already sent for", today);

  const base = (env("URL") || env("SITE_URL")).replace(/\/+$/, "");
  if (base) {
    try {
      const id = Array.from({ length: 24 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
      const r = await fetch(base + "/api/report-run", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + makeToken(1) },
        body: JSON.stringify({ id, mode: "daily" }),
      });
      if (r.status === 202 || r.ok) return console.log("Daily report started in the background for", today);
      console.error("Background start failed with HTTP", r.status, "- sending without the AI analysis instead.");
    } catch (e) {
      console.error("Background start failed:", e?.message, "- sending without the AI analysis instead.");
    }
  }
  // Fallback (no site address known, or the background function isn't reachable): send now, without the AI page.
  const rep = await makeReport(s);
  rep.weather = await getWeather();
  const sent = await sendReport(rep, { note: "The background report service wasn't reachable, so the AI analysis was skipped." });
  await s.setJSON("report-state", { ...((await s.get("report-state", { type: "json" })) ?? {}), lastDaily: today });
  console.log("Daily report sent to", sent.to.join(", "));
};

export const config = { schedule: "0 10 * * *" };
