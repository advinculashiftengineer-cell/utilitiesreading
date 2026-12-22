// Builds the AI prompt for a report on the server (same wording as the dashboard's AI tab) and asks Gemini / Groq for it.
import { aggregate } from "./pdf.mjs";
import { runProviders } from "./aiCore.mjs";
import { env } from "./auth.mjs";

export const aiConfigured = () => !!(env("GEMINI_API_KEY") || env("GROQ_API_KEY"));

const HEAD = "You are a utilities analyst helping the manager of Aurelia, a single building in the Philippines. Below is a JSON summary of this month's utility readings (electricity, water, LPG) compared with last month, plus consumption trends (last 6 months, last 6 weeks, last 7 days), in Philippine pesos. Water may include residential consumption (already deducted from common-area use) and a breakdown by submeter.\n\nScope notes (always apply): (1) Electricity consumption is for the common area only, not the residential units, so judge electricity as common-area use and do not describe it as whole-building or resident use. (2) LPG is paid directly by the residents, not by the administration, so there is no LPG budget: never mention, suggest or judge an LPG budget, and treat LPG as a consumption and cost figure to watch only.\n\nRules: use only the numbers in the JSON. Never invent readings, prices or causes; present causes as possibilities to check. If a comparison has no data, say so briefly. Plain language, written for a building manager.\n\nAir-conditioning context (always apply): the building is cooled by Daikin VRV (variable refrigerant volume) systems, Daikin multi-split units and Daikin split-type units. Whenever you discuss electricity, causes or savings, emphasize this: tie your points to these systems (for example setpoints, cooling hours and scheduling, filter and coil cleaning, refrigerant and airflow checks, indoor and outdoor unit operation, inverter part-load operation, and heat-load or humidity effects), and say which system type (VRV, multi-split or split type) each action applies to. The JSON has no data per unit, so never invent unit counts, capacities, runtimes, model numbers or electricity shares for the air-conditioning; where the JSON cannot show it, say it is something to check (for example by sub-metering or reading the VRV controller logs).\n\nBuilding profile (always apply, and use only these facts): (1) VRV air-conditioning (Daikin VRV, plus multi-split and split-type units). (2) Six passenger elevators rated 5 m/s: high-speed lifts, so lift traffic, idle and standby modes, regenerative drives, lift-car lighting and ventilation, and machine-room cooling matter for electricity. (3) VFDs on the water and sewage pumps: link water use to pump energy, and consider setpoint pressure, pump staging and sequencing, minimum frequency, tank levels, leaks that keep pumps running, and sewage pump cycling. (4) A glass perimeter: large solar and heat gain, so the cooling load follows sun, time of day and weather; consider glazing and blinds, solar-facing zones, and humidity or condensation near the glass. (5) A storm water drain collector (a sump or collector with its own drainage): its pumping runs with rainfall, so link wet-weather days from the forecast, if one is given, to pump run time, high-level alarms, float or level switch checks, and clogging or silt that raises run hours; do not assume it is part of the water or sewage readings unless the JSON shows it. Tie each recommendation to the relevant item above and name it. Do not invent other equipment, ratings, counts or electricity shares; the JSON has no per-item data, so say what to check (for example sub-metering, VRV controller logs, VFD or BMS trends).\n\nWater is charged to the administration for the common area only: the units' (residential) consumption is deducted each month and is not charged to the administration. The water usage and cost in the JSON are already common-area figures; billed_total_m3_this_month and residential_m3_this_month are given for reference. Judge water against the budget on the common-area figures, and do not treat the units' water as a saving or a cause.\n\n";
const FORMAT = "Keep it under 520 words and use exactly this format:\n## Summary\n2-3 sentences.\n## Consumption trend\nOne bullet per utility: is use rising, falling or flat across the last 6 months and 6 weeks, with the key numbers, the peak period, and how it compares with budget. For water, mention the submeters that use the most.\n## Air-conditioning (Daikin VRV, multi-split and split type)\n2-3 bullets on what the electricity figures suggest about the Daikin VRV, multi-split and split-type systems, and what to check or adjust, each saying which system type it applies to.\n## Building systems (elevators, pumps, storm drain and glass perimeter)\n2-4 bullets linking the figures to the six 5 m/s passenger elevators, the VFD-driven water and sewage pumps, the storm water drain collector, and the glass perimeter heat gain, each saying what to check or adjust.\n## Possible causes\n2-4 hedged bullets.\n## Recommendations\nA numbered list of 3-6 actions, most valuable first. Start each with a priority tag [High], [Medium] or [Low] and the utility, then a specific action a building engineer can take (checks, scheduling, metering, leak or load surveys, tariff or budget steps). Give a peso estimate only where it can be computed from the JSON, and mark general good practice as such.";
const r2 = (x) => (x == null ? null : +Number(x).toFixed(2));

