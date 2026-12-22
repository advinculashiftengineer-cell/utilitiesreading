// Builds the professional PDF report: overview, then one page per utility with
// daily, weekly and monthly consumption and cost. Pure JavaScript (pdf-lib), no browser needed.
import { weatherFacts } from "./weatherCore.mjs";
import { indoorFacts } from "./indoorCore.mjs";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { sans400, sans600, sans700, serif700 } from "./fonts.mjs";

// ---------- theme (matches the dashboard: espresso + tan, on a light page so it prints well) ----------
const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = {
  espresso: hex("#17120e"), panel: hex("#221b15"), tan: hex("#d7b491"), cream: hex("#efe6dc"),
  page: hex("#fbf8f4"), card: hex("#ffffff"), line: hex("#e6dccf"), lineSoft: hex("#f0e8de"),
  ink: hex("#2a211a"), muted: hex("#8a7a6b"), tanDark: hex("#9a7650"), tint: hex("#f6efe6"),
  bad: hex("#c0452a"), ok: hex("#2f8a58"), warn: hex("#d39a2c"), grey: hex("#d9cfc3"),
};
const UT = [
  { u: "elec", name: "Electricity", unit: "kWh", color: hex("#e3b04b"), dark: hex("#a97a14") },
  { u: "water", name: "Water", unit: "m³", color: hex("#5aa6dc"), dark: hex("#2b78ad") },
  { u: "lpg", name: "LPG", unit: "m³", color: hex("#a98bd8"), dark: hex("#7a56b8") },
];
import { BASIS_PREFIX, waterBasis } from "./netWater.mjs";
const RES_PREFIX = "res-water-";
const b64 = (x) => (typeof Buffer !== "undefined" ? Buffer.from(x, "base64") : Uint8Array.from(atob(x), (c) => c.charCodeAt(0)));
const W = 595.28, H = 841.89, M = 40, CW = W - 2 * M;

// ---------- small helpers ----------
const pad = (n) => String(n).padStart(2, "0");
const num = (n, d = 2) => Number(n).toLocaleString("en-US", { maximumFractionDigits: d });
const fix = (n, d = 2) => Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const php = (n) => "₱" + fix(n, 2);
const pct = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
const utc = (ymd) => new Date(ymd + "T12:00:00Z");
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const monday = (s) => addDays(s, -((utc(s).getUTCDay() + 6) % 7));
const addMonths = (m, n) => { const t = +m.slice(0, 4) * 12 + (+m.slice(5) - 1) + n; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
const fmt = (s, o) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(utc(s.length === 7 ? s + "-15" : s));
const dShort = (s) => fmt(s, { day: "numeric", month: "short" });
const dRow = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short" });
const mLong = (m) => fmt(m, { month: "long", year: "numeric" });
const mShort = (m) => fmt(m, { month: "short", year: "2-digit" });

// ---------- data ----------
// free text from the dashboard (meter names) -> only characters the embedded fonts have
const safeText = (t) => (typeof t === "string" ? t.replace(/[^\x20-\x7E\u00A0-\u00FF\u20B1\u2013\u2014\u00B7\u00D7\u2192\u2212\u2026\u2022\u2019\u201C\u201D]/g, "?").trim() : "");
export function aggregate(readings, budgets, today) {
  const res = {}, basis = {}, rows = [];
  for (const x of readings) {
    if (x.u === "water" && typeof x.id === "string" && x.id.startsWith(RES_PREFIX)) {
      const mm = x.id.slice(RES_PREFIX.length);
      if (/^\d{4}-\d{2}$/.test(mm) && x.r >= 0) res[mm] = x.r;
    } else if (x && x.u === "water" && typeof x.id === "string" && x.id.startsWith(BASIS_PREFIX)) {
      const mm = x.id.slice(BASIS_PREFIX.length);
      if (/^\d{4}-\d{2}$/.test(mm) && x.r >= 0.5) basis[mm] = "sub";
    } else if (x && typeof x.d === "string" && isFinite(x.c) && isFinite(x.r)) rows.push(x);
  }
  const W = waterBasis(rows, res, basis); // water: common area only (residential or submeters deducted from the bill)
  const sumBy = (u, test) => rows.filter((x) => x.u === u && test(x.d)).reduce((a, x) => { const k = u === "water" ? W.k(x) : 1; return { c: a.c + x.c * k, cost: a.cost + x.c * x.r * k, n: a.n + 1 }; }, { c: 0, cost: 0, n: 0 });
  const thisMonth = today.slice(0, 7), wk0 = monday(today);
  const out = {};
  for (const { u } of UT) {
    const day = (d) => sumBy(u, (x) => x === d);
    const daily = Array.from({ length: 7 }, (_, i) => { const d = addDays(today, i - 6); return { d, ...day(d) }; });
    const weekly = Array.from({ length: 6 }, (_, i) => {
      const s = addDays(wk0, (i - 5) * 7), e = addDays(s, 6);
      return { s, e, partial: e > today, ...sumBy(u, (x) => x >= s && x <= e) };
    });
    const monthly = Array.from({ length: 6 }, (_, i) => {
      const m = addMonths(thisMonth, i - 5), b = u !== "lpg" && budgets?.[m]?.[u] > 0 ? budgets[m][u] : null; // LPG is paid by the residents: no budget
      return { m, partial: m === thisMonth, budget: b, resid: u === "water" ? W.ded[m] || 0 : 0, basis: u === "water" ? W.mode[m] || "res" : "res", gross: u === "water" ? W.billed[m] || 0 : 0, ...sumBy(u, (x) => x.slice(0, 7) === m) };
    });
    out[u] = { daily, weekly, monthly, today: day(today), week: weekly[5], month: monthly[5] };
    if (u === "water") {
      const by = new Map(), mStart = thisMonth + "-01";
      for (const x of rows.filter((y) => y.u === "water" && (y.d.slice(0, 7) === thisMonth || (y.d >= wk0 && y.d <= today)))) {
        const nm = safeText(x.n) || "Main meter", k = nm.toLowerCase();
        const g = by.get(k) || { name: nm, loc: "", t: { c: 0, cost: 0 }, w: { c: 0, cost: 0 }, m: { c: 0, cost: 0 }, n: 0 };
        const add = (o) => { o.c += x.c; o.cost += x.c * x.r; };
        if (x.d === today) add(g.t);
        if (x.d >= wk0 && x.d <= today) add(g.w);
        if (x.d >= mStart && x.d.slice(0, 7) === thisMonth) { add(g.m); g.n++; }
        if (!g.loc && x.l) g.loc = safeText(x.l);
        by.set(k, g);
      }
      const list = [...by.values()].sort((a, b) => b.m.c - a.m.c || b.w.c - a.w.c);
      out[u].meters = list.length > 1 || rows.some((y) => y.u === "water" && y.n) ? list : [];
    }
  }
  return out;
}

// ---------- drawing kit ----------
async function kit() {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const F = {
    r: await doc.embedFont(b64(sans400), { subset: true }),
    s: await doc.embedFont(b64(sans600), { subset: true }),
    b: await doc.embedFont(b64(sans700), { subset: true }),
    h: await doc.embedFont(b64(serif700), { subset: true }),
  };
  const pages = [];
  let page;
  const T = (y) => H - y; // top-based y
  const api = {
    doc, F, pages,
    newPage() { page = doc.addPage([W, H]); pages.push(page); page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: C.page }); return page; },
    rect(x, y, w, h, color, o = {}) { page.drawRectangle({ x, y: T(y + h), width: w, height: h, color, ...o }); },
    box(x, y, w, h, o = {}) { page.drawRectangle({ x, y: T(y + h), width: w, height: h, color: o.fill || C.card, borderColor: o.border || C.line, borderWidth: o.bw ?? 0.8 }); },
    line(x1, y1, x2, y2, color = C.line, th = 0.7) { page.drawLine({ start: { x: x1, y: T(y1) }, end: { x: x2, y: T(y2) }, color, thickness: th }); },
    width(s, f, size) { return F[f].widthOfTextAtSize(String(s), size); },
    // y = top of the text line; align: l | r | c (x is then the right edge / the centre)
    text(s, x, y, { f = "r", size = 10, color = C.ink, align = "l" } = {}) {
      s = String(s); const w = F[f].widthOfTextAtSize(s, size);
      const px = align === "r" ? x - w : align === "c" ? x - w / 2 : x;
      page.drawText(s, { x: px, y: T(y + size * 0.86), size, font: F[f], color });
      return w;
    },
    spaced(s, x, y, { f = "h", size = 12, color = C.cream, sp = 2 } = {}) {
      let cx = x; for (const ch of s) { page.drawText(ch, { x: cx, y: T(y + size * 0.86), size, font: F[f], color }); cx += F[f].widthOfTextAtSize(ch, size) + sp; } return cx - x;
    },
    tri(x, y, up, color) { page.drawSvgPath(up ? "M 0 5 L 2.8 0 L 5.6 5 Z" : "M 0 0 L 5.6 0 L 2.8 5 Z", { x, y: T(y), color }); },
    dot(x, y, r, color) { page.drawCircle({ x, y: T(y), size: r, color }); },
    cur: () => page,
  };
  return api;
}

