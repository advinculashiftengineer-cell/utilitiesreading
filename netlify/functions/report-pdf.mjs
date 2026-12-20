// GET /api/report-pdf  - the dashboard's "Download PDF" button. Needs the normal sign-in token.
import { authed } from "../lib/auth.mjs";
import { makeReport, pdfFor } from "../lib/report.mjs";
import { pdfName } from "../lib/pdf.mjs";

const json = (obj, status) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export default async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  try {
    const r = await makeReport();
    const bytes = await pdfFor(r);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${pdfName(r)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("report-pdf failed:", e?.message);
    return json({ error: "Couldn't build the PDF. Check the function log in Netlify." }, 500);
  }
};

export const config = { path: "/api/report-pdf" };
