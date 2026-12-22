// Builds the utility report from the stored readings and emails it through a Gmail account.
import { getStore } from "@netlify/blobs";
import nodemailer from "nodemailer";
import { env } from "./auth.mjs";
import { savedRecipients } from "./settings.mjs";
import { weatherFacts } from "./weatherCore.mjs";
import { indoorFacts } from "./indoorCore.mjs";
import { BASIS_PREFIX, waterBasis } from "./netWater.mjs";
import { cleanOccMap, occAdjust, occHistory, occupancyFacts } from "./occupancyCore.mjs";
import { buildPdf, pdfName } from "./pdf.mjs";

const UTILS = [
  { u: "elec", name: "Electricity", unit: "kWh", icon: "⚡", color: "#e3b04b" },
  { u: "water", name: "Water", unit: "m³", icon: "💧", color: "#5aa6dc" },
  { u: "lpg", name: "LPG", unit: "m³", icon: "🔥", color: "#a98bd8" },
];
const RES_PREFIX = "res-water-"; // residential water marker (see the dashboard)

export const store = () => getStore({ name: "aurelia", consistency: "strong" });
export const tz = () => env("REPORT_TZ") || "Asia/Manila";

// ---------- small helpers ----------
const pad = (n) => String(n).padStart(2, "0");
export const ymdIn = (zone, d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const dim = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
const prevM = (m) => (m.slice(5) === "01" ? `${+m.slice(0, 4) - 1}-12` : `${m.slice(0, 4)}-${pad(+m.slice(5) - 1)}`);
const num = (n, d = 2) => Number(n).toLocaleString("en-US", { maximumFractionDigits: d });
const php = (n) => "₱" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const prettyDate = (ymd) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(ymd + "T12:00:00Z"),
  );
const monthName = (m) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(m + "-15T12:00:00Z"));

// ---------- data ----------
export async function readAll(s) {
  const { blobs } = await s.list({ prefix: "readings/" });
  const parts = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })));
  return {
    readings: parts.flat().filter(Boolean),
    budgets: (await s.get("budgets", { type: "json" })) ?? {},
    occupancy: cleanOccMap(await s.get("occupancy", { type: "json" })),
  };
}

