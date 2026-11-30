'use strict';
// Matches installed programs to catalogue entries and decides which package IDs OpenCrate may act on.
const ctx = require('./context');
const { catalog, lastKnownPackageIds } = ctx;

function packageIdAllowed(packageId) {
  if (typeof packageId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+\-]{1,159}$/.test(packageId)) return false;
  const inCatalog = catalog.apps.some((item) => item.installId && item.installId.trim() === packageId);
  const inHistory = (ctx.store?.historyGroups || []).some((group) => (group.items || []).some((item) => item.packageId && item.packageId.toLowerCase() === packageId.toLowerCase()));
  return inCatalog || inHistory || lastKnownPackageIds.has(packageId.toLowerCase());
}

function normalizeInstalledName(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
// Looser key for matching a Windows program to a catalogue app: "WinDirStat 1.1.2", "WinRAR 7.23 (64-bit)"
// and "Mozilla Firefox (x64 en-US)" become "windirstat", "winrar" and "firefox" (publisher prefix dropped).
const MATCH_NOISE_WORDS = new Set(['x64', 'x86', 'amd64', 'arm64', 'win64', 'win32', 'bit', 'version', 'en', 'us', 'release']);
function catalogMatchKey(name) {
  const tokens = String(name || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\+\+/g, 'pp').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  return tokens.filter((t, i) => !MATCH_NOISE_WORDS.has(t) && !(i > 0 && /^v?\d+$/.test(t))).join(' ');
}
function catalogMatchKeys(name, publisher = '') {
  const key = catalogMatchKey(name);
  const keys = key ? [key] : [];
  const pub = catalogMatchKey(publisher).split(' ')[0];
  if (pub && pub.length >= 3 && key.startsWith(`${pub} `)) keys.push(key.slice(pub.length + 1));
  return keys;
}
// Catalogue apps by match key; keys shared by two apps are ambiguous and never used.
function buildCatalogNameIndex(apps) {
  const index = new Map();
  for (const app of apps || []) {
    for (const key of new Set([catalogMatchKey(app.name), ...(Array.isArray(app.matchNames) ? app.matchNames.map(catalogMatchKey) : [])])) {
      if (!key || key.length < 3) continue;
      index.set(key, index.has(key) && index.get(key) !== app.id ? null : app.id);
    }
  }
  return index;
}
function catalogIdForInstalled(item, index) {
  for (const key of catalogMatchKeys(item.name, item.publisher)) { const id = index.get(key); if (id) return id; }
  return null;
}

// Microsoft Store / MSIX apps: WinGet lists them as "MSIX\\Name_1.2.3.0_x64__hash" or by Store ID (9NCBCSZSJRSB), and the
// Start menu as "Name_hash!App". The package Name part (SpotifyAB.SpotifyMusic) is stable across versions.
function storePackageName(value) {
  const v = String(value || '').trim().replace(/^MSIX\\/i, '').split('!')[0];
  if (/^[0-9A-Z]{12}$/.test(v)) return v.toLowerCase();
  const m = v.match(/^([A-Za-z0-9][A-Za-z0-9.-]{1,99})_/);
  return m ? m[1].toLowerCase() : (/^[A-Za-z0-9][A-Za-z0-9.-]{2,99}$/.test(v) && v.includes('.') ? v.toLowerCase() : '');
}
// A Start-menu AppID that belongs to an installed Store package ("Publisher.App_13charhash!App").
function isPackagedAppId(appId) { return /^[A-Za-z0-9][A-Za-z0-9.-]{1,99}_[a-z0-9]{13}![A-Za-z0-9._-]{1,100}$/i.test(String(appId || '')); }
// storePackages entries ending in "." match any package whose name starts with them (PythonSoftwareFoundation.Python.).
function buildStorePackageIndex(apps) {
  const exact = new Map(); const prefixes = [];
  for (const app of apps || []) for (const raw of Array.isArray(app.storePackages) ? app.storePackages : []) {
    const key = String(raw || '').trim().toLowerCase();
    if (!key) continue;
    if (key.endsWith('.')) prefixes.push([key, app.id]); else exact.set(key, exact.has(key) && exact.get(key) !== app.id ? null : app.id);
  }
  return { exact, prefixes };
}
function catalogIdForPackage(value, storeIndex) {
  const name = storePackageName(value);
  if (!name || !storeIndex) return null;
  if (storeIndex.exact.get(name)) return storeIndex.exact.get(name);
  const hit = storeIndex.prefixes.find(([prefix]) => name.startsWith(prefix));
  return hit ? hit[1] : null;
}

module.exports = { storePackageName, isPackagedAppId, buildStorePackageIndex, catalogIdForPackage, packageIdAllowed, normalizeInstalledName, catalogMatchKey, catalogMatchKeys, buildCatalogNameIndex, catalogIdForInstalled };
