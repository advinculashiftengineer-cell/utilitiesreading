// Scheduled function: checks every hour whether the automatic report is due, using the schedule chosen on the dashboard
// (✉ Report emails: Daily, Weekly or Monthly, and the time). It runs at the top of each hour (Netlify cron is UTC) and only
// acts when the chosen day and hour (Philippine time) match; otherwise it returns straight away.
// A scheduled function may only run for 30 seconds, and the AI analysis can take longer, so it hands the work to the
// background function /api/report-run (up to 15 minutes) and returns. Set DAILY_REPORT=off in Netlify to pause it completely.
import { env, makeToken } from "../lib/auth.mjs";
import { getWeather } from "../lib/weather.mjs";
import { getIndoor } from "../lib/indoor.mjs";
import { dueNow, freqLabel, freqText, getSchedule, nowIn, savedRecipients } from "../lib/settings.mjs";
import { emailConfigured, makeReport, sendReport, store, tz, ymdIn } from "../lib/report.mjs";

export async function run(now = nowIn(tz())) {
  if (env("DAILY_REPORT").toLowerCase() === "off") return console.log("Automatic reports are switched off (DAILY_REPORT=off).");
  const s = store();
  const freq = await getSchedule(s);
  if (!dueNow(freq, now)) return; // not the chosen day/hour: nothing to do
  if (!emailConfigured(await savedRecipients(s))) return console.log("Scheduled report skipped: the email settings are not set.");

  const st = (await s.get("report-state", { type: "json" })) ?? {};
  const today = ymdIn(tz());
  if (st.lastDaily === today) return console.log("A scheduled report was already sent for", today);
  const label = freqLabel(freq);
  console.log(`Sending the ${label.toLowerCase()} report (${freqText(freq)}).`);

  const base = (env("URL") || env("SITE_URL")).replace(/\/+$/, "");
  if (base) {
    try {
      const id = Array.from({ length: 24 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
      const r = await fetch(base + "/api/report-run", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + makeToken(1) },
        body: JSON.stringify({ id, mode: "daily", label }),
      });
      if (r.status === 202 || r.ok) return console.log("The report was started in the background for", today);
      console.error("Background start failed with HTTP", r.status, "- sending without the AI analysis instead.");
    } catch (e) {
      console.error("Background start failed:", e?.message, "- sending without the AI analysis instead.");
    }
  }
  // Fallback (no site address known, or the background function isn't reachable): send now, without the AI page.
  const rep = await makeReport(s);
  [rep.weather, rep.indoor] = await Promise.all([getWeather(), getIndoor()]);
  const sent = await sendReport(rep, { note: "The background report service wasn't reachable, so the AI analysis was skipped." }, label);
  await s.setJSON("report-state", { ...((await s.get("report-state", { type: "json" })) ?? {}), lastDaily: today });
  console.log("Report sent to", sent.to.join(", "));
}

export default async () => run();

// Every hour, on the hour (UTC). The dashboard setting decides which hour actually sends.
export const config = { schedule: "0 * * * *" };