export function buildReport({ readings, budgets, occupancy, today, zone }) {
  const m = today.slice(0, 7), day = +today.slice(8), D = dim(m), p = prevM(m);
  const occMap = cleanOccMap(occupancy), oc = occMap[m] ?? null, op = occMap[p] ?? null;
  const res = {}, basis = {}, rows = [];
  for (const x of readings) {
    if (x.u === "water" && typeof x.id === "string" && x.id.startsWith(RES_PREFIX)) {
      const mm = x.id.slice(RES_PREFIX.length);
      if (/^\d{4}-\d{2}$/.test(mm) && x.r >= 0) res[mm] = x.r;
    } else if (x.u === "water" && typeof x.id === "string" && x.id.startsWith(BASIS_PREFIX)) {
      const mm = x.id.slice(BASIS_PREFIX.length);
      if (/^\d{4}-\d{2}$/.test(mm) && x.r >= 0.5) basis[mm] = "sub";
    } else rows.push(x);
  }
  // water is common-area only: billed minus the residential entry, or minus the submeters (switch per month)
  const W = waterBasis(rows, res, basis);
  const fk = (x) => (x.u === "water" ? W.k(x) : 1);
  const sum = (u, mm, upto = 99) =>
    rows
      .filter((x) => x.u === u && x.d.slice(0, 7) === mm && +x.d.slice(8) <= upto)
      .reduce((a, x) => { const k = fk(x); return { c: a.c + x.c * k, cost: a.cost + x.c * x.r * k, n: a.n + 1 }; }, { c: 0, cost: 0, n: 0 });

  const utilities = UTILS.map((meta) => {
    const { u } = meta;
    const last = rows.filter((x) => x.u === u && x.d.slice(0, 7) === m).reduce((a, x) => Math.max(a, +x.d.slice(8)), 0);
    const elapsed = Math.min(D, Math.max(day, last)), partial = elapsed < D;
    const cur = sum(u, m), prv = sum(u, p, partial ? Math.min(elapsed, dim(p)) : 99), prvFull = sum(u, p);
    const budget = u !== "lpg" && budgets?.[m]?.[u] > 0 ? budgets[m][u] : null; // LPG is paid directly by the residents: no budget
    const proj = cur.n && partial ? (cur.cost / elapsed) * D : cur.cost;
    const resV = u === "water" ? res[m] || 0 : 0;
    const dedV = u === "water" ? W.ded[m] || 0 : 0, modeM = u === "water" ? W.mode[m] || "res" : "res"; // what is deducted this month
    const what = modeM === "sub" ? "submeter" : "residential";
    const occ = cur.n ? occAdjust(cur.c, prv.c, oc, op) : null; // use per occupancy point vs the same days last month
    const billedM = u === "water" ? W.billed[m] || 0 : 0;
    const today_ = rows.filter((x) => x.u === u && x.d === today).map((x) => { const k = fk(x); return { c: x.c * k, r: x.r, cost: x.c * x.r * k }; });
    const flags = [];
    if (budget && cur.cost > budget) flags.push({ lvl: "high", t: `${meta.name} is over budget by ${php(cur.cost - budget)} (${php(cur.cost)} of ${php(budget)}).` });
    else if (budget && partial && proj > budget) flags.push({ lvl: "med", t: `${meta.name} is on pace to finish near ${php(proj)}, about ${php(proj - budget)} over its ${php(budget)} budget.` });
    const dU = cur.n ? pct(cur.c, prv.c) : null; // no readings yet this month => "n/a", not "down 100%"
    if (dU !== null && dU >= 10) flags.push({ lvl: "med", t: `${meta.name} use is up ${num(dU, 0)}% on the same days last month.` });
    if (dU !== null && dU <= -10) flags.push({ lvl: "ok", t: `${meta.name} use is down ${num(Math.abs(dU), 0)}% on the same days last month.` });
    if (u === "water" && cur.n && prv.n && dedV > 0 !== (W.ded[p] || 0) > 0)
      flags.push({ lvl: "info", t: dedV > 0 ? `Water: ${monthName(p)} has no residential or submeter deduction, so it is compared as full billed water, not common area only.` : `Water: ${monthName(p)} had the units deducted but ${monthName(m)} has nothing deducted yet (no ${what} figure), so this month shows full billed water.` });
    if (dedV > 0 && dedV > billedM) flags.push({ lvl: "med", t: modeM === "sub" ? `Submeter water (${num(dedV)} m³) is more than the main-meter total (${num(billedM)} m³) — check the entries.` : `Residential water (${num(dedV)} m³) is more than the billed total (${num(billedM)} m³) — check the entries.` });
    if (occ && occ.dI !== null && (Math.abs(occ.dI) >= 10 || (dU !== null && Math.abs(dU) >= 10)))
      flags.push({
        occ: true,
        lvl: occ.dI >= 10 ? "med" : occ.dI <= -10 ? "ok" : "info",
        t: `${meta.name} use per occupancy point is ${occ.dI >= 0 ? "up" : "down"} ${num(Math.abs(occ.dI), 0)}% (occupancy ${oc}% vs ${op}% last month).`,
      });
    return {
      ...meta, occ, today: today_, mtd: cur, budget, proj, partial, elapsed, prv, prvFull,
      dU, dC: cur.n ? pct(cur.cost, prv.cost) : null, pctUsed: budget ? (cur.cost / budget) * 100 : null,
      res: resV, ded: dedV, basis: modeM, gross: u === "water" && dedV > 0 ? billedM : null, net: u === "water" && dedV > 0 ? cur.c : null, flags,
    };
  });

  const loggedToday = utilities.reduce((a, x) => a + x.today.length, 0);
  const alerts = utilities.flatMap((x) => x.flags);
  if (!loggedToday) alerts.unshift({ lvl: "info", t: "No readings were logged today." });
  if (oc === null && rows.length) alerts.push({ lvl: "info", t: `No occupancy % has been entered for ${monthName(m)} — add it so use can be compared per occupancy point.` });
  return {
    today, month: m, monthLabel: monthName(m), prevLabel: monthName(p), dateLabel: prettyDate(today), zone,
    day, daysInMonth: D, utilities, alerts, loggedToday, empty: !rows.length,
    occupancy: { cur: oc, prev: op, month: m, prevMonth: p, history: occHistory(occMap, m, 6) },
  };
}

