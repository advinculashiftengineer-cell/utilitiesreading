// Pure helpers (no Node-only imports, so the PDF builder can also run in a browser).
// 7-day forecast (temperature, relative humidity, rain chance) for the building's area.
// Free data from Open-Meteo (https://open-meteo.com, CC BY 4.0), no API key needed.
// Default place: Bonifacio Global City, Taguig, Philippines (beside the Manila American Cemetery). Override with WEATHER_LAT, WEATHER_LON, WEATHER_PLACE; switch off with WEATHER=off.

export const PLACE = { lat: 14.5339, lon: 121.0469, name: "Taguig City (BGC), Philippines" };

// WMO weather codes -> short plain words
export function codeLabel(c) {
  c = Number(c);
  if (c === 0) return "Clear";
  if (c === 1) return "Mostly clear";
  if (c === 2) return "Partly cloudy";
  if (c === 3) return "Overcast";
  if (c === 45 || c === 48) return "Fog";
  if (c >= 51 && c <= 57) return "Drizzle";
  if (c >= 61 && c <= 67) return "Rain";
  if (c >= 80 && c <= 82) return "Rain showers";
  if (c >= 95) return "Thunderstorms";
  return "Mixed";
}

const ok = (v) => typeof v === "number" && isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;

// Pure: turn the Open-Meteo JSON into 7 tidy days. Returns null if the data isn't usable.
export function parseForecast(j, place = PLACE.name) {
  const d = j?.daily, h = j?.hourly;
  if (!d?.time?.length || !h?.time?.length) return null;
  const byDay = {};
  h.time.forEach((t, i) => {
    const day = String(t).slice(0, 10), rh = h.relative_humidity_2m?.[i], tp = h.temperature_2m?.[i];
    if (!ok(rh) && !ok(tp)) return;
    const o = (byDay[day] ||= { rh: [], t: [] });
    if (ok(rh)) o.rh.push(rh);
    if (ok(tp)) o.t.push(tp);
  });
  const days = [];
  d.time.slice(0, 7).forEach((date, i) => {
    const tmax = d.temperature_2m_max?.[i], tmin = d.temperature_2m_min?.[i];
    const hh = byDay[date];
    if (!ok(tmax) || !ok(tmin) || !hh?.rh.length) return;
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const rain = d.precipitation_probability_max?.[i];
    days.push({
      date, tmax: r1(tmax), tmin: r1(tmin), tavg: hh.t.length ? r1(avg(hh.t)) : r1((tmax + tmin) / 2),
      rhAvg: Math.round(avg(hh.rh)), rhMin: Math.round(Math.min(...hh.rh)), rhMax: Math.round(Math.max(...hh.rh)),
      rain: ok(rain) ? Math.round(rain) : null, code: d.weather_code?.[i] ?? null, label: codeLabel(d.weather_code?.[i]),
    });
  });
  return days.length >= 3 ? { place, days, source: "Open-Meteo.com" } : null;
}

const nice = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(d + "T12:00:00Z")).replace(",", "");

// Facts worth printing under the table; computed only from the forecast.
export function weatherFacts(w) {
  if (!w?.days?.length) return [];
  const D = w.days, by = (f, dir) => D.reduce((a, b) => (dir * f(b) > dir * f(a) ? b : a));
  const hot = by((x) => x.tmax, 1), hum = by((x) => x.rhAvg, 1), wet = by((x) => x.rain ?? -1, 1);
  const avgHigh = D.reduce((s, x) => s + x.tmax, 0) / D.length, avgRh = D.reduce((s, x) => s + x.rhAvg, 0) / D.length;
  const f = [`Hottest day: ${nice(hot.date)} at ${hot.tmax}°C. Week average high ${r1(avgHigh)}°C, average humidity ${Math.round(avgRh)}%.`,
    `Most humid day: ${nice(hum.date)}, average ${hum.rhAvg}% (up to ${hum.rhMax}%).`];
  if (wet.rain !== null && wet.rain >= 40) f.push(`Highest chance of rain: ${wet.rain}% on ${nice(wet.date)}.`);
  return f;
}

