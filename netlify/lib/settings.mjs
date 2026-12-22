// Settings saved from the dashboard (stored in Netlify Blobs under "settings").
const RE_EMAIL = /^[^\s@,;<>"]{1,64}@[^\s@,;<>"]{1,200}\.[A-Za-z]{2,}$/;

// Recipients are { name, email }. Accepts an array of {name,email} objects or plain addresses, or a text like
// "a@x.com, b@y.com". Returns up to 10 unique (by address), valid entries with lowercase addresses and tidy names.
const cleanName = (n) => String(n ?? "").replace(/[\u0000-\u001f\u007f<>"@,;]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const asList = (input) =>
  Array.isArray(input) ? input : String(input ?? "").split(/[,;\s]+/).filter(Boolean);
const asEntry = (x) => (x && typeof x === "object" ? { name: cleanName(x.name), email: String(x.email ?? "").trim().toLowerCase() } : { name: "", email: String(x ?? "").trim().toLowerCase() });

export function cleanRecipients(input) {
  const out = [];
  for (const x of asList(input)) {
    const e = asEntry(x);
    if (e.email && e.email.length <= 254 && RE_EMAIL.test(e.email) && !out.some((o) => o.email === e.email)) out.push(e);
  }
  return out.slice(0, 10);
}
// Entries that have something typed but aren't a valid address (so the page can say which one).
export function badRecipients(input) {
  const bad = [];
  for (const x of asList(input)) {
    const e = asEntry(x);
    if (!e.email && !e.name) continue;
    if (!e.email) bad.push(e.name + " (no email address)");
    else if (e.email.length > 254 || !RE_EMAIL.test(e.email)) bad.push(e.email);
  }
  return bad.slice(0, 3);
}
// old name kept for callers that only need plain addresses
export const cleanEmails = (input) => cleanRecipients(input).map((r) => r.email);
export const badEmails = (input) => badRecipients(input);

export async function savedRecipients(s) {
  try {
    const o = await s.get("settings", { type: "json" });
    return cleanRecipients(o?.reportTo || []);
  } catch {
    return [];
  }
}
export async function saveRecipients(s, list) {
  const o = (await s.get("settings", { type: "json" }).catch(() => null)) || {};
  await s.setJSON("settings", { ...o, reportTo: list });
}

// ---------- how often the automatic report is emailed ----------
// mode: "daily" | "weekly" | "monthly" | "off"; weekday 1 (Mon) to 7 (Sun); monthday 1-28 or "last"; hour 0-23 (Philippine time).
export const DEFAULT_FREQ = { mode: "daily", weekday: 1, monthday: 1, hour: 18 };
const MODES = ["daily", "weekly", "monthly", "off"];

export function cleanFreq(f) {
  const o = f && typeof f === "object" ? f : {};
  const mode = MODES.includes(o.mode) ? o.mode : DEFAULT_FREQ.mode;
  const weekday = Number.isInteger(+o.weekday) && +o.weekday >= 1 && +o.weekday <= 7 ? +o.weekday : DEFAULT_FREQ.weekday;
  const monthday = o.monthday === "last" ? "last" : Number.isInteger(+o.monthday) && +o.monthday >= 1 && +o.monthday <= 28 ? +o.monthday : DEFAULT_FREQ.monthday;
  const hour = o.hour !== "" && o.hour !== null && Number.isInteger(+o.hour) && +o.hour >= 0 && +o.hour <= 23 ? +o.hour : DEFAULT_FREQ.hour;
  return { mode, weekday, monthday, hour };
}
export const validFreq = (f) =>
  !!f && typeof f === "object" && MODES.includes(f.mode) &&
  (f.mode !== "weekly" || (Number.isInteger(+f.weekday) && +f.weekday >= 1 && +f.weekday <= 7)) &&
  (f.mode !== "monthly" || f.monthday === "last" || (Number.isInteger(+f.monthday) && +f.monthday >= 1 && +f.monthday <= 28)) &&
  Number.isInteger(+f.hour) && +f.hour >= 0 && +f.hour <= 23;

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ord = (n) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");
export const hourText = (h) => `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`;
export function freqText(f) {
  f = cleanFreq(f);
  if (f.mode === "off") return "Automatic emails are off";
  const when = f.mode === "daily" ? "Every day" : f.mode === "weekly" ? `Every ${DAYS[f.weekday - 1]}` : f.monthday === "last" ? "On the last day of every month" : `On the ${ord(f.monthday)} of every month`;
  return `${when} at ${hourText(f.hour)} Philippine time`;
}
export const freqLabel = (f) => ({ daily: "Daily", weekly: "Weekly", monthly: "Monthly" })[cleanFreq(f).mode] || "";

// now = { hour, weekday (1=Mon..7=Sun), day, lastDay } in the report's time zone
export function dueNow(f, now) {
  f = cleanFreq(f);
  if (f.mode === "off" || now.hour !== f.hour) return false;
  if (f.mode === "daily") return true;
  if (f.mode === "weekly") return now.weekday === f.weekday;
  return now.day === (f.monthday === "last" ? now.lastDay : Math.min(f.monthday, now.lastDay));
}
export function nowIn(zone, d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "2-digit", weekday: "short", day: "numeric", month: "numeric", year: "numeric" }).formatToParts(d).map((x) => [x.type, x.value]));
  const wk = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];
  return { hour: +p.hour % 24, weekday: wk, day: +p.day, lastDay: new Date(Date.UTC(+p.year, +p.month, 0)).getUTCDate() };
}

export async function getSchedule(s) {
  try {
    const o = await s.get("settings", { type: "json" });
    return cleanFreq(o?.freq);
  } catch {
    return { ...DEFAULT_FREQ };
  }
}
export async function saveSchedule(s, freq) {
  const o = (await s.get("settings", { type: "json" }).catch(() => null)) || {};
  await s.setJSON("settings", { ...o, freq: cleanFreq(freq) });
}