// ---------- rendering ----------
const chg = (d) => (d === null ? "n/a" : (d >= 0 ? "▲ " : "▼ ") + num(Math.abs(d), 1) + "%");
const chgColor = (d) => (d === null || Math.abs(d) < 1 ? "#8d8073" : d > 0 ? "#c0452a" : "#2f8a58");

export function renderText(r) {
  const L = [`AURELIA UTILITY REPORT — ${r.dateLabel}`, `Month to date: ${r.monthLabel} (day ${r.day} of ${r.daysInMonth})`, ""];
  if (r.alerts.length) { L.push("ALERTS"); r.alerts.forEach((a) => L.push(" - " + a.t)); L.push(""); }
  for (const x of r.utilities) {
    L.push(`${x.icon} ${x.name.toUpperCase()}`);
    L.push(`  Logged today: ${x.today.length ? x.today.map((t) => `${num(t.c)} ${x.unit} @ ${num(t.r)} = ${php(t.cost)}`).join("; ") : "none"}`);
    L.push(`  Month to date: ${num(x.mtd.c)} ${x.unit}, ${php(x.mtd.cost)} (${x.mtd.n} reading${x.mtd.n === 1 ? "" : "s"})`);
    if (x.net !== null) L.push(`  Billed ${num(x.gross)} ${x.unit} - ${x.basis === "sub" ? "submeters" : "residential"} ${num(x.ded)} ${x.unit} = common area ${num(x.net)} ${x.unit}. Usage and cost above are common area only (the units are not charged to the administration).`);
    if (x.u !== "lpg") L.push(`  Budget: ${x.budget ? `${php(x.budget)} — ${num(x.pctUsed, 0)}% used` : "not set"}`);
    if (x.mtd.n && x.partial) L.push(`  Month-end projection: ${php(x.proj)}`);
    L.push(`  vs same days last month: usage ${chg(x.dU)}, cost ${chg(x.dC)}`);
    L.push("");
  }
  if (occupancyFacts(r).length) {
    L.push("OCCUPANCY");
    occupancyFacts(r).forEach((t) => L.push("  - " + t));
    L.push("");
  }
  if (r.weather?.days?.length) {
    L.push(`7-DAY WEATHER FORECAST — ${r.weather.place}`);
    r.weather.days.forEach((d, i) => L.push(`  ${i === 0 ? "Today" : d.date}: ${d.label}, high ${d.tmax}°C / low ${d.tmin}°C, humidity ${d.rhAvg}% (${d.rhMin}-${d.rhMax}%)${d.rain === null ? "" : `, rain chance ${d.rain}%`}`));
    weatherFacts(r.weather).forEach((t) => L.push("  - " + t));
    L.push("  Weather data by Open-Meteo.com", "");
  }
  if (r.indoor?.building_last_30_days) {
    L.push("INDOOR CONDITIONS — Condensation Monitor");
    indoorFacts(r.indoor).forEach((t) => L.push("  - " + t));
    r.indoor.highest_humidity_locations.slice(0, 5).forEach((x) => L.push(`  ${x.location}: avg ${x.avg_rh_pct}% RH, max ${x.max_rh_pct}%, tightest margin ${x.tightest_margin_c}°C`));
    L.push("");
  }
  if (r.ai?.text) { L.push(`AI ANALYSIS${r.ai.provider ? " (" + r.ai.provider + ")" : ""}`, r.ai.text.trim(), "", "AI-written from the figures above; check key numbers before acting.", ""); }
  else if (r.ai?.note) L.push("AI ANALYSIS", "  Not available: " + r.ai.note, "");
  L.push("Sent automatically by Aurelia Utility Tracker.");
  return L.join("\n");
}


