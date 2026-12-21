// Fetches the 7-day forecast. Default place: Bonifacio Global City, Taguig, Philippines. Override with WEATHER_LAT, WEATHER_LON,
// WEATHER_PLACE; switch off with WEATHER=off. Free data from Open-Meteo (https://open-meteo.com, CC BY 4.0).
import { env } from "./auth.mjs";
import { PLACE, parseForecast } from "./weatherCore.mjs";
export { PLACE, codeLabel, parseForecast, weatherFacts } from "./weatherCore.mjs";

export async function getWeather() {
  if (env("WEATHER").toLowerCase() === "off") return null;
  const lat = Number(env("WEATHER_LAT")) || PLACE.lat, lon = Number(env("WEATHER_LON")) || PLACE.lon;
  const place = env("WEATHER_PLACE") || PLACE.name;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: "Asia/Manila", forecast_days: "7",
    daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
    hourly: "temperature_2m,relative_humidity_2m",
  });
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return parseForecast(await r.json(), place);
  } catch (e) {
    console.error("weather unavailable:", e?.name === "AbortError" ? "timed out" : e?.message);
    return null;
  } finally {
    clearTimeout(t);
  }
}
