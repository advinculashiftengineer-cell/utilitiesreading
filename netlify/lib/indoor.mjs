// Reads the Condensation Monitor's saved readings from GitHub and summarises them for the reports and the AI.
// Defaults match your monitor: repo advinculashiftengineer-cell/condensation-monitor, branch data-from-main, file data/db.json.
// Override with AC_MONITOR_REPO, AC_MONITOR_BRANCH, AC_MONITOR_PATH. Switch off with AC_MONITOR=off.
// If that repository is private, add AC_MONITOR_TOKEN (a read-only GitHub token, Contents: Read).
import { env } from "./auth.mjs";
import { summarizeIndoor } from "./indoorCore.mjs";
export { summarizeIndoor, indoorFacts, LIMITS } from "./indoorCore.mjs";

const DEFAULTS = { repo: "advinculashiftengineer-cell/condensation-monitor", branch: "data-from-main", path: "data/db.json" };

export async function getIndoor(now = Date.now()) {
  if (env("AC_MONITOR").toLowerCase() === "off") return null;
  const repo = env("AC_MONITOR_REPO") || DEFAULTS.repo, branch = env("AC_MONITOR_BRANCH") || DEFAULTS.branch, path = env("AC_MONITOR_PATH") || DEFAULTS.path;
  const seg = /^[A-Za-z0-9][\w.-]*$/; // no leading dot, so no ".." segments
  if (repo.split("/").length !== 2 || !repo.split("/").every((x) => seg.test(x))) return null;
  if (!/^[\w./-]+$/.test(branch) || branch.includes("..") || branch.startsWith("/")) return null;
  if (!/^[\w./-]+$/.test(path) || path.includes("..") || path.startsWith("/")) return null;
  const token = env("AC_MONITOR_TOKEN");
  const url = token
    ? `https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`
    : `https://raw.githubusercontent.com/${repo}/${branch}/${path}`;
  const headers = token
    ? { Authorization: "Bearer " + token, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "aurelia-utility-tracker" }
    : { "User-Agent": "aurelia-utility-tracker" };
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return summarizeIndoor(JSON.parse(await r.text()), now);
  } catch (e) {
    console.error("indoor conditions unavailable:", e?.name === "AbortError" ? "timed out" : e?.message);
    return null;
  } finally {
    clearTimeout(t);
  }
}