const chgText = (d) => (d === null ? "n/a" : num(Math.abs(d), 1) + "%");
const chgColor = (d) => (d === null || Math.abs(d) < 1 ? C.muted : d > 0 ? C.bad : C.ok);

// delta with a coloured triangle; returns width drawn. align right at x.
function delta(g, d, xRight, y, size = 8.5) {
  const t = chgText(d), w = g.width(t, "s", size);
  g.text(t, xRight, y, { f: "s", size, color: chgColor(d), align: "r" });
  if (d !== null && Math.abs(d) >= 1) g.tri(xRight - w - 9, y + 2.2, d > 0, chgColor(d));
  return w + 9;
}

function table(g, x, y, cols, rows, o = {}) {
  const rh = o.rh ?? 17, size = o.size ?? 8.8;
  const tw = cols.reduce((a, c) => a + c.w, 0);
  g.rect(x, y, tw, rh + 2, C.tint);
  let cx = x;
  for (const c of cols) { const px = c.a === "r" ? cx + c.w - 6 : cx + 6; g.text(c.t.toUpperCase(), px, y + 6, { f: "s", size: 6.8, color: C.muted, align: c.a === "r" ? "r" : "l" }); cx += c.w; }
  g.line(x, y + rh + 2, x + tw, y + rh + 2, C.tan, 1);
  let cy = y + rh + 2;
  rows.forEach((r, i) => {
    const hi = r.hi;
    if (hi) g.rect(x, cy, tw, rh, C.tint);
    cx = x;
    cols.forEach((c, j) => {
      const cell = r.v[j]; const px = c.a === "r" ? cx + c.w - 6 : cx + 6;
      if (cell && typeof cell === "object" && cell.delta !== undefined) {
        if (cell.delta === undefined || cell.none) g.text("–", px, cy + 4.5, { size, color: C.muted, align: "r" });
        else delta(g, cell.delta, px, cy + 4.5, size - 0.3);
      } else if (cell && typeof cell === "object") g.text(cell.t, px, cy + 4.5, { f: cell.f || (hi ? "b" : "r"), size, color: cell.color || C.ink, align: c.a === "r" ? "r" : "l" });
      else g.text(cell ?? "", px, cy + 4.5, { f: hi ? "b" : "r", size, color: r.muted ? C.muted : C.ink, align: c.a === "r" ? "r" : "l" });
      cx += c.w;
    });
    cy += rh;
    g.line(x, cy, x + tw, cy, C.lineSoft, 0.6);
  });
  return cy;
}

// bars: [{label, v, color?, sub?}], optional second series for grouped bars
function bars(g, x, y, w, h, items, o = {}) {
  const { color, series2, fmtV = (v) => num(v, v >= 100 ? 0 : 1) } = o;
  const top = y + 12, bottom = y + h - 18, ph = bottom - top;
  const max = Math.max(1e-9, ...items.map((i) => Math.max(i.v, i.v2 || 0)));
  for (let k = 0; k <= 2; k++) g.line(x, bottom - (ph * k) / 2, x + w, bottom - (ph * k) / 2, k ? C.lineSoft : C.line, k ? 0.5 : 0.8);
  const slot = w / items.length, grouped = items.some((i) => i.v2 !== undefined);
  const bw = Math.min(grouped ? slot * 0.34 : slot * 0.56, 26);
  items.forEach((it, i) => {
    const cx = x + slot * i + slot / 2;
    const drawBar = (v, bx, col) => { const bh = (v / max) * ph; if (bh > 0.2) g.rect(bx, bottom - bh, bw, bh, col); return bottom - Math.max(bh, 0); };
    if (grouped) {
      if (it.v2 !== undefined && it.v2 > 0) drawBar(it.v2, cx - bw - 1, C.grey);
      const yTop = drawBar(it.v, cx + 1, it.color || color);
      if (it.v > 0) g.text(fmtV(it.v), cx + 1 + bw / 2, yTop - 9, { f: "s", size: 6.6, color: C.muted, align: "c" });
    } else {
      const yTop = drawBar(it.v, cx - bw / 2, it.color || color);
      if (it.v > 0) g.text(fmtV(it.v), cx, yTop - 9, { f: "s", size: 6.8, color: C.muted, align: "c" });
    }
    g.text(it.label, cx, bottom + 4, { size: 6.8, color: it.cur ? C.ink : C.muted, f: it.cur ? "s" : "r", align: "c" });
  });
}

