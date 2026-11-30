#!/usr/bin/env node
// Weekly catalogue freshness check (run by .github/workflows/catalog-freshness.yml).
//
//   • every WinGet ID in src/catalog.json still exists in microsoft/winget-pkgs
//   • every Flathub ID in src/catalog-linux.json still resolves on Flathub
//   • every website, store and resource link still answers
//   • both catalogues still pass the same validation the app applies to signed updates
//
// Usage: node scripts/check-catalog.js [--report report.md] [--json report.json] [--only winget,flathub,links]
// Set GITHUB_TOKEN for a higher GitHub API limit. Exits with 1 when something is definitely
// broken (an ID that no longer exists, a link that returns 404/410 or no longer resolves).
// Sites that block automated requests (401/403/429) are listed as warnings, not failures.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { validateCatalogData } = require('../src/main/catalog-validate');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const only = new Set((option('--only') || 'schema,winget,flathub,links').split(','));
const TOKEN = process.env.GITHUB_TOKEN || '';
const UA = 'OpenCrate-catalogue-check (+https://github.com/Vasilakious/OpenCrate)';
const TIMEOUT = 20000;

/** Fetch with a timeout. Exposed for tests through module.exports.setFetch. */
let fetchImpl = (...a) => fetch(...a);
async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout || TIMEOUT);
  try { return await fetchImpl(url, { redirect: 'follow', ...options, signal: controller.signal, headers: { 'User-Agent': UA, ...(options.headers || {}) } }); }
  finally { clearTimeout(timer); }
}
async function pool(items, limit, worker) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await worker(items[i], i); } }));
  return out;
}

