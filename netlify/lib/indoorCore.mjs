// Pure helpers (no Node-only imports) that turn the Condensation Monitor's data file into a short
// summary of indoor temperature, humidity, dew point margin and AC unit status.
// Same maths and limits as the monitor: dew point (Magnus), margin = (surface or air temperature) - dew point,
// High risk under 1 C, Watch under 3 C, RH 60% comfort guideline, 70% problem line.

export const LIMITS = { rhGuide: 60, rhHigh: 70, marginHigh: 1, marginWatch: 3 };
const TZ_MS = 8 * 3600 * 1000; // Asia/Manila (UTC+8, no daylight saving)
const DAY = 86400000;

const ok = (v) => typeof v === "number" && isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const pctOf = (n, d) => (d ? Math.round((n / d) * 100) : null);

export function dewPoint(T, RH) {
  const g = Math.log(Math.min(100, Math.max(1, RH)) / 100) + (17.62 * T) / (243.12 + T);
  return (243.12 * g) / (17.62 - g);
}
export const marginOf = (x) => (ok(x.S) ? x.S : x.T) - dewPoint(x.T, x.RH);

export const dayKey = (t) => new Date(t + TZ_MS).toISOString().slice(0, 10);
const label = (t) => dayKey(t);

// A reading we can trust enough to use (the monitor itself accepts -20..60 C, but an indoor air-conditioned
// area never sits at 40 C: those are test entries or typing slips and are left out and counted).
function usable(x) {
  return x && ok(x.t) && ok(x.T) && ok(x.RH) && x.RH >= 1 && x.RH <= 100 && x.T >= 10 && x.T <= 38;
}

function stats(list) {
  if (!list.length) return null;
  const rh = list.map((x) => x.RH), t = list.map((x) => x.T), m = list.map(marginOf);
  return {
    readings: list.length,
    avg_temp_c: r1(avg(t)), avg_rh_pct: r1(avg(rh)), max_rh_pct: r1(Math.max(...rh)),
    pct_rh_above_60: pctOf(rh.filter((v) => v > LIMITS.rhGuide).length, list.length),
    pct_rh_above_70: pctOf(rh.filter((v) => v > LIMITS.rhHigh).length, list.length),
    pct_margin_under_3c: pctOf(m.filter((v) => v < LIMITS.marginWatch).length, list.length),
    pct_margin_under_1c: pctOf(m.filter((v) => v < LIMITS.marginHigh).length, list.length),
  };
}