function blockTitle(g, x, y, w, title, sub, util) {
  g.rect(x, y + 1, 3, 12, util.color);
  g.text(title.toUpperCase(), x + 9, y + 2.5, { f: "b", size: 8.6, color: C.ink });
  if (sub) g.text(sub, x + w, y + 3, { size: 7.6, color: C.muted, align: "r" });
  g.line(x, y + 18, x + w, y + 18, C.line, 0.8);
  return y + 25;
}

// ---------- pages ----------
function footer(g, r, total) {
  g.pages.forEach((p, i) => {
    const prev = g.cur();
    // draw on a specific page: reuse helpers by temporarily pointing at it
    p.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, color: C.line, thickness: 0.7 });
    p.drawText(`Aurelia Utility Tracker  ·  Generated ${r.dateLabel}`, { x: M, y: 22, size: 7.4, font: g.F.r, color: C.muted });
    const t = `Page ${i + 1} of ${total}`;
    p.drawText(t, { x: W - M - g.F.r.widthOfTextAtSize(t, 7.4), y: 22, size: 7.4, font: g.F.r, color: C.muted });
    void prev;
  });
}

function coverPage(g, r, A) {
  g.newPage();
  g.rect(0, 0, W, 110, C.espresso);
  g.rect(0, 110, W, 3, C.tan);
  g.spaced("AURELIA UTILITY REPORT", M, 30, { size: 21, sp: 2.6, color: C.cream });
  g.text("Daily, weekly and monthly consumption and cost  ·  Electricity, Water, LPG", M, 66, { size: 9.5, color: C.tan });
  g.text(r.dateLabel, W - M, 30, { f: "b", size: 11, color: C.cream, align: "r" });
  g.text(`${r.monthLabel}  ·  day ${r.day} of ${r.daysInMonth}`, W - M, 47, { size: 9, color: C.tan, align: "r" });
  g.text("Aurelia Residences", M, 86, { f: "s", size: 8.5, color: C.cream });

  let y = 134;
  g.text(`MONTH TO DATE  ·  ${r.monthLabel.toUpperCase()}`, M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 18;
  const gap = 12, cw = (CW - 2 * gap) / 3, ch = 168;
  r.utilities.forEach((x, i) => {
    const u = UT[i], cx = M + i * (cw + gap), a = A[u.u];
    g.box(cx, y, cw, ch);
    g.rect(cx, y, cw, 3.5, u.color);
    g.text(u.name.toUpperCase(), cx + 12, y + 16, { f: "b", size: 8.4, color: u.dark });
    g.text(php(x.mtd.cost), cx + 12, y + 31, { f: "b", size: 16.5 });
    g.text("cost this month", cx + 12, y + 53, { size: 7.6, color: C.muted });
    g.text(`${num(x.mtd.c)} ${u.unit}`, cx + 12, y + 70, { f: "s", size: 11.5 });
    g.text(`${x.mtd.n} reading${x.mtd.n === 1 ? "" : "s"}`, cx + cw - 12, y + 73, { size: 7.6, color: C.muted, align: "r" });
    if (x.net !== null) g.text(`Billed ${num(x.gross)} − ${x.basis === "sub" ? "submeters" : "residential"} ${num(x.ded)} = common area`, cx + 12, y + 88, { size: 7.4, color: C.muted });
    else if (x.u === "water") g.text("nothing deducted yet (no residential or submeter figure)", cx + 12, y + 88, { size: 7.4, color: C.muted });
    // budget bar
    const by = y + 106;
    if (x.u === "lpg") g.text("Paid directly by the residents (no budget)", cx + 12, by, { size: 7.6, color: C.muted });
    else {
    g.text("Budget", cx + 12, by, { size: 7.6, color: C.muted });
    g.text(x.budget ? `${num(x.pctUsed, 0)}% of ${php(x.budget)}` : "not set", cx + cw - 12, by, { f: "s", size: 7.6, color: x.pctUsed > 100 ? C.bad : C.ink, align: "r" });
    g.rect(cx + 12, by + 13, cw - 24, 5, C.lineSoft);
    }
    if (x.budget) g.rect(cx + 12, by + 13, Math.max(1, (cw - 24) * Math.min(x.pctUsed, 100) / 100), 5, x.pctUsed > 100 ? C.bad : x.pctUsed > 85 ? C.warn : u.color);
    g.text("Projected month-end", cx + 12, by + 28, { size: 7.6, color: C.muted });
    g.text(x.mtd.n ? php(x.proj) : "–", cx + cw - 12, by + 28, { f: "s", size: 8.2, align: "r" });
    g.text("vs same days last month", cx + 12, by + 42, { size: 7.6, color: C.muted });
    delta(g, x.dC, cx + cw - 12, by + 42, 8.2);
  });
  y += ch + 22;

  // overview table
  g.text("CONSUMPTION AND COST OVERVIEW", M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 15;
  const cols = [
    { t: "Utility", w: 82 }, { t: "Today use", w: 63, a: "r" }, { t: "Today cost", w: 66, a: "r" },
    { t: "Week use", w: 63, a: "r" }, { t: "Week cost", w: 72, a: "r" },
    { t: "Month use", w: 68, a: "r" }, { t: "Month cost", w: 101, a: "r" },
  ];
  const rows = UT.map((u) => {
    const a = A[u.u];
    return { v: [{ t: u.name, f: "b" }, `${num(a.today.c)} ${u.unit}`, php(a.today.cost), `${num(a.week.c)} ${u.unit}`, php(a.week.cost), `${num(a.month.c)} ${u.unit}`, php(a.month.cost)] };
  });
  const tot = (k) => UT.reduce((s, u) => s + A[u.u][k].cost, 0);
  rows.push({ hi: true, v: [{ t: "Total cost", f: "b" }, "", php(tot("today")), "", php(tot("week")), "", php(tot("month"))] });
  y = table(g, M, y, cols, rows, { rh: 20, size: 8.8 });
  g.text(`Week = Monday ${dShort(monday(r.today))} to date. Cost = consumption × rate for each reading. Water cost is common area only (the units are deducted).`, M, y + 6, { size: 7.2, color: C.muted });
  y += 28;

  // occupancy: this month vs last month, and use per occupancy point
  if (r.occupancy?.cur > 0) {
    const o = r.occupancy;
    g.text("OCCUPANCY  ·  USE PER OCCUPANCY POINT", M, y, { f: "b", size: 8.4, color: C.tanDark });
    y += 14;
    const oh = 44, half = 150;
    g.box(M, y, CW, oh, { fill: C.card });
    g.text("Occupancy", M + 12, y + 9, { size: 7.4, color: C.muted });
    g.text(`${o.cur}%`, M + 12, y + 21, { f: "b", size: 13 });
    g.text(o.prev > 0 ? `${o.prev}% last month (${o.cur >= o.prev ? "+" : "−"}${num(Math.abs(o.cur - o.prev), 1)} pts)` : "no entry for last month", M + 12, y + 36, { size: 7, color: C.muted });
    r.utilities.forEach((x, i) => {
      const cx = M + half + 8 + i * ((CW - half - 8) / 3), a = x.occ;
      g.rect(cx - 6, y + 7, 0.6, oh - 14, C.lineSoft);
      g.text(UT[i].name, cx, y + 9, { size: 7.4, color: C.muted });
      if (a && a.dI !== null) {
        delta(g, a.dI, cx + 92, y + 21, 10.5);
        g.text(`per occupancy point`, cx, y + 36, { size: 7, color: C.muted });
      } else g.text("needs both months", cx, y + 22, { size: 7.6, color: C.muted });
    });
    y += oh + 8;
    g.text("Same days compared. A falling figure means use is dropping faster than occupancy; a rising one means it is not explained by occupancy.", M, y, { size: 7, color: C.muted });
    y += 18;
  }

  // key points
  g.text("KEY POINTS", M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 14;
  const own = r.occupancy?.cur > 0 ? r.alerts.filter((a) => !a.occ) : r.alerts; // the occupancy strip above already shows these
  const al = own.length ? own.slice(0, 7) : [{ lvl: "ok", t: "Nothing to flag: use and spending are on track." }];
  const lines = al.map((a) => wrap(g, a.t, CW - 34, 8.8));
  const hh = lines.reduce((s, l) => s + l.length * 12.5 + 5, 0) + 16;
  g.box(M, y, CW, hh, { fill: C.card });
  let ly = y + 11;
  al.forEach((a, i) => {
    g.dot(M + 15, ly + 4, 2.6, a.lvl === "high" ? C.bad : a.lvl === "med" ? C.warn : a.lvl === "ok" ? C.ok : C.muted);
    lines[i].forEach((t, k) => g.text(t, M + 26, ly + k * 12.5, { size: 8.8 }));
    ly += lines[i].length * 12.5 + 5;
  });
  y += hh + 24;

  // cost trend, one small chart per utility
  if (y + 120 < H - 50) {
    g.text("COST TREND  ·  LAST 6 MONTHS", M, y, { f: "b", size: 8.4, color: C.tanDark });
    y += 15;
    UT.forEach((u, i) => {
      const cx = M + i * (cw + gap);
      g.box(cx, y, cw, 112);
      g.text(u.name, cx + 12, y + 9, { f: "b", size: 8, color: u.dark });
      bars(g, cx + 10, y + 18, cw - 20, 90, A[u.u].monthly.map((m, k) => ({ label: fmt(m.m, { month: "short" }), v: m.cost, cur: k === 5 })), { color: u.color, fmtV: (v) => (v >= 1000 ? num(v / 1000, 1) + "k" : num(v, 0)) });
    });
  }
}

function wrap(g, text, maxW, size) {
  const out = []; let cur = "";
  for (const w of String(text).split(/\s+/)) {
    const t = cur ? cur + " " + w : w;
    if (g.width(t, "r", size) > maxW && cur) { out.push(cur); cur = w; } else cur = t;
  }
  if (cur) out.push(cur);
  return out;
}

function utilityPage(g, r, u, a, x) {
  g.newPage();
  g.rect(0, 0, W, 58, C.espresso);
  g.rect(0, 0, 7, 58, u.color);
  g.rect(0, 58, W, 2.5, C.tan);
  g.spaced(u.name.toUpperCase(), M, 17, { size: 17, sp: 2.4 });
  g.text("Daily  ·  Weekly  ·  Monthly consumption and cost", M, 40, { size: 8.8, color: C.tan });
  g.text(r.dateLabel, W - M, 22, { f: "b", size: 9.5, color: C.cream, align: "r" });
  g.text("Aurelia Utility Report", W - M, 38, { size: 8.2, color: C.tan, align: "r" });

  const tableW = 296, chartX = M + tableW + 22, chartW = CW - tableW - 22;
  let y = 76;

  // ----- Daily -----
  let by = blockTitle(g, M, y, CW, "Daily", `Last 7 days up to ${dShort(r.today)}`, u);
  const dCols = [{ t: "Date", w: 96 }, { t: `Use (${u.unit})`, w: 70, a: "r" }, { t: "Avg rate", w: 56, a: "r" }, { t: "Cost", w: 74, a: "r" }];
  const dRows = a.daily.map((d, i) => ({ hi: i === 6, muted: !d.n, v: [dRow(d.d) + (i === 6 ? "  (today)" : ""), d.n ? num(d.c) : "–", d.n && d.c ? fix(d.cost / d.c, 2) : "–", d.n ? php(d.cost) : "–"] }));
  const dEnd = table(g, M, by, dCols, dRows, { rh: 16 });
  g.text(`Consumption (${u.unit}) per day`, chartX, by + 2, { size: 7.4, color: C.muted });
  bars(g, chartX, by + 8, chartW, dEnd - by - 6, a.daily.map((d, i) => ({ label: fmt(d.d, { weekday: "narrow" }) + " " + +d.d.slice(8), v: d.c, cur: i === 6 })), { color: u.color });
  const dTot = a.daily.reduce((s, d) => ({ c: s.c + d.c, cost: s.cost + d.cost }), { c: 0, cost: 0 });
  g.text(`7-day total: ${num(dTot.c)} ${u.unit}  ·  ${php(dTot.cost)}`, M, dEnd + 5, { f: "s", size: 8.2, color: C.ink });

  // ----- Weekly -----
  y = dEnd + 26;
  by = blockTitle(g, M, y, CW, "Weekly", "Last 6 weeks, Monday to Sunday", u);
  const wCols = [{ t: "Week", w: 104 }, { t: `Use (${u.unit})`, w: 62, a: "r" }, { t: "Cost", w: 70, a: "r" }, { t: "Cost vs prev.", w: 60, a: "r" }];
  const wRows = a.weekly.map((w, i) => {
    const prev = i ? a.weekly[i - 1] : null, d = prev && w.n ? pct(w.cost, prev.cost) : null;
    return { hi: i === 5, muted: !w.n, v: [`${dShort(w.s)} – ${dShort(w.e)}${w.partial ? " *" : ""}`, w.n ? num(w.c) : "–", w.n ? php(w.cost) : "–", { delta: d, none: d === null }] };
  });
  const wEnd = table(g, M, by, wCols, wRows, { rh: 16 });
  g.text(`Cost (₱) per week   * week in progress`, chartX, by + 2, { size: 7.4, color: C.muted });
  bars(g, chartX, by + 8, chartW, wEnd - by - 6, a.weekly.map((w, i) => ({ label: dShort(w.s), v: w.cost, cur: i === 5 })), { color: u.color, fmtV: (v) => (v >= 1000 ? num(v / 1000, 1) + "k" : num(v, 0)) });

  // ----- Monthly -----
  y = wEnd + 20;
  by = blockTitle(g, M, y, CW, "Monthly", u.u === "lpg" ? "Last 6 months" : "Last 6 months, with budget", u);
  const water = u.u === "water", lpgU = u.u === "lpg";
  const mCols = water
    ? [{ t: "Month", w: 84 }, { t: `Billed (${u.unit})`, w: 62, a: "r" }, { t: "Deducted", w: 58, a: "r" }, { t: "Common area", w: 62, a: "r" }, { t: "Common cost", w: 76, a: "r" }, { t: "Budget", w: 76, a: "r" }, { t: "Over / under", w: 97, a: "r" }]
    : lpgU ? [{ t: "Month", w: 140 }, { t: `Use (${u.unit})`, w: 130, a: "r" }, { t: "Avg rate", w: 110, a: "r" }, { t: "Cost", w: 135, a: "r" }]
    : [{ t: "Month", w: 110 }, { t: `Use (${u.unit})`, w: 90, a: "r" }, { t: "Avg rate", w: 70, a: "r" }, { t: "Cost", w: 90, a: "r" }, { t: "Budget", w: 80, a: "r" }, { t: "Over / under", w: 75, a: "r" }];
  const mRows = a.monthly.map((m, i) => {
    const has = m.n > 0, over = m.budget && m.cost > m.budget;
    const vr = m.budget && has ? { t: `${php(Math.abs(m.budget - m.cost))} ${over ? "over" : "under"}`, color: over ? C.bad : C.ok, f: "s" } : "–";
    const base = [mLong(m.m) + (m.partial ? " *" : "")];
    if (water) base.push(has ? num(m.gross) : "–", m.resid ? "−" + num(m.resid) + (m.basis === "sub" ? " sub" : " res") : "–", has ? num(m.c) : "–");
    else base.push(has ? num(m.c) : "–", has && m.c ? fix(m.cost / m.c, 2) : "–");
    if (lpgU) base.push(has ? php(m.cost) : "–"); else base.push(has ? php(m.cost) : "–", m.budget ? php(m.budget) : "not set", vr);
    return { hi: i === 5, muted: !has && !m.budget, v: base };
  });
  const mEnd = table(g, M, by, mCols, mRows, { rh: 16 });
  const cy = mEnd + 14;
  g.text(lpgU ? "Actual cost   * month in progress" : "Budget (grey) vs actual cost (colour; red when over budget)   * month in progress", M, cy, { size: 7.4, color: C.muted });
  const items = a.monthly.map((m, i) => ({ label: mShort(m.m), v: m.cost, v2: m.budget || undefined, color: m.budget && m.cost > m.budget ? C.bad : u.color, cur: i === 5 }));
  const meters = a.meters || [];
  const zero = () => ({ c: 0, cost: 0 });
  const shown = meters.length > 6
    ? [...meters.slice(0, 5), meters.slice(5).reduce((q, m) => { for (const k of ["t", "w", "m"]) { q[k].c += m[k].c; q[k].cost += m[k].cost; } return q; }, { name: `${meters.length - 5} other meters`, loc: "", t: zero(), w: zero(), m: zero() })]
    : meters;
  const mtH = meters.length ? 66 + (shown.length + 1) * 16 : 0;
  const room = H - 46 - (cy + 8) - mtH;
  const chartH = Math.min(Math.max(room, 64), 150);
  bars(g, M, cy + 6, CW, chartH, items, { color: u.color, fmtV: (v) => (v >= 1000 ? num(v / 1000, 1) + "k" : num(v, 0)) });
  if (meters.length) {
    const ty = blockTitle(g, M, cy + 6 + chartH + 10, CW, "Water by meter", "Consumption and cost per submeter (cost in ₱)", u);
    const totM = meters.reduce((t, m) => t + m.m.c, 0);
    const fit = (t, w, f = "r", size = 8.8) => { let o = t; while (o.length > 1 && g.width(o, f, size) > w - 12) o = o.slice(0, -1); return o === t ? t : o.trimEnd() + "…"; };
    const cols2 = [{ t: "Meter", w: 88 }, { t: "Location", w: 104 }, { t: `Use ${u.unit}`, w: 40, a: "r" }, { t: "Cost", w: 52, a: "r" }, { t: `Use ${u.unit}`, w: 40, a: "r" }, { t: "Cost", w: 56, a: "r" }, { t: `Use ${u.unit}`, w: 44, a: "r" }, { t: "Cost", w: 59, a: "r" }, { t: "Share", w: 32, a: "r" }];
    // group labels above the paired columns
    const gx = (i0, i1) => { const x0 = M + cols2.slice(0, i0).reduce((q, c) => q + c.w, 0), w = cols2.slice(i0, i1 + 1).reduce((q, c) => q + c.w, 0); return [x0, w]; };
    [["TODAY", 2], ["THIS WEEK", 4], ["THIS MONTH", 6]].forEach(([lbl, i]) => { const [x0, w] = gx(i, i + 1); g.text(lbl, x0 + w / 2, ty - 2, { f: "b", size: 6.6, color: C.tanDark, align: "c" }); g.line(x0 + 6, ty + 8, x0 + w - 6, ty + 8, C.tan, 0.6); });
    const f2 = (o) => (o.c || o.cost ? fix(o.cost, 2) : "–");
    const u2 = (o) => (o.c || o.cost ? num(o.c) : "–");
    const rows2 = shown.map((m) => ({ v: [{ t: fit(m.name, 88, "b"), f: "b" }, { t: fit(m.loc || "–", 104), color: m.loc ? C.ink : C.muted }, u2(m.t), f2(m.t), u2(m.w), f2(m.w), u2(m.m), f2(m.m), totM > 0 ? Math.round((m.m.c / totM) * 100) + "%" : "–"] }));
    const tot = (k) => meters.reduce((q, m) => ({ c: q.c + m[k].c, cost: q.cost + m[k].cost }), { c: 0, cost: 0 });
    rows2.push({ hi: true, v: [{ t: "All meters", f: "b" }, "", u2(tot("t")), f2(tot("t")), u2(tot("w")), f2(tot("w")), u2(tot("m")), f2(tot("m")), ""] });
    table(g, M, ty + 6, cols2, rows2, { rh: 16, size: 8.3 });
  }

  void x;
}


// ---------- AI analysis page ----------
const aiSafe = (t) =>
  String(t || "")
    .replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF\uFE0F\u200B-\u200F]/gu, "")
    .replace(/≈/g, "~").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/≠/g, "!=").replace(/[‑‐]/g, "-").replace(/\u2009|\u202f/g, " ")
    .replace(/[^\n\x20-\x7E\u00A0-\u00FF\u20B1\u2013\u2014\u00B7\u00D7\u2192\u2212\u2026\u2022\u2019\u201C\u201D]/g, "?")
    .slice(0, 9000);

