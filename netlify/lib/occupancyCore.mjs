// Monthly occupancy (% of the building occupied), entered by hand in the dashboard and stored as { "YYYY-MM": pct }.
// Pure helpers, shared by the data function, the report, the PDF and the AI prompt.
export const RE_MONTH = /^\d{4}-\d{2}$/;
export const validOcc = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100;

// Returns a new map with month m set to v (rounded to 0.1), or removed when v is null / not a valid percentage.
export function setOcc(o, m, v) {
  const n = { ...(o && typeof o === "object" ? o : {}) };
  if (validOcc(v)) n[m] = Math.round(v * 10) / 10;
  else delete n[m];
  return n;
}

// Keeps only valid month -> percentage pairs (used for imports and when reading stored data).
export function cleanOccMap(o) {
  const out = {};
  if (o && typeof o === "object")
    for (const [m, v] of Object.entries(o)) if (RE_MONTH.test(m) && validOcc(+v)) out[m] = Math.round(+v * 10) / 10;
  return out;
}

const pct = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);

// Use per occupancy point: this month vs the same days last month, and what use "should" be at this occupancy.
// curUse / prvUse are the usage figures being compared (same days); oc / op the two months' occupancy %.
export function occAdjust(curUse, prvUse, oc, op) {
  if (!(oc > 0) || !(op > 0) || !(prvUse > 0) || !(curUse >= 0)) return null;
  const perCur = curUse / oc, perPrv = prvUse / op;
  const expected = prvUse * (oc / op);
  return { perCur, perPrv, dI: pct(perCur, perPrv), expected, diff: curUse - expected, dOcc: oc - op };
}

// The last n months up to and including m that have an entry, oldest first.
export function occHistory(occ, m, n = 6) {
  return Object.keys(cleanOccMap(occ)).filter((k) => k <= m).sort().slice(-n).map((k) => ({ month: k, pct: occ[k] }));
}

// Plain-language sentences about occupancy for a built report (r.occupancy + r.utilities[].occ).
export function occupancyFacts(r) {
  const o = r?.occupancy;
  if (!o || !(o.cur > 0)) return [];
  const out = [];
  out.push(
    o.prev > 0
      ? `Occupancy is ${o.cur}% in ${r.monthLabel} against ${o.prev}% in ${r.prevLabel} (${o.cur >= o.prev ? "+" : "-"}${Math.abs(+(o.cur - o.prev).toFixed(1))} points).`
      : `Occupancy is ${o.cur}% in ${r.monthLabel}. No occupancy was entered for ${r.prevLabel}, so use per occupancy point can't be compared yet.`
  );
  for (const x of r.utilities) {
    const a = x.occ;
    if (!a || a.dI === null) continue;
    out.push(
      `${x.name}: ${a.dI >= 0 ? "up" : "down"} ${Math.abs(+a.dI.toFixed(1))}% per occupancy point (about ${a.expected.toFixed(1)} ${x.unit} expected at this occupancy, actual ${x.mtd.c.toFixed(1)} ${x.unit}).`
    );
  }
  return out;
}
