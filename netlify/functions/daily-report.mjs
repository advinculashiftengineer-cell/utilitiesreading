// Scheduled function: emails the daily report. Netlify cron runs in UTC.
//   "0 10 * * *"  = 6:00 PM Philippine time (UTC+8, no daylight saving)
// Change the time by editing the line below and redeploying. Set DAILY_REPORT=off in Netlify to pause it.
import { env } from "../lib/auth.mjs";
import { emailConfigured, makeReport, sendReport, store, tz, ymdIn } from "../lib/report.mjs";

export default async () => {
  if (env("DAILY_REPORT").toLowerCase() === "off") return console.log("Daily report is switched off (DAILY_REPORT=off).");
  if (!emailConfigured()) return console.log("Daily report skipped: GMAIL_USER / GMAIL_APP_PASSWORD are not set.");

  const s = store();
  const st = (await s.get("report-state", { type: "json" })) ?? {};
  const today = ymdIn(tz());
  if (st.lastDaily === today) return console.log("Daily report already sent for", today);

  const sent = await sendReport(await makeReport(s));
  await s.setJSON("report-state", { ...((await s.get("report-state", { type: "json" })) ?? {}), lastDaily: today });
  console.log("Daily report sent to", sent.to.join(", "));
};

export const config = { schedule: "0 10 * * *" };
