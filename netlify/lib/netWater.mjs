// The administration is charged for the common area only: common area = billed water - the units' water.
// For each month the units' water is taken from ONE of two sources (chosen with the "Deduct" switch):
//   "res": the residential consumption entered once a month in m3 (the default), or
//   "sub": the submeters - water readings that carry a submeter name. The readings without a name are then the
//          bill (main meter) and the named readings are deducted from it.
// The deduction is taken off at the month's average rate, so common-area usage and cost are the billed usage and
// cost scaled by `share`. A month using "sub" with no main-meter reading falls back to "res" rules so nothing
// disappears from older data.
export function waterBasis(rows, res, basis) {
  const main = {}, subs = {}, all = {};
  for (const x of rows || []) {
    if (!x || x.u !== "water" || typeof x.d !== "string" || !Number.isFinite(x.c)) continue;
    const m = x.d.slice(0, 7);
    all[m] = (all[m] || 0) + x.c;
    if (x.n) subs[m] = (subs[m] || 0) + x.c;
    else main[m] = (main[m] || 0) + x.c;
  }
  const mode = {}, billed = {}, ded = {}, share = {};
  for (const m of Object.keys(all)) {
    const useSub = basis && basis[m] === "sub" && (main[m] || 0) > 0;
    mode[m] = useSub ? "sub" : "res";
    billed[m] = useSub ? main[m] : all[m];
    ded[m] = useSub ? subs[m] || 0 : res && res[m] > 0 ? res[m] : 0;
    share[m] = ded[m] > 0 && billed[m] > 0 ? Math.max(billed[m] - ded[m], 0) / billed[m] : 1;
  }
  // factor to apply to one water reading's usage and cost (named readings are not part of the bill in "sub" months)
  const k = (x) => {
    const m = x.d.slice(0, 7);
    return mode[m] === "sub" && x.n ? 0 : share[m] ?? 1;
  };
  const raw = (x) => (mode[x.d.slice(0, 7)] === "sub" && x.n ? 0 : 1); // billed only (no deduction)
  return { billed, ded, share, mode, k, raw };
}
export const BASIS_PREFIX = "wbasis-"; // marker reading id: wbasis-<YYYY-MM> (r = 1 means submeters)
// the old name, kept so older callers still work
export const waterShares = (rows, res) => { const w = waterBasis(rows, res, {}); return { billed: w.billed, share: w.share }; };
