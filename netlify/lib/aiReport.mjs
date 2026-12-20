// Builds the AI prompt for a report on the server (same wording as the dashboard's AI tab) and asks Gemini / Groq for it.
import { aggregate } from "./pdf.mjs";
import { runProviders } from "./aiCore.mjs";
import { env } from "./auth.mjs";

export const aiConfigured = () => !!(env("GEMINI_API_KEY") || env("GROQ_API_KEY"));

const HEAD = "You are a utilities analyst helping the manager of Aurelia, a single building in the Philippines. Below is a JSON summary of this month's utility readings (electricity, water, LPG) compared with last month, plus consumption trends (last 6 months, last 6 weeks, last 7 days), in Philippine pesos. Water may include residential consumption (already deducted from common-area use) and a breakdown by submeter.\n\nRules: use only the numbers in the JSON. Never invent readings, prices or causes; present causes as possibilities to check. If a comparison has no data, say so briefly. Plain language, written for a building manager.\n\n";
const FORMAT = "Keep it under 380 words and use exactly this format:\n## Summary\n2-3 sentences.\n## Consumption trend\nOne bullet per utility: is use rising, falling or flat across the last 6 months and 6 weeks, with the key numbers, the peak period, and how it compares with budget. For water, mention the submeters that use the most.\n## Possible causes\n2-4 hedged bullets.\n## Recommendations\nA numbered list of 3-6 actions, most valuable first. Start each with a priority tag [High], [Medium] or [Low] and the utility, then a specific action a building engineer can take (checks, scheduling, metering, leak or load surveys, tariff or budget steps). Give a peso estimate only where it can be computed from the JSON, and mark general good practice as such.";
const r2 = (x) => (x == null ? null : +Number(x).toFixed(2));

export function buildAiPrompt(r, { readings, budgets }) {
  const A = aggregate(readings || [], budgets || {}, r.today);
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
      monthly_budget: x.budget || null,
      budget_used_pct: r2(x.pctUsed),
      trend: {
        monthly_last_6: a.monthly.map((m) => ({ month: m.m, usage: r2(m.c), cost: r2(m.cost), entries: m.n, budget: m.budget || null, in_progress: m.partial })),
        weekly_last_6: a.weekly.map((w) => ({ week_start: w.s, usage: r2(w.c), cost: r2(w.cost), in_progress: w.partial })),
        daily_last_7: a.daily.map((d) => ({ date: d.d, usage: r2(d.c), cost: r2(d.cost) })),
      },
      ...(x.u === "water"
        ? {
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
    ...(r.weather?.days?.length ? { weather_forecast_7d: { place: r.weather.place, days: r.weather.days.map((d) => ({ date: d.date, high_c: d.tmax, low_c: d.tmin, humidity_avg_pct: d.rhAvg, rain_chance_pct: d.rain, conditions: d.label })) } } : {}),
  });
  const hasWx = !!r.weather?.days?.length;
  const WX = hasWx
    ? "\nAfter the Recommendations section add one more section:\n## Energy savings this week\nA numbered list of 3-4 actions, each starting with [High], [Medium] or [Low], that use weather_forecast_7d (name the actual days, highs, humidity and rain chances) to cut electricity use: for example cooling set-points, chiller or AHU run hours and start/stop times on the hottest and most humid days, pre-cooling, dehumidification instead of overcooling, lighting and fresh-air settings on cooler or rainy days, and which days to avoid scheduling heavy loads. Tie each action to this month's electricity figures where possible. Give a peso saving only if it can be computed from the JSON, otherwise say it is an estimate to verify; never invent weather or consumption figures. Because of this extra section the limit is 520 words instead of 380."
    : "";
  const fmt = hasWx ? FORMAT.replace("under 380 words", "under 520 words") : FORMAT;
  return HEAD + fmt + WX + "\n\nJSON:\n" + ctx;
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
