// Settings saved from the dashboard (stored in Netlify Blobs under "settings").
const RE_EMAIL = /^[^\s@,;<>"]{1,64}@[^\s@,;<>"]{1,200}\.[A-Za-z]{2,}$/;

// Accepts an array or a text like "a@x.com, b@y.com"; returns up to 10 unique, valid, lowercase addresses.
export function cleanEmails(input) {
  const raw = Array.isArray(input) ? input : String(input ?? "").split(/[,;\s]+/);
  const out = [];
  for (const x of raw) {
    const e = String(x).trim().toLowerCase();
    if (e && e.length <= 254 && RE_EMAIL.test(e) && !out.includes(e)) out.push(e);
  }
  return out.slice(0, 10);
}
export const badEmails = (input) => {
  const raw = Array.isArray(input) ? input : String(input ?? "").split(/[,;\s]+/);
  return raw.map((x) => String(x).trim()).filter((e) => e && !RE_EMAIL.test(e)).slice(0, 3);
};

export async function savedRecipients(s) {
  try {
    const o = await s.get("settings", { type: "json" });
    return cleanEmails(o?.reportTo || []);
  } catch {
    return [];
  }
}
export async function saveRecipients(s, list) {
  const o = (await s.get("settings", { type: "json" }).catch(() => null)) || {};
  await s.setJSON("settings", { ...o, reportTo: list });
}