// db: {locs:[{id,name}], data:{id:[{t,T,RH,S,by,sh,ac,as}]}}. Returns null when there is nothing recent to report.
export function summarizeIndoor(db, now = Date.now(), { days = 30, recentDays = 7 } = {}) {
  if (!db || !Array.isArray(db.locs) || !db.data) return null;
  const from = now - days * DAY, recentFrom = now - recentDays * DAY;
  const all = [], perLoc = [];
  let excluded = 0, surfaceIgnored = 0;
  for (const l of db.locs) {
    const raw = Array.isArray(db.data[l.id]) ? db.data[l.id] : [];
    const inWin = raw.filter((x) => x && ok(x.t) && x.t >= from && x.t <= now + DAY);
    const good = inWin.filter(usable).map((x) => {
      // A surface temperature under 10 C inside an occupied building is a typing slip (for example 2.3 for 22.3):
      // keep the reading but use the air temperature for its dew point margin.
      if (ok(x.S) && x.S < 10) { surfaceIgnored++; return { ...x, S: null }; }
      return x;
    });
    excluded += inWin.length - good.length;
    if (!good.length) continue;
    good.sort((a, b) => a.t - b.t);
    const name = String(l.name || "").replace(/\s+/g, " ").trim() || "Unnamed location";
    for (const x of good) all.push(x);
    const ms = good.map(marginOf), rh = good.map((x) => x.RH);
    const last = good[good.length - 1];
    perLoc.push({
      name, n: good.length, last, good,
      avgT: r1(avg(good.map((x) => x.T))), avgRH: r1(avg(rh)), maxRH: r1(Math.max(...rh)),
      minMargin: r1(Math.min(...ms)), lastMargin: r1(marginOf(last)),
      over70: pctOf(rh.filter((v) => v > LIMITS.rhHigh).length, good.length),
      under3: ms.filter((v) => v < LIMITS.marginWatch).length,
    });
  }
  if (!all.length) return null;
  all.sort((a, b) => a.t - b.t);

  // AC status: latest reading per location. "since" = first reading of the current unbroken run of that status.
  const acOut = [];
  for (const p of perLoc) {
    const st = p.last.as || "Operating";
    if (st === "Operating") continue;
    let i = p.good.length - 1;
    while (i > 0 && (p.good[i - 1].as || "Operating") === st && (p.good[i - 1].ac || "") === (p.last.ac || "")) i--;
    acOut.push({
      location: p.name, ac_tag: String(p.last.ac || "").trim() || "no tag", status: st,
      since: label(p.good[i].t), last_reading: label(p.last.t), latest_rh_pct: r1(p.last.RH),
      days_since_last_reading: Math.max(0, Math.round((now - p.last.t) / DAY)),
    });
  }
  acOut.sort((a, b) => b.latest_rh_pct - a.latest_rh_pct);

  // building-wide daily trend, last 14 days
  const byDay = {};
  for (const x of all) { if (x.t >= now - 14 * DAY) (byDay[dayKey(x.t)] ||= []).push(x); }
  const trend = Object.keys(byDay).sort().map((d) => ({ date: d, readings: byDay[d].length, avg_temp_c: r1(avg(byDay[d].map((x) => x.T))), avg_rh_pct: r1(avg(byDay[d].map((x) => x.RH))) }));

  const need = (p) => p.n >= 3;
  const row = (p) => ({ location: p.name, readings: p.n, avg_temp_c: p.avgT, avg_rh_pct: p.avgRH, max_rh_pct: p.maxRH, pct_rh_above_70: p.over70, tightest_margin_c: p.minMargin, latest_margin_c: p.lastMargin });
  const humid = perLoc.filter(need).sort((a, b) => b.avgRH - a.avgRH).slice(0, 8).map(row);
  const tight = perLoc.filter(need).sort((a, b) => a.minMargin - b.minMargin).slice(0, 8).map(row);

  const latestMargins = perLoc.map((p) => p.lastMargin);
  const recent = all.filter((x) => x.t >= recentFrom);
  return {
    source: "Condensation Monitor (technician readings)",
    period: { from: label(from), to: label(now), days },
    latest_reading: label(all[all.length - 1].t),
    locations_with_readings: perLoc.length,
    readings_excluded_as_implausible: excluded,
    surface_values_ignored_as_typing_slips: surfaceIgnored,
    limits: { rh_comfort_guideline_pct: LIMITS.rhGuide, rh_problem_line_pct: LIMITS.rhHigh, margin_watch_c: LIMITS.marginWatch, margin_high_risk_c: LIMITS.marginHigh },
    building_last_30_days: stats(all),
    building_last_7_days: stats(recent),
    locations_at_high_risk_now: latestMargins.filter((m) => m < LIMITS.marginHigh).length,
    locations_on_watch_now: latestMargins.filter((m) => m >= LIMITS.marginHigh && m < LIMITS.marginWatch).length,
    ac_units_not_operating: acOut.slice(0, 10),
    ac_units_not_operating_count: acOut.length,
    highest_humidity_locations: humid,
    tightest_dew_point_margin_locations: tight,
    daily_building_trend_14d: trend,
  };
}

// Short plain sentences for the PDF and the email.
export function indoorFacts(s) {
  if (!s) return [];
  const m = s.building_last_30_days, w = s.building_last_7_days, out = [];
  out.push(`Across ${s.locations_with_readings} locations the average humidity was ${m.avg_rh_pct}% over the last ${s.period.days} days${w ? ` (${w.avg_rh_pct}% over the last 7 days)` : ""}; ${m.pct_rh_above_70}% of readings were above ${LIMITS.rhHigh}% RH.`);
  const t = s.tightest_dew_point_margin_locations[0];
  if (t) out.push(`Tightest dew point margin: ${t.location} (${t.tightest_margin_c}°C). ${s.locations_at_high_risk_now} location${s.locations_at_high_risk_now === 1 ? " is" : "s are"} at high risk and ${s.locations_on_watch_now} on watch at the latest reading.`);
  if (s.ac_units_not_operating_count) {
    const a = s.ac_units_not_operating[0];
    out.push(`${s.ac_units_not_operating_count} AC unit${s.ac_units_not_operating_count === 1 ? " is" : "s are"} not operating at the latest reading, for example ${a.ac_tag} (${a.status.toLowerCase()}) at ${a.location}.`);
  } else out.push("All reported AC units were operating at the latest reading.");
  return out;
}
