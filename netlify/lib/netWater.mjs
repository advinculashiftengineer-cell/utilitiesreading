// The administration is charged for the common area only: the units' (residential) water is deducted from the
// billed total. The residential figure is entered once per month in m³; it is taken off at that month's average
// rate, so the common-area usage and cost are the billed usage and cost scaled by this share.
//   share(month) = max(billed - residential, 0) / billed      (1 when no residential figure was entered)
export function waterShares(rows, res) {
  const billed = {};
  for (const x of rows) if (x && x.u === "water" && typeof x.d === "string" && Number.isFinite(x.c)) { const m = x.d.slice(0, 7); billed[m] = (billed[m] || 0) + x.c; }
  const share = {};
  for (const m of Object.keys(billed)) share[m] = res && res[m] > 0 && billed[m] > 0 ? Math.max(billed[m] - res[m], 0) / billed[m] : 1;
  return { billed, share };
}