function parseAi(text) {
  const runs = (s) => s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (p.startsWith("**") && p.endsWith("**") ? { t: p.slice(2, -2), b: true } : { t: p.replace(/\*/g, "") }));
  const out = [];
  for (const raw of aiSafe(text).split("\n")) {
    const l = raw.trim();
    let m;
    if (!l) continue;
    if ((m = l.match(/^#{1,4}\s+(.*)/))) out.push({ k: "h", t: m[1].replace(/\*/g, "") });
    else if ((m = l.match(/^(\d+)[.)]\s+(.*)/))) {
      const tag = m[2].match(/^\[(High|Medium|Low)\]\s*/i);
      out.push({ k: "li", n: m[1], tag: tag ? tag[1].toLowerCase() : null, runs: runs(tag ? m[2].slice(tag[0].length) : m[2]) });
    } else if ((m = l.match(/^[-*•]\s+(.*)/))) out.push({ k: "li", n: null, runs: runs(m[1]) });
    else out.push({ k: "p", runs: runs(l) });
  }
  return out;
}

function wrapRuns(g, runs, maxW, size) {
  const lines = [[]]; let w = 0;
  const sp = g.width(" ", "r", size);
  for (const r of runs) for (const word of r.t.split(/\s+/).filter(Boolean)) {
    const f = r.b ? "b" : "r", ww = g.width(word, f, size);
    if (w + ww > maxW && lines.at(-1).length) { lines.push([]); w = 0; }
    lines.at(-1).push({ word, f, ww }); w += ww + sp;
  }
  return lines;
}

// ---------- weather outlook page ----------
const ORANGE = hex("#d9803a"), SKY = hex("#5aa6dc");
function weatherSection(g, r, w) {
  const D = w.days;
  g.newPage();
  g.rect(0, 0, W, 58, C.espresso); g.rect(0, 0, 7, 58, C.tan); g.rect(0, 58, W, 2.5, C.tan);
  g.spaced("WEATHER OUTLOOK", M, 17, { size: 17, sp: 2.4 });
  g.text(`7-day forecast  ·  ${safeText(w.place) || "Taguig City (BGC), Philippines"}`, M, 40, { size: 8.8, color: C.tan });
  g.text(`${dShort(D[0].date)} to ${dShort(D[D.length - 1].date)}`, W - M, 22, { f: "b", size: 9.5, color: C.cream, align: "r" });
  g.text("Weather data by Open-Meteo.com", W - M, 38, { size: 8.2, color: C.tan, align: "r" });
  let y = 78;

  const hot = D.reduce((a, b) => (b.tmax > a.tmax ? b : a)), hum = D.reduce((a, b) => (b.rhAvg > a.rhAvg ? b : a));
  const wet = D.reduce((a, b) => ((b.rain ?? -1) > (a.rain ?? -1) ? b : a));
  const avgHigh = D.reduce((s, x) => s + x.tmax, 0) / D.length, avgLow = D.reduce((s, x) => s + x.tmin, 0) / D.length;
  const cards = [
    ["HOTTEST DAY", `${num(hot.tmax, 1)}°C`, dRow(hot.date)],
    ["WEEK AVERAGE HIGH / LOW", `${num(avgHigh, 1)}° / ${num(avgLow, 1)}°C`, "daily high and low"],
    ["MOST HUMID DAY", `${hum.rhAvg}% RH`, `${dRow(hum.date)}  ·  up to ${hum.rhMax}%`],
    ["HIGHEST RAIN CHANCE", wet.rain === null ? "–" : `${wet.rain}%`, wet.rain === null ? "not available" : dRow(wet.date)],
  ];
  const gap = 10, cw = (CW - 3 * gap) / 4;
  cards.forEach((c, i) => {
    const cx = M + i * (cw + gap);
    g.box(cx, y, cw, 62);
    g.rect(cx, y, cw, 3, [ORANGE, C.tan, SKY, SKY][i]);
    g.text(c[0], cx + 10, y + 13, { f: "b", size: 6.6, color: C.tanDark });
    g.text(c[1], cx + 10, y + 27, { f: "b", size: 13.5 });
    g.text(c[2], cx + 10, y + 47, { size: 7.2, color: C.muted });
  });
  y += 62 + 22;

  g.text("DAY BY DAY", M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 14;
  const cols = [
    { t: "Day", w: 92 }, { t: "Conditions", w: 100 }, { t: "High", w: 54, a: "r" }, { t: "Low", w: 54, a: "r" },
    { t: "Humidity avg", w: 72, a: "r" }, { t: "Humidity range", w: 80, a: "r" }, { t: "Rain chance", w: 63, a: "r" },
  ];
  const rows = D.map((x, i) => ({ v: [
    { t: (i === 0 ? "Today  " : "") + dRow(x.date), f: i === 0 ? "b" : "r" }, safeText(x.label) || "–",
    { t: `${num(x.tmax, 1)}°C`, color: x.tmax >= 34 ? C.bad : C.ink }, `${num(x.tmin, 1)}°C`,
    { t: `${x.rhAvg}%`, color: x.rhAvg >= 85 ? C.bad : C.ink }, `${x.rhMin}% - ${x.rhMax}%`,
    { t: x.rain === null ? "–" : `${x.rain}%`, color: x.rain !== null && x.rain >= 60 ? C.bad : C.ink },
  ] }));
  y = table(g, M, y, cols, rows, { rh: 20, size: 8.8 });
  g.text("Red marks a high of 34°C or more, average humidity of 85% or more, or a rain chance of 60% or more.", M, y + 6, { size: 7.2, color: C.muted });
  y += 30;

  const cw2 = (CW - 18) / 2, ch = 138;
  const chart = (x, title, sub, items, o) => {
    g.rect(x, y + 1, 3, 12, o.color);
    g.text(title, x + 9, y + 2.5, { f: "b", size: 8.6 });
    g.text(sub, x + cw2, y + 3, { size: 7.4, color: C.muted, align: "r" });
    g.line(x, y + 18, x + cw2, y + 18, C.line, 0.8);
    bars(g, x, y + 24, cw2, ch - 24, items, o);
  };
  const lab = (x) => fmt(x.date, { weekday: "short" });
  chart(M, "TEMPERATURE", "orange = high, grey = low (°C)", D.map((x, i) => ({ label: lab(x), v: x.tmax, v2: x.tmin, color: ORANGE, cur: i === 0 })), { color: ORANGE, fmtV: (v) => Math.round(v) + "°" });
  chart(M + cw2 + 18, "RELATIVE HUMIDITY", "daily average (%)", D.map((x, i) => ({ label: lab(x), v: x.rhAvg, color: SKY, cur: i === 0 })), { color: SKY, fmtV: (v) => Math.round(v) + "%" });
  y += ch + 22;

  g.text("WHAT THIS MEANS", M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 14;
  const notes = [...weatherFacts(w), "Hot, humid days usually raise air-conditioning demand and condensation risk. Compare these days with the electricity trend."];
  const lines = notes.map((t) => wrap(g, safeText(t), CW - 34, 8.8));
  const hh = lines.reduce((a, l) => a + l.length * 12.5 + 5, 0) + 16;
  g.box(M, y, CW, hh, { fill: C.card });
  let ly = y + 11;
  notes.forEach((_, i) => {
    g.dot(M + 15, ly + 4, 2.6, C.tan);
    lines[i].forEach((t, k) => g.text(t, M + 26, ly + k * 12.5, { size: 8.8 }));
    ly += lines[i].length * 12.5 + 5;
  });
  g.text("Forecasts change from day to day. Weather data by Open-Meteo.com (CC BY 4.0).", M, y + hh + 10, { size: 7.2, color: C.muted });
}

function indoorSection(g, r, s) {
  g.newPage();
  const B = s.building_last_30_days, B7 = s.building_last_7_days;
  g.rect(0, 0, W, 58, C.espresso); g.rect(0, 0, 7, 58, C.tan); g.rect(0, 58, W, 2.5, C.tan);
  g.spaced("INDOOR CONDITIONS", M, 17, { size: 17, sp: 2.4 });
  g.text("Temperature, humidity and AC status  ·  Condensation Monitor", M, 40, { size: 8.8, color: C.tan });
  g.text(`${dShort(s.period.from)} to ${dShort(s.period.to)}`, W - M, 22, { f: "b", size: 9.5, color: C.cream, align: "r" });
  g.text(`${s.locations_with_readings} locations  ·  ${B.readings} readings`, W - M, 38, { size: 8.2, color: C.tan, align: "r" });
  let y = 78;

  const cards = [
    ["AVERAGE HUMIDITY", `${B.avg_rh_pct}% RH`, B7 ? `last 7 days: ${B7.avg_rh_pct}%` : `last ${s.period.days} days`],
    ["ABOVE 70% RH", `${B.pct_rh_above_70}%`, `of readings  ·  max ${B.max_rh_pct}%`],
    ["DEW POINT MARGIN", `${s.locations_at_high_risk_now} high  ·  ${s.locations_on_watch_now} watch`, "locations, latest reading"],
    ["AC NOT OPERATING", String(s.ac_units_not_operating_count), "units, latest reading"],
  ];
  const gap = 10, cw = (CW - 3 * gap) / 4;
  cards.forEach((c, i) => {
    const cx = M + i * (cw + gap), bad = (i === 2 && s.locations_at_high_risk_now > 0) || (i === 3 && s.ac_units_not_operating_count > 0);
    g.box(cx, y, cw, 62);
    g.rect(cx, y, cw, 3, [SKY, ORANGE, C.tan, bad ? C.bad : C.ok][i]);
    g.text(c[0], cx + 10, y + 13, { f: "b", size: 6.6, color: C.tanDark });
    g.text(c[1], cx + 10, y + 27, { f: "b", size: i === 2 ? 10.5 : 13.5, color: bad ? C.bad : C.ink });
    g.text(c[2], cx + 10, y + 47, { size: 7.2, color: C.muted });
  });
  y += 62 + 20;

  g.text(`HUMIDEST LOCATIONS  ·  LAST ${s.period.days} DAYS`, M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 14;
  const cols = [
    { t: "Location", w: 171 }, { t: "Readings", w: 52, a: "r" }, { t: "Avg temp", w: 56, a: "r" }, { t: "Avg RH", w: 52, a: "r" },
    { t: "Max RH", w: 52, a: "r" }, { t: "RH > 70%", w: 56, a: "r" }, { t: "Tightest margin", w: 76, a: "r" },
  ];
  const rows = s.highest_humidity_locations.slice(0, 8).map((x) => ({ v: [
    safeText(x.location).slice(0, 34), String(x.readings), `${num(x.avg_temp_c, 1)}°C`,
    { t: `${num(x.avg_rh_pct, 1)}%`, color: x.avg_rh_pct >= 70 ? C.bad : C.ink }, `${num(x.max_rh_pct, 1)}%`,
    { t: `${x.pct_rh_above_70}%`, color: x.pct_rh_above_70 >= 75 ? C.bad : C.ink },
    { t: `${num(x.tightest_margin_c, 1)}°C`, color: x.tightest_margin_c < 1 ? C.bad : x.tightest_margin_c < 3 ? C.warn : C.ink },
  ] }));
  y = table(g, M, y, cols, rows, { rh: 18, size: 8.4 });
  g.text("Margin = surface (or air) temperature minus dew point. Red: under 1°C, amber: under 3°C. RH over 70% is shown in red.", M, y + 6, { size: 7.2, color: C.muted });
  y += 26;

  g.text("AC UNITS NOT OPERATING  ·  LATEST READING", M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 14;
  if (!s.ac_units_not_operating.length) {
    g.box(M, y, CW, 26, { fill: C.card });
    g.dot(M + 14, y + 13, 3, C.ok);
    g.text("All reported AC units were operating at the latest reading.", M + 26, y + 9, { size: 8.8 });
    y += 26 + 18;
  } else {
    const ac = s.ac_units_not_operating.slice(0, 6);
    const c2 = [
      { t: "Location", w: 150 }, { t: "AC tag", w: 90 }, { t: "Status", w: 120 }, { t: "Since", w: 55, a: "r" },
      { t: "Last read", w: 55, a: "r" }, { t: "RH", w: 45, a: "r" },
    ];
    const r2 = ac.map((x) => ({ v: [
      safeText(x.location).slice(0, 30), safeText(x.ac_tag).slice(0, 18), { t: safeText(x.status), color: C.bad, f: "b" },
      dShort(x.since), dShort(x.last_reading), `${num(x.latest_rh_pct, 1)}%`,
    ] }));
    y = table(g, M, y, c2, r2, { rh: 18, size: 8.4 }) + 18;
  }

  const tr = s.daily_building_trend_14d;
  if (tr.length >= 3) {
    g.rect(M, y + 1, 3, 12, SKY);
    g.text("BUILDING AVERAGE HUMIDITY BY DAY", M + 9, y + 2.5, { f: "b", size: 8.6 });
    g.text("daily average of all readings (%)", W - M, y + 3, { size: 7.4, color: C.muted, align: "r" });
    g.line(M, y + 18, W - M, y + 18, C.line, 0.8);
    const ch = 104;
    bars(g, M, y + 24, CW, ch - 24, tr.map((d, i) => ({ label: dShort(d.date).replace(/ .*/, ""), v: d.avg_rh_pct, color: SKY, cur: i === tr.length - 1 })), { color: SKY, fmtV: (v) => Math.round(v) + "%" });
    y += ch + 14;
  }

  const notes = [...indoorFacts(s), "Readings are logged by technicians at set times, so treat these figures as indicators, not continuous measurements."];
  const lines = notes.map((t) => wrap(g, safeText(t), CW - 34, 8.4));
  const hh = lines.reduce((a, l) => a + l.length * 12 + 4, 0) + 14;
  g.text("WHAT THIS MEANS", M, y, { f: "b", size: 8.4, color: C.tanDark });
  y += 13;
  g.box(M, y, CW, hh, { fill: C.card });
  let ly = y + 9;
  notes.forEach((_, i) => {
    g.dot(M + 15, ly + 4, 2.4, C.tan);
    lines[i].forEach((t, k) => g.text(t, M + 26, ly + k * 12, { size: 8.4 }));
    ly += lines[i].length * 12 + 4;
  });
  g.text("Source: Condensation Monitor. Dew point by the Magnus formula.", M, y + hh + 9, { size: 7.2, color: C.muted });
}

function aiSection(g, r, ai) {
  const TAG = { high: ["HIGH", C.bad], medium: ["MEDIUM", C.warn], low: ["LOW", C.ok] };
  let y = 0, cont = false;
  const head = () => {
    g.newPage();
    g.rect(0, 0, W, 58, C.espresso); g.rect(0, 0, 7, 58, C.tan); g.rect(0, 58, W, 2.5, C.tan);
    g.spaced(cont ? "ANALYSIS (CONTINUED)" : "ANALYSIS", M, 17, { size: 17, sp: 2.4 });
    g.text(/energy[- ]saving/i.test(ai?.text || "") ? "Consumption trend, recommendations and weather-based energy savings" : "Consumption trend and recommendations", M, 40, { size: 8.8, color: C.tan });
    g.text(r.dateLabel, W - M, 22, { f: "b", size: 9.5, color: C.cream, align: "r" });
    g.text(ai?.provider ? `Written by ${ai.provider}` : "Analysis", W - M, 38, { size: 8.2, color: C.tan, align: "r" });
    y = 78; cont = true;
  };
  // soft backgrounds for the priority highlight: red = high, yellow = medium, green = low
  const TINT = { high: hex("#fbe3dd"), medium: hex("#fdf0c4"), low: hex("#def1e4") };
  head();
  if (!ai?.text) {
    g.box(M, y, CW, 70, { fill: C.card });
    g.text("The AI analysis was not available for this report.", M + 16, y + 16, { f: "b", size: 10.5 });
    wrap(g, ai?.note || "AI is not set up for this site.", CW - 32, 9).forEach((t, i) => g.text(t, M + 16, y + 36 + i * 13, { size: 9, color: C.muted }));
    return;
  }
  const bottom = H - 56, size = 9.4, lh = 13.6;
  const need = (h) => { if (y + h > bottom) head(); };
  for (const b of parseAi(ai.text)) {
    if (b.k === "h") {
      need(40); y += 8;
      g.text(b.t.toUpperCase(), M, y, { f: "b", size: 8.6, color: C.tanDark });
      g.line(M, y + 15, M + CW, y + 15, C.line, 0.8); g.rect(M, y + 14, 36, 1.8, C.tan);
      y += 24; continue;
    }
    const indent = b.k === "li" ? (b.tag ? 62 : 18) : 0, x0 = M + indent;
    const lines = wrapRuns(g, b.runs, CW - indent - 4, size);
    need(lines.length * lh + 6);
    if (b.k === "li") {
      if (b.tag) {
        const [lbl, col] = TAG[b.tag], bh = lines.length * lh + 6;
        g.rect(M - 6, y - 5, CW + 12, bh, TINT[b.tag]);
        g.rect(M - 6, y - 5, 3.5, bh, col);
        g.text(`${b.n}.`, M, y, { f: "b", size, color: C.muted });
        g.rect(M + 14, y - 1.5, 42, 13, col);
        g.text(lbl, M + 35, y + 1.2, { f: "b", size: 6.6, color: hex("#ffffff"), align: "c" });
      } else if (b.n) g.text(`${b.n}.`, M, y, { f: "b", size, color: C.muted });
      else g.dot(M + 5, y + 5.4, 1.9, C.tan);
    }
    lines.forEach((ln, i) => {
      let x = x0;
      for (const t of ln) { g.text(t.word, x, y + i * lh, { f: t.f, size }); x += t.ww + g.width(" ", "r", size); }
    });
    y += lines.length * lh + (b.k === "li" ? (b.tag ? 9 : 4) : 6);
  }
  need(34); y += 10;
  g.line(M, y, M + CW, y, C.line, 0.7);
  wrap(g, `${ai.provider ? `Written by ${ai.provider} from` : "AI-written from"} the figures in this report. It can make mistakes, so check key numbers before acting on its advice.`, CW, 7.6).forEach((t, i) => g.text(t, M, y + 7 + i * 10, { size: 7.6, color: C.muted }));
}

export async function buildPdf(r, { readings, budgets, ai, weather, indoor }) {
  const A = aggregate(readings || [], budgets || {}, r.today);
  const g = await kit();
  coverPage(g, r, A);
  if (ai) aiSection(g, r, ai);
  UT.forEach((u, i) => utilityPage(g, r, u, A[u.u], r.utilities[i]));
  if (indoor?.building_last_30_days) indoorSection(g, r, indoor);
  if (weather?.days?.length) weatherSection(g, r, weather);
  footer(g, r, g.pages.length);
  g.doc.setTitle(`Aurelia Utility Report — ${r.dateLabel}`);
  g.doc.setAuthor("Aurelia Utility Tracker");
  g.doc.setSubject("Daily, weekly and monthly consumption and cost");
  g.doc.setCreator("Aurelia Utility Tracker");
  return await g.doc.save();
}

export const pdfName = (r) => `Aurelia-Utility-Report-${r.today}.pdf`;