// Very small markdown -> email-safe HTML for the AI text (headings, bullets, numbered items, **bold**). Everything is escaped first.
function aiHtml(text) {
  const inl = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const tagCol = { high: "#c0452a", medium: "#d89a2b", low: "#2f8a58" };
  let h = "", list = "";
  const close = () => { if (list) { h += `</${list}>`; list = ""; } };
  for (const raw of String(text).split("\n")) {
    const l = raw.trim(); let m;
    if (!l) { close(); continue; }
    if ((m = l.match(/^#{1,4}\s+(.*)/))) { close(); h += `<div style="margin:12px 0 4px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#9a7650;font-weight:700;">${inl(m[1])}</div>`; }
    else if ((m = l.match(/^(\d+)[.)]\s+(.*)/)) || (m = l.match(/^()[-*\u2022]\s+(.*)/))) {
      const kind = m[1] ? "ol" : "ul";
      if (list !== kind) { close(); h += `<${kind} style="margin:4px 0;padding-left:20px;font-size:13px;color:#3a2f26;">`; list = kind; }
      const tag = m[2].match(/^\[(High|Medium|Low)\]\s*/i);
      const body = tag ? m[2].slice(tag[0].length) : m[2];
      h += `<li style="margin:4px 0;">${tag ? `<span style="background:${tagCol[tag[1].toLowerCase()]};color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:3px;">${tag[1].toUpperCase()}</span> ` : ""}${inl(body)}</li>`;
    } else { close(); h += `<p style="margin:4px 0;font-size:13px;color:#3a2f26;">${inl(l)}</p>`; }
  }
  close();
  return h;
}

export function renderHtml(r) {
  const td = "padding:6px 0;border-top:1px solid #e6dccf;font-size:13px;color:#3a2f26;";
  const block = (x) => {
    const row = (k, v) => `<tr><td style="${td}color:#7a6c5e;">${k}</td><td style="${td}text-align:right;">${v}</td></tr>`;
    const todayTxt = x.today.length
      ? x.today.map((t) => `${num(t.c)} ${x.unit} &times; ${num(t.r)} = <b>${php(t.cost)}</b>`).join("<br>")
      : '<span style="color:#9b8d7e;">none</span>';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;border:1px solid #e6dccf;border-top:3px solid ${x.color};border-radius:10px;background:#fffdfa;">
<tr><td style="padding:12px 16px;">
<div style="font-size:15px;font-weight:700;color:#221b15;margin-bottom:6px;">${x.icon} ${esc(x.name)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row("Logged today", todayTxt)}
${row("Month to date", `<b>${num(x.mtd.c)} ${x.unit}</b> &middot; <b>${php(x.mtd.cost)}</b>`)}
${x.net !== null ? row("Units deducted", `billed ${num(x.gross)} &minus; ${x.basis === "sub" ? "submeters" : "residential"} ${num(x.ded)} ${x.unit} = common area <b>${num(x.net)} ${x.unit}</b> (usage and cost above are common area only)`) : ""}
${row("Budget", x.budget ? `${php(x.budget)} &middot; <b>${num(x.pctUsed, 0)}%</b> used` : '<span style="color:#9b8d7e;">not set</span>')}
${x.mtd.n && x.partial ? row("Month-end projection", `<b>${php(x.proj)}</b>`) : ""}
${row("vs same days last month", `usage <b style="color:${chgColor(x.dU)}">${chg(x.dU)}</b> &middot; cost <b style="color:${chgColor(x.dC)}">${chg(x.dC)}</b>`)}
</table></td></tr></table>`;
  };
  const dot = { high: "#c0452a", med: "#d89a2b", ok: "#2f8a58", info: "#8d8073" };
  const alerts = r.alerts.length
    ? `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #e6dccf;border-radius:10px;background:#fffdfa;">
<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#7a6c5e;margin-bottom:6px;">Alerts</div>
${r.alerts.map((a) => `<div style="font-size:13px;color:#3a2f26;padding:3px 0;"><span style="color:${dot[a.lvl]};">&#9679;</span> ${esc(a.t)}</div>`).join("")}</div>`
    : "";
  const aiBlock = r.ai?.text
    ? `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #e6dccf;border-top:3px solid #d7b491;border-radius:10px;background:#fffdfa;">
<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#7a6c5e;margin-bottom:2px;">AI analysis${r.ai.provider ? " &middot; " + esc(r.ai.provider) : ""}</div>${aiHtml(r.ai.text.slice(0, 6000))}
<div style="margin-top:8px;font-size:11px;color:#9b8d7e;">AI-written from the figures in this report. Check key numbers before acting.</div></div>`
    : r.ai?.note
      ? `<div style="margin:0 0 16px;padding:10px 16px;border:1px dashed #e6dccf;border-radius:10px;font-size:12px;color:#7a6c5e;">AI analysis wasn't available: ${esc(r.ai.note)}</div>`
      : "";
  const occB = occupancyFacts(r).length
    ? `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #e6dccf;border-top:3px solid #b8895a;border-radius:10px;background:#fffdfa;">
<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#7a6c5e;margin-bottom:6px;">Occupancy</div>
<div style="font-size:12.5px;color:#3a2f26;line-height:1.5;">${occupancyFacts(r).map(esc).join("<br>")}</div></div>`
    : "";
  const wx = r.weather?.days?.length
    ? `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #e6dccf;border-top:3px solid #d9803a;border-radius:10px;background:#fffdfa;">
<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#7a6c5e;margin-bottom:6px;">7-day weather &middot; ${esc(r.weather.place)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:12.5px;color:#3a2f26;">
<tr style="color:#7a6c5e;font-size:11px;"><td style="padding:3px 0;">Day</td><td>Conditions</td><td align="right">High / Low</td><td align="right">Humidity</td><td align="right">Rain</td></tr>
${r.weather.days.map((d, i) => `<tr><td style="padding:5px 0;border-top:1px solid #e6dccf;">${i === 0 ? "<b>Today</b>" : esc(d.date.slice(5))}</td><td style="border-top:1px solid #e6dccf;">${esc(d.label)}</td><td align="right" style="border-top:1px solid #e6dccf;">${d.tmax}&deg; / ${d.tmin}&deg;C</td><td align="right" style="border-top:1px solid #e6dccf;">${d.rhAvg}%</td><td align="right" style="border-top:1px solid #e6dccf;">${d.rain === null ? "&ndash;" : d.rain + "%"}</td></tr>`).join("")}
</table>
<div style="margin-top:6px;font-size:11px;color:#9b8d7e;">${weatherFacts(r.weather).map(esc).join(" ")} Weather data by Open-Meteo.com.</div></div>`
    : "";
  const ind = r.indoor?.building_last_30_days
    ? `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #e6dccf;border-top:3px solid #5aa6dc;border-radius:10px;background:#fffdfa;">
<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#7a6c5e;margin-bottom:6px;">Indoor conditions &middot; Condensation Monitor</div>
<div style="font-size:12.5px;color:#3a2f26;line-height:1.5;">${indoorFacts(r.indoor).map(esc).join("<br>")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:12px;color:#3a2f26;margin-top:8px;">
<tr style="color:#7a6c5e;font-size:11px;"><td style="padding:3px 0;">Humidest locations</td><td align="right">Avg RH</td><td align="right">Max RH</td><td align="right">Tightest margin</td></tr>
${r.indoor.highest_humidity_locations.slice(0, 5).map((x) => `<tr><td style="padding:4px 0;border-top:1px solid #e6dccf;">${esc(x.location)}</td><td align="right" style="border-top:1px solid #e6dccf;">${x.avg_rh_pct}%</td><td align="right" style="border-top:1px solid #e6dccf;">${x.max_rh_pct}%</td><td align="right" style="border-top:1px solid #e6dccf;">${x.tightest_margin_c}&deg;C</td></tr>`).join("")}
</table></div>`
    : "";
  const link = env("SITE_URL") || env("URL");
  return `<!doctype html><html><body style="margin:0;background:#f3ece3;font-family:'Segoe UI',Roboto,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3ece3;"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;">
<tr><td style="background:#221b15;border-radius:12px 12px 0 0;padding:20px 24px;">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:19px;letter-spacing:.14em;text-transform:uppercase;color:#efe6dc;">Aurelia Utility Report</div>
<div style="font-size:13px;color:#cabeb1;margin-top:6px;">${esc(r.dateLabel)} &middot; ${esc(r.monthLabel)}, day ${r.day} of ${r.daysInMonth}</div></td></tr>
<tr><td style="background:#faf6f1;padding:20px 24px;border-radius:0 0 12px 12px;">
${r.empty ? '<p style="font-size:14px;color:#3a2f26;">No readings have been entered yet.</p>' : alerts + aiBlock + r.utilities.map(block).join("") + occB + ind + wx}
${link ? `<p style="margin:14px 0 0;font-size:13px;"><a href="${esc(link)}" style="color:#8a5a2b;">Open the dashboard</a></p>` : ""}
<p style="margin:14px 0 0;font-size:11px;color:#9b8d7e;">Sent automatically by Aurelia Utility Tracker. Figures come from the readings entered in the dashboard.</p>
</td></tr></table></td></tr></table></body></html>`;
}

// ---------- email ----------
// Mail provider: Gmail (OAuth2 refresh token, or GMAIL_USER + GMAIL_APP_PASSWORD) or any SMTP service such as Brevo
// (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM). SMTP settings win if both are present.
export function mailSettings() {
  if (env("SMTP_HOST") && env("SMTP_USER") && env("SMTP_PASS")) {
    const port = Number(env("SMTP_PORT")) || 587;
    return { label: "SMTP", from: env("MAIL_FROM") || env("GMAIL_USER") || "", tx: { host: env("SMTP_HOST"), port, secure: port === 465, auth: { user: env("SMTP_USER"), pass: env("SMTP_PASS") } } };
  }
  if (env("GMAIL_USER") && env("GMAIL_CLIENT_ID") && env("GMAIL_CLIENT_SECRET") && env("GMAIL_REFRESH_TOKEN"))
    return { label: "Gmail", from: env("GMAIL_USER"), tx: { host: "smtp.gmail.com", port: 465, secure: true, auth: { type: "OAuth2", user: env("GMAIL_USER"), clientId: env("GMAIL_CLIENT_ID"), clientSecret: env("GMAIL_CLIENT_SECRET"), refreshToken: env("GMAIL_REFRESH_TOKEN") } } };
  if (env("GMAIL_USER") && env("GMAIL_APP_PASSWORD"))
    return { label: "Gmail", from: env("GMAIL_USER"), tx: { host: "smtp.gmail.com", port: 465, secure: true, auth: { user: env("GMAIL_USER"), pass: env("GMAIL_APP_PASSWORD").replace(/\s+/g, "") } } };
  return null;
}
// Recipients saved from the dashboard win; otherwise REPORT_TO; otherwise the sender's own address.
// Entries are { name, email }. Saved ones come from the dashboard; the Netlify setting only has addresses.
export const recipients = (saved = []) =>
  saved.length ? saved : (env("REPORT_TO") || mailSettings()?.from || "").split(/[,;\s]+/).filter((x) => /.+@.+\..+/.test(x)).map((email) => ({ name: "", email }));
export const maskAddr = (a) => a.replace(/^(.)[^@]*(@.*)$/, "$1***$2");
const maskTo = (x) => (x.name ? `${x.name} (${maskAddr(x.email)})` : maskAddr(x.email));

export function emailConfigured(saved = []) {
  const m = mailSettings();
  return !!(m && /.+@.+\..+/.test(m.from) && recipients(saved).length);
}

export async function sendReport(r, ai, label = "") {
  if (ai) r.ai = ai;
  const m = mailSettings();
  const to = recipients(await savedRecipients(store()));
  const tx = nodemailer.createTransport(m.tx);
  const subject = `Aurelia ${label ? label + " " : ""}Utility Report — ${r.dateLabel}`;
  // The PDF (daily, weekly, monthly) rides along as an attachment. If it can't be built, the email still goes out.
  let attachments = [];
  try {
    const bytes = await pdfFor(r, r.ai);
    attachments = [{ filename: pdfName(r), content: Buffer.from(bytes), contentType: "application/pdf" }];
  } catch (e) {
    console.error("PDF could not be built, sending the email without it:", e?.message);
  }
  await tx.sendMail({
    from: `"Aurelia Utility Tracker" <${m.from}>`,
    to: to.map((x) => ({ name: x.name || undefined, address: x.email })),
    subject,
    text: renderText(r) + (attachments.length ? "\n\nThe full PDF report (daily, weekly, monthly" + (r.ai?.text ? ", with the AI analysis" : "") + ") is attached." : ""),
    html: renderHtml(r),
    attachments,
  });
  return { to: to.map(maskTo), subject, pdf: attachments.length > 0, ai: !!r.ai?.text, aiNote: r.ai?.text ? "" : r.ai?.note || "" };
}

export async function makeReport(s = store()) {
  const { readings, budgets, occupancy } = await readAll(s);
  const r = buildReport({ readings, budgets, occupancy, today: ymdIn(tz()), zone: tz() });
  Object.defineProperty(r, "_src", { value: { readings, budgets, occupancy }, enumerable: false }); // for the PDF
  return r;
}

export const pdfFor = (r, ai) => buildPdf(r, { ...(r._src || { readings: [], budgets: {} }), ai, weather: r.weather, indoor: r.indoor });
