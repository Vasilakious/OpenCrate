'use strict';
// Download counters from Chocolatey and Flathub, cached for a week.
const { app } = require('electron');
const https = require('node:https');
const ctx = require('./context');
const { catalog, saveStore, IS_LINUX, handleIpc } = ctx;
const { isPlainObject } = require('./util');

// ---- Download counts (1.5.5) ----
// WinGet does not publish download numbers. The Chocolatey community repository does, for
// each package (all versions combined), so apps the catalog maps to a Chocolatey package
// (chocoId) show that figure, labelled as Chocolatey downloads. Counts are cached for 7 days.
// A count is only kept when the package title matches the app, so a wrong mapping shows nothing.
const DOWNLOAD_STATS_TTL = 7 * 24 * 60 * 60 * 1000;
let downloadStatsRefresh = null;
function normalizeTitle(value) { return String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim(); }
function chocoTitleMatches(appItem, title) {
  // Compare against the app's own name only: a wrongly mapped package would always match its own id.
  const t = normalizeTitle(title); const n = normalizeTitle(appItem.name);
  if (!t) return false;
  if (t.includes(n) || n.includes(t)) return true;
  const words = (text) => text.split(' ').filter((w) => w.length >= 3 && !['the', 'for', 'and', 'app', 'desktop', 'player', 'install', 'client', 'windows'].includes(w));
  const appWords = new Set(words(n));
  return words(t).some((w) => appWords.has(w));
}
async function fetchChocolateyPackage(chocoId) {
  // Every version entry carries the package-wide DownloadCount, so the unfiltered query is a safe fallback.
  return (await fetchChocolateyEntry(chocoId, true)) || fetchChocolateyEntry(chocoId, false);
}
function parseChocolateyFeed(body) {
  const start = body.indexOf('<entry'); if (start < 0) return null;
  const entry = body.slice(start);
  const count = /<d:DownloadCount[^>]*>(\d+)<\/d:DownloadCount>/.exec(entry);
  const title = /<d:Title[^>]*>([^<]*)<\/d:Title>/.exec(entry) || /<title[^>]*>([^<]*)<\/title>/.exec(entry);
  return count ? { count: Number(count[1]), title: title ? title[1].replace(/&amp;/g, '&') : '' } : null;
}
function fetchChocolateyEntry(chocoId, latestOnly) {
  return new Promise((resolve) => {
    const url = `https://community.chocolatey.org/api/v2/FindPackagesById()?id=%27${encodeURIComponent(chocoId)}%27${latestOnly ? '&$filter=IsLatestVersion' : ''}`;
    const request = https.get(url, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()} (download counts)`, Accept: 'application/atom+xml' }, timeout: 15000 }, (response) => {
      if (response.statusCode !== 200) { response.resume(); resolve(null); return; }
      let body = ''; response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; if (body.length > 512 * 1024) request.destroy(); });
      response.on('end', () => resolve(parseChocolateyFeed(body)));
      response.on('error', () => resolve(null));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
  });
}
// Linux: Flathub publishes install totals per app. Only the first bytes of the reply are read,
// because "installs_total" comes first and the rest is large per-day data.
function fetchFlathubInstalls(appId) {
  return new Promise((resolve) => {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{2,150}$/.test(appId)) { resolve(null); return; }
    const request = https.get(`https://flathub.org/api/v2/stats/${encodeURIComponent(appId)}`, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()}`, Accept: 'application/json' }, timeout: 15000 }, (response) => {
      if (response.statusCode !== 200) { response.resume(); resolve(null); return; }
      let body = ''; response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        const match = /"installs_total"\s*:\s*(\d+)/.exec(body);
        if (match) { resolve({ count: Number(match[1]) }); response.destroy(); }
        else if (body.length > 8192) { resolve(null); response.destroy(); }
      });
      response.on('end', () => resolve(null)); response.on('error', () => resolve(null));
    });
    request.on('timeout', () => request.destroy()); request.on('error', () => resolve(null));
  });
}
async function refreshFlathubStats() {
  const apps = catalog.apps.filter((item) => typeof item.installId === 'string' && item.source === 'flatpak');
  const counts = {}; let index = 0;
  const worker = async () => {
    while (index < apps.length) {
      const item = apps[index++];
      const found = await fetchFlathubInstalls(item.installId);
      if (found && found.count > 0) counts[item.id] = { count: found.count, source: 'flathub', packageId: item.installId };
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (Object.keys(counts).length) { ctx.store.downloadStats = { fetchedAt: new Date().toISOString(), counts, platform: 'linux' }; saveStore(); }
  return ctx.store.downloadStats;
}
async function refreshDownloadStats() {
  if (IS_LINUX) return refreshFlathubStats();
  const apps = catalog.apps.filter((item) => typeof item.chocoId === 'string' && /^[a-z0-9][a-z0-9.+_-]{0,99}$/i.test(item.chocoId));
  const counts = {}; let index = 0;
  const worker = async () => {
    while (index < apps.length) {
      const item = apps[index++];
      const found = await fetchChocolateyPackage(item.chocoId);
      if (found && found.count > 0 && chocoTitleMatches(item, found.title)) counts[item.id] = { count: found.count, source: 'chocolatey', packageId: item.chocoId };
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (Object.keys(counts).length) { ctx.store.downloadStats = { fetchedAt: new Date().toISOString(), counts }; saveStore(); }
  return ctx.store.downloadStats;
}
handleIpc('stats:downloads', async (_event, payload = {}) => {
  if (ctx.store.preferences.showDownloadCounts === false) return { ok: true, enabled: false, counts: {} };
  let cached = ctx.store.downloadStats || { fetchedAt: null, counts: {} };
  if (IS_LINUX !== (cached.platform === 'linux')) cached = { fetchedAt: null, counts: {} };
  const stale = !cached.fetchedAt || Date.now() - Date.parse(cached.fetchedAt) > DOWNLOAD_STATS_TTL;
  if (isPlainObject(payload) && payload.refresh && stale) {
    if (!downloadStatsRefresh) downloadStatsRefresh = refreshDownloadStats().finally(() => { downloadStatsRefresh = null; });
    const fresh = await downloadStatsRefresh;
    return { ok: true, enabled: true, counts: fresh.counts || {}, fetchedAt: fresh.fetchedAt, refreshed: true };
  }
  return { ok: true, enabled: true, counts: cached.counts || {}, fetchedAt: cached.fetchedAt, stale };
});

module.exports = { chocoTitleMatches, parseChocolateyFeed };
