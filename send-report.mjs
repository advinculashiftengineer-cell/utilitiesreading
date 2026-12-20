// POST /api/report  — the dashboard's "Send report" button. Needs the normal sign-in token.
import { authed } from "../lib/auth.mjs";
import { emailConfigured, makeReport, sendReport, store } from "../lib/report.mjs";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  if (!emailConfigured())
    return json({ error: "Email isn't set up yet: add GMAIL_USER and GMAIL_APP_PASSWORD in Netlify (see README)." }, 500);

  const s = store();
  const st = (await s.get("report-state", { type: "json" })) ?? {};
  if (Date.now() - (st.lastManual || 0) < 20000) return json({ error: "Please wait a few seconds before sending again." }, 429);
  await s.setJSON("report-state", { ...st, lastManual: Date.now() });

  try {
    const sent = await sendReport(await makeReport(s));
    return json({ ok: true, ...sent });
  } catch (e) {
    console.error("send-report failed:", e?.message);
    const bad = /auth|credential|535|invalid login/i.test(String(e?.message));
    return json({ error: bad ? "Gmail rejected the login — check GMAIL_USER and the app password." : "Couldn't send the email. Check the function log in Netlify." }, 502);
  }
};

export const config = { path: "/api/report" };