export function buildAiPrompt(r, { readings, budgets }) {
  const A = aggregate(readings || [], budgets || {}, r.today);
  const hasOcc = r.occupancy?.cur > 0;
  const utilities = r.utilities.map((x) => {
    const a = A[x.u];
    return {
      utility: x.name, unit: x.unit,
      days_compared: x.partial ? `days 1-${x.elapsed}` : "full month",
      this_month: { usage: r2(x.mtd.c), cost: r2(x.mtd.cost), avg_rate: x.mtd.c ? r2(x.mtd.cost / x.mtd.c) : null, entries: x.mtd.n },
      last_month_same_days: { usage: r2(x.prv.c), cost: r2(x.prv.cost), avg_rate: x.prv.c ? r2(x.prv.cost / x.prv.c) : null, entries: x.prv.n },
      change_pct: { usage: r2(x.dU), cost: r2(x.dC) },
      projected_month_cost: x.partial && x.mtd.n ? r2(x.proj) : null,
      last_month_full_cost: r2(x.prvFull.cost),
      monthly_budget: x.u === "lpg" ? null : x.budget || null,
      budget_used_pct: r2(x.pctUsed),
      ...(hasOcc
        ? {
            use_per_occupancy_point: x.occ
              ? { this_month: r2(x.occ.perCur), last_month_same_days: r2(x.occ.perPrv), change_pct: r2(x.occ.dI), expected_usage_at_this_occupancy: r2(x.occ.expected), actual_minus_expected: r2(x.occ.diff) }
              : null,
          }
        : {}),
      trend: {
        monthly_last_6: a.monthly.map((m) => ({ month: m.m, usage: r2(m.c), cost: r2(m.cost), entries: m.n, budget: m.budget || null, in_progress: m.partial })),
        weekly_last_6: a.weekly.map((w) => ({ week_start: w.s, usage: r2(w.c), cost: r2(w.cost), in_progress: w.partial })),
        daily_last_7: a.daily.map((d) => ({ date: d.d, usage: r2(d.c), cost: r2(d.cost) })),
      },
      ...(x.u === "water"
        ? {
            usage_basis: `common area only: the units' water is deducted from the bill and is not charged to the administration (deducted this month: ${x.basis === "sub" ? "the submeter readings" : "the residential consumption entered for the month"})`,
            deducted_m3_this_month: x.ded || null,
            billed_total_m3_this_month: x.gross ?? null,
            residential_m3_this_month: x.res || null,
            by_submeter_this_month: a.meters?.length ? a.meters.map((m) => ({ meter: m.name, location: m.loc || "", usage_m3: r2(m.m.c), cost: r2(m.m.cost) })) : null,
          }
        : {}),
    };
  });
  const ctx = JSON.stringify({
    property: "Aurelia (a single building in the Philippines)", currency: "PHP (\u20b1)", month: r.month,
    note: "last_month_same_days covers the same days of the month as this_month. projected_month_cost extrapolates the month-to-date pace.",
    utilities, rule_based_flags: r.alerts.map((a) => a.t),
    ...(hasOcc ? { occupancy_pct: { this_month: r.occupancy.cur, last_month: r.occupancy.prev, recent_months: r.occupancy.history } } : {}),
    ...(r.indoor?.building_last_30_days ? { indoor_conditions: r.indoor } : {}),
    ...(r.weather?.days?.length ? { weather_forecast_7d: { place: r.weather.place, days: r.weather.days.map((d) => ({ date: d.date, high_c: d.tmax, low_c: d.tmin, humidity_avg_pct: d.rhAvg, rain_chance_pct: d.rain, conditions: d.label })) } } : {}),
  });
  const hasWx = !!r.weather?.days?.length;
  const WX = hasWx
    ? "\nAfter the Recommendations section add one more section:\n## Energy savings this week\nA numbered list of 3-4 actions, each starting with [High], [Medium] or [Low], that use weather_forecast_7d (name the actual days, highs, humidity and rain chances) to cut electricity use: for example cooling set-points, chiller or AHU run hours and start/stop times on the hottest and most humid days, pre-cooling, dehumidification instead of overcooling, lighting and fresh-air settings on cooler or rainy days, and which days to avoid scheduling heavy loads. Tie each action to this month's electricity figures where possible. Give a peso saving only if it can be computed from the JSON, otherwise say it is an estimate to verify; never invent weather or consumption figures. Because of this extra section the limit is 520 words instead of 380."
    : "";
  const hasIn = !!r.indoor?.building_last_30_days;
  const IN = hasIn
    ? "\n\nIndoor conditions: indoor_conditions comes from the building's Condensation Monitor (technician readings of temperature and relative humidity per location, the dew point margin, and the status of each AC unit by its tag). Use it in the Air-conditioning section, the Building systems section and the Recommendations: cite specific locations and AC tags exactly as given (do not assume the type of system behind a tag); compare indoor RH with weather_forecast_7d humidity when a forecast is present; link high RH or small dew point margins to the glass perimeter, the VRV and other AC operation, and to AC units that were out of service while RH was high. In a humid climate almost every reading is above the 60% guideline, so focus on the 70% line, the dew point margin and the locations that stand out. The readings are manual samples, so call patterns indicators, not proof. Never invent readings, locations or AC tags."
    : "";
  const OCC = hasOcc
    ? "\n\nOccupancy: occupancy_pct is the share of the building occupied, entered by hand each month. Always read consumption against it: for each utility use use_per_occupancy_point (usage per occupancy point, and the usage expected at this month's occupancy). Say clearly whether a rise or fall in use is explained by occupancy or is a real change in efficiency (for example, use up 12% while occupancy is up 14% is an efficiency gain, while use up 12% with flat occupancy is not), and put this in the Summary and Consumption trend. For electricity relate it to the Daikin VRV / split-type cooling load, the elevators and the pumps; for water relate it to occupancy-driven demand on the VFD pumps and to residential use; for LPG relate it to cooking and hot-water demand. If last month's occupancy is missing, say the comparison cannot be made rather than guessing. Do not invent occupancy figures, and treat the percentage as a rough guide."
    : "";
  let fmt = hasWx ? FORMAT.replace("under 520 words", "under 660 words") : FORMAT;
  if (hasIn) fmt = fmt.replace(/under (\d+) words/, (_, n) => "under " + (+n + 70) + " words");
  if (hasOcc) fmt = fmt.replace(/under (\d+) words/, (_, n) => "under " + (+n + 50) + " words");
  return HEAD + fmt + WX + IN + OCC + "\n\nJSON:\n" + ctx;
}