// ---------------------------------------------------------------- WinGet
// microsoft/winget-pkgs stores Publisher.Package as manifests/p/Publisher/Package (each further
// dot is another folder). Folder names are case-sensitive on GitHub while WinGet IDs are not,
// so a miss is re-checked against the parent folder's listing.
const ghHeaders = () => ({ Accept: 'application/vnd.github+json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) });
const dirCache = new Map();
async function listDir(dir) {
  if (dirCache.has(dir)) return dirCache.get(dir);
  const promise = (async () => {
    const r = await request(`https://api.github.com/repos/microsoft/winget-pkgs/contents/${dir}`, { headers: ghHeaders() });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub API ${r.status}${r.status === 403 ? ' (rate limit? set GITHUB_TOKEN)' : ''}`);
    const list = await r.json();
    return Array.isArray(list) ? list.filter((x) => x.type === 'dir').map((x) => x.name) : null;
  })();
  dirCache.set(dir, promise);
  return promise;
}
function wingetPath(id) { const parts = id.split('.'); return ['manifests', parts[0][0].toLowerCase(), ...parts]; }
async function wingetExists(id) {
  const parts = wingetPath(id);
  // Usually the exact path exists; only a miss needs the (slower) case-insensitive walk.
  const direct = await request(`https://api.github.com/repos/microsoft/winget-pkgs/contents/${parts.join('/')}`, { headers: ghHeaders() });
  if (direct.ok) return { exists: true, caseDiffers: null };
  if (direct.status !== 404) throw new Error(`GitHub API ${direct.status}${direct.status === 403 ? ' (rate limit? set GITHUB_TOKEN)' : ''}`);
  let dir = parts.slice(0, 2).join('/');
  for (const part of parts.slice(2)) {
    const names = await listDir(dir);
    if (!names) return { exists: false };
    const match = names.find((n) => n === part) || names.find((n) => n.toLowerCase() === part.toLowerCase());
    if (!match) return { exists: false };
    dir = `${dir}/${match}`;
  }
  const real = dir.split('/').slice(2).join('.');
  return { exists: true, caseDiffers: real !== id ? real : null };
}

// ---------------------------------------------------------------- Flathub
async function flathubExists(id) {
  const r = await request(`https://flathub.org/api/v2/appstream/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
  if (r.status === 404) return { exists: false };
  if (!r.ok) throw new Error(`Flathub ${r.status}`);
  let data = null; try { data = await r.json(); } catch { /* treat as present */ }
  return { exists: true, eol: Boolean(data && (data.end_of_life || data.end_of_life_rebase)), rebase: data?.end_of_life_rebase || null };
}

// ---------------------------------------------------------------- links
const BLOCKED = new Set([401, 403, 405, 406, 429, 451, 503]);
async function linkStatus(url) {
  try {
    let r = await request(url, { method: 'HEAD' });
    if (r.status === 405 || r.status === 403 || r.status === 400 || r.status === 501) r = await request(url, { method: 'GET', headers: { Accept: 'text/html,*/*' } });
    if (r.ok) return { state: 'ok', status: r.status, final: r.url && r.url !== url ? r.url : null };
    if (r.status === 404 || r.status === 410) return { state: 'dead', status: r.status };
    if (BLOCKED.has(r.status) || r.status >= 500) return { state: 'blocked', status: r.status };
    return { state: 'dead', status: r.status };
  } catch (error) {
    const code = error.cause?.code || error.code || error.name;
    if (/ENOTFOUND|EAI_AGAIN|ERR_INVALID_URL|CERT|SSL|ERR_TLS/i.test(String(code)) || /certificate/i.test(String(error.cause?.message || ''))) return { state: 'dead', status: String(code) };
    return { state: 'blocked', status: String(code || 'timeout') };
  }
}
function collectLinks(catalog, file) {
  const links = new Map();
  const add = (url, where) => { if (typeof url === 'string' && /^https:\/\//.test(url)) { if (!links.has(url)) links.set(url, []); links.get(url).push(`${file}: ${where}`); } };
  for (const a of catalog.apps || []) add(a.website, a.name);
  for (const e of catalog.browserExtensions || []) add(e.website, e.name);
  for (const r of catalog.resources || []) add(r.url, r.name);
  for (const [owner, list] of Object.entries(catalog.recommendations || {})) for (const p of list) { add(p.url, `${owner} → ${p.name}`); for (const [store, url] of Object.entries(p.stores || {})) add(url, `${owner} → ${p.name} (${store})`); }
  return links;
}

async function main() {
  const windows = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'catalog.json'), 'utf8'));
  const linux = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'catalog-linux.json'), 'utf8'));
  const report = { at: new Date().toISOString(), schema: [], winget: [], flathub: [], links: [], errors: [] };

  if (only.has('schema')) {
    for (const [file, data, platform] of [['catalog.json', windows, 'windows'], ['catalog-linux.json', linux, 'linux']]) {
      const r = validateCatalogData(data, platform);
      if (!r.ok) report.schema.push(...r.problems.map((p) => `${file}: ${p}`));
    }
  }
  if (only.has('winget')) {
    const ids = [...new Map(windows.apps.filter((a) => a.installId && !a.manual).map((a) => [a.installId, a])).values()];
    const results = await pool(ids, 4, async (a) => { try { return { app: a.name, id: a.installId, ...(await wingetExists(a.installId)) }; } catch (error) { report.errors.push(`WinGet ${a.installId}: ${error.message}`); return null; } });
    report.winget = results.filter((r) => r && (!r.exists || r.caseDiffers));
  }
  if (only.has('flathub')) {
    const ids = [...new Map(linux.apps.filter((a) => a.installId && (a.source || 'flatpak') === 'flatpak').map((a) => [a.installId, a])).values()];
    const results = await pool(ids, 6, async (a) => { try { return { app: a.name, id: a.installId, ...(await flathubExists(a.installId)) }; } catch (error) { report.errors.push(`Flathub ${a.installId}: ${error.message}`); return null; } });
    report.flathub = results.filter((r) => r && (!r.exists || r.eol));
  }
  if (only.has('links')) {
    const merged = new Map();
    for (const [url, where] of [...collectLinks(windows, 'catalog.json'), ...collectLinks(linux, 'catalog-linux.json')]) merged.set(url, [...(merged.get(url) || []), ...where]);
    const entries = [...merged.entries()];
    const results = await pool(entries, 8, async ([url, where]) => ({ url, where: [...new Set(where)].slice(0, 3), ...(await linkStatus(url)) }));
    report.links = results.filter((r) => r.state !== 'ok');
    report.linkCount = merged.size;
  }

  const failures = report.schema.length + report.winget.filter((r) => !r.exists).length + report.flathub.filter((r) => !r.exists).length + report.links.filter((r) => r.state === 'dead').length;
  const md = toMarkdown(report, failures);
  if (option('--report')) fs.writeFileSync(option('--report'), md);
  if (option('--json')) fs.writeFileSync(option('--json'), JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  console.log(md);
  process.exitCode = failures ? 1 : 0;
}

function toMarkdown(r, failures) {
  const lines = [`# Catalogue freshness — ${r.at.slice(0, 10)}`, '', failures ? `**${failures} problem(s) need fixing.**` : '**Everything checked is still available.**', ''];
  if (r.schema.length) lines.push('## Validation', '', ...r.schema.map((p) => `- ${p}`), '');
  const missingW = r.winget.filter((x) => !x.exists); const caseW = r.winget.filter((x) => x.exists && x.caseDiffers);
  if (missingW.length || caseW.length) lines.push('## WinGet IDs', '', ...missingW.map((x) => `- ❌ **${x.app}** — \`${x.id}\` no longer exists in winget-pkgs`), ...caseW.map((x) => `- ⚠️ **${x.app}** — \`${x.id}\` is listed as \`${x.caseDiffers}\``), '');
  const missingF = r.flathub.filter((x) => !x.exists); const eolF = r.flathub.filter((x) => x.exists && x.eol);
  if (missingF.length || eolF.length) lines.push('## Flathub IDs', '', ...missingF.map((x) => `- ❌ **${x.app}** — \`${x.id}\` is not on Flathub`), ...eolF.map((x) => `- ⚠️ **${x.app}** — \`${x.id}\` is end-of-life${x.rebase ? `; replaced by \`${x.rebase}\`` : ''}`), '');
  const dead = r.links.filter((x) => x.state === 'dead'); const blocked = r.links.filter((x) => x.state === 'blocked');
  if (dead.length) lines.push('## Broken links', '', ...dead.map((x) => `- ❌ ${x.url} (${x.status}) — ${x.where.join('; ')}`), '');
  if (blocked.length) lines.push('<details><summary>Links that refused an automated check (verify by hand)</summary>', '', ...blocked.map((x) => `- ${x.url} (${x.status}) — ${x.where.join('; ')}`), '', '</details>', '');
  if (r.errors.length) lines.push('<details><summary>Check errors</summary>', '', ...r.errors.slice(0, 50).map((e) => `- ${e}`), '', '</details>', '');
  if (Number.isFinite(r.linkCount)) lines.push(`_${r.linkCount} links checked._`, '');
  lines.push('Fix the entries in `src/catalog.json` / `src/catalog-linux.json`, then run `node scripts/catalog.js publish` so users get the fix without a new release.', '');
  return lines.join('\n');
}

module.exports = { wingetPath, wingetExists, flathubExists, linkStatus, collectLinks, toMarkdown, setFetch: (f) => { fetchImpl = f; dirCache.clear(); } };
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 2; });
