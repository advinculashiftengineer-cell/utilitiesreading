// Same login-token check as data.mjs, so the "Send report" button uses your existing sign-in.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const env = (k) => globalThis.Netlify?.env?.get(k) ?? process.env[k] ?? "";
const secret = () => env("APP_PASSWORD");
const sha = (x) => createHash("sha256").update(String(x)).digest();
const safeEq = (a, b) => timingSafeEqual(sha(a), sha(b));
const sign = (p) => createHmac("sha256", sha("aurelia-token-key:" + secret())).update(p).digest("base64url");

export function authed(req) {
  const h = req.headers.get("authorization") || "";
  const t = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [p, s] = t.split(".");
  if (!p || !s || !secret() || !safeEq(s, sign(p))) return false;
  try {
    return JSON.parse(Buffer.from(p, "base64url").toString()).exp > Date.now();
  } catch {
    return false;
  }
}

// A signed sign-in token, same format data.mjs hands out. Used by the daily job to start the background report.
export function makeToken(days = 1) {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + days * 864e5 })).toString("base64url");
  return payload + "." + sign(payload);
}