// Extra context for the dashboard's AI tab (the browser builds the prompt; the server adds this part).
export function extraContext(indoor, weather) {
  const parts = {};
  if (indoor?.building_last_30_days) parts.indoor_conditions = indoor;
  if (weather?.days?.length) parts.weather_forecast_7d = { place: weather.place, days: weather.days.map((d) => ({ date: d.date, high_c: d.tmax, low_c: d.tmin, humidity_avg_pct: d.rhAvg, rain_chance_pct: d.rain, conditions: d.label })) };
  if (!Object.keys(parts).length) return "";
  return "\n\nAdditional context (JSON) from the building's Condensation Monitor (technician readings of indoor temperature, RH, dew point margin and AC unit status by tag) and the 7-day Taguig City (BGC) forecast. Use it where it helps: cite specific locations and AC tags exactly as given (do not assume the system type behind a tag), compare indoor RH with the forecast humidity, link high RH or small dew point margins to the glass perimeter and the VRV and other AC operation, and to AC units that were out of service. In a humid climate almost every reading is above the 60% guideline, so focus on the 70% line and the dew point margin. The readings are manual samples: patterns are indicators, not proof. Never invent readings, locations, tags or weather.\n" + JSON.stringify(parts);
}

// Returns {text, provider} | {note}. Never throws: a report must still go out when the AI is down.
export async function aiFor(r, src) {
  if (r.empty) return { note: "There are no readings yet, so there is nothing to analyse." };
  if (!aiConfigured()) return { note: "AI is not set up on this site. Add GEMINI_API_KEY (free) or GROQ_API_KEY in Netlify to turn it on." };
  try {
    return await runProviders(buildAiPrompt(r, src), { geminiMs: 180_000, groqMs: 120_000 });
  } catch (e) {
    return { note: e?.userMessage || "The AI service didn't answer." };
  }
}
