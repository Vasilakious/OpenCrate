'use strict';
// Signed catalogue updates: new and corrected apps arrive without an OpenCrate release.
//
// The publisher signs a catalogue file with an Ed25519 key that never leaves their computer
// (scripts/catalog.js). OpenCrate ships only the public key (src/catalog-public-key.pem) and
// accepts a downloaded catalogue only when
//   • the signature over the exact file bytes verifies with that key,
//   • it is for this platform and this OpenCrate version (minAppVersion),
//   • its serial is newer than both the bundled catalogue and every catalogue accepted before
//     (so an old, validly signed file cannot be replayed to hide a fix), and
//   • its data passes catalog-validate.js.
// Anything else is ignored and the bundled catalogue keeps working. The accepted file is kept,
// signature included, and checked again at every start before it is used.
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createPublicKey, verify } = require('node:crypto');
const { app } = require('electron');
const ctx = require('./context');
const { catalog, handleIpc, saveStore, notifyRenderer, IS_LINUX } = ctx;
const { compareVersions, isPlainObject } = require('./util');
const { validateCatalogData, DATA_SECTIONS } = require('./catalog-validate');

const PLATFORM = IS_LINUX ? 'linux' : 'windows';
const FORMAT = 1;
const SOURCE_URL = `https://raw.githubusercontent.com/Vasilakious/OpenCrate/main/catalog/catalog-${PLATFORM}.json`;
const ALLOWED_HOSTS = new Set(['raw.githubusercontent.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const MAX_BYTES = 8 * 1024 * 1024;
const CHECK_EVERY = 12 * 60 * 60 * 1000;
const PUBLIC_KEY_FILE = path.resolve(__dirname, '..', 'catalog-public-key.pem');
const LANGUAGES = new Set(['el', 'es']);

// The catalogue as shipped inside this app version, kept so an update can be undone.
const bundled = structuredClone(catalog);
const bundledSerial = Number.isSafeInteger(catalog.serial) ? catalog.serial : 0;
let active = { source: 'bundled', serial: bundledSerial, publishedAt: null, apps: catalog.apps.length, translations: {} };
let checking = null;
let timer = null;

function cacheDir() { return path.join(app.getPath('userData'), 'catalog'); }
function cacheFile() { return path.join(cacheDir(), `catalog-${PLATFORM}.json`); }

/** @returns {import('node:crypto').KeyObject | null} */
function publicKey() {
  try {
    const pem = fs.readFileSync(PUBLIC_KEY_FILE, 'utf8');
    if (!/BEGIN PUBLIC KEY/.test(pem)) return null;
    const key = createPublicKey(pem);
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch { return null; }
}

/**
 * Checks a downloaded or cached catalogue. Returns the parsed envelope or a reason.
 * @param {Buffer} bytes Exact bytes of the catalogue file.
 * @param {string} signature Base64 Ed25519 signature of those bytes.
 * @param {{ key?: import('node:crypto').KeyObject | null, minSerial?: number, appVersion?: string, platform?: string }} [options]
 */
function verifyEnvelope(bytes, signature, options = {}) {
  const key = options.key === undefined ? publicKey() : options.key;
  if (!key) return { ok: false, reason: 'not-configured', message: 'Catalogue updates are not set up in this build (no signing key).' };
  let sig;
  try { sig = Buffer.from(String(signature || '').trim(), 'base64'); } catch { sig = Buffer.alloc(0); }
  if (sig.length !== 64) return { ok: false, reason: 'signature', message: 'The catalogue signature is missing or malformed.' };
  let valid = false;
  try { valid = verify(null, bytes, key, sig); } catch { valid = false; }
  if (!valid) return { ok: false, reason: 'signature', message: 'The catalogue signature does not match OpenCrate’s publishing key. It was ignored.' };
  let envelope;
  try { envelope = JSON.parse(bytes.toString('utf8')); } catch { return { ok: false, reason: 'format', message: 'The signed catalogue is not valid JSON.' }; }
  if (!isPlainObject(envelope) || envelope.kind !== 'opencrate-catalog' || envelope.format !== FORMAT) return { ok: false, reason: 'format', message: 'The catalogue uses a format this version does not understand.' };
  if (envelope.platform !== (options.platform || PLATFORM)) return { ok: false, reason: 'platform', message: 'The catalogue is for a different platform.' };
  if (!Number.isSafeInteger(envelope.serial) || envelope.serial <= 0) return { ok: false, reason: 'format', message: 'The catalogue has no valid serial number.' };
  const appVersion = options.appVersion || app.getVersion();
  if (typeof envelope.minAppVersion === 'string' && compareVersions(appVersion, envelope.minAppVersion) < 0) return { ok: false, reason: 'app-too-old', message: `This catalogue needs OpenCrate ${envelope.minAppVersion} or newer.`, serial: envelope.serial };
  if (envelope.serial <= (options.minSerial ?? 0)) return { ok: false, reason: 'not-newer', message: 'You already have this catalogue or a newer one.', serial: envelope.serial };
  const checked = validateCatalogData(envelope.catalog, envelope.platform);
  if (!checked.ok) return { ok: false, reason: 'invalid', message: `The catalogue failed validation: ${checked.problems.slice(0, 3).join('; ')}`, problems: checked.problems };
  return { ok: true, envelope, data: checked.data, translations: sanitizeTranslations(envelope.translations) };
}

function sanitizeTranslations(value) {
  const out = {};
  if (!isPlainObject(value)) return out;
  for (const [language, entries] of Object.entries(value)) {
    if (!LANGUAGES.has(language) || !isPlainObject(entries)) continue;
    out[language] = {};
    let n = 0;
    for (const [source, target] of Object.entries(entries)) {
      if (n++ >= 5000) break;
      if (typeof source === 'string' && typeof target === 'string' && source.length <= 2000 && target.length <= 2000) out[language][source] = target;
    }
  }
  return out;
}

// Replace the data sections in place: every module holds the same catalogue object.
function applyCatalog(data, info) {
  const before = new Set(catalog.apps.map((a) => a.id));
  for (const section of DATA_SECTIONS) catalog[section] = data[section] !== undefined ? data[section] : bundled[section];
  catalog.serial = info.serial;
  active = { source: info.source, serial: info.serial, publishedAt: info.publishedAt || null, apps: catalog.apps.length, translations: info.translations || {} };
  try { const backend = ctx.linuxBackend && ctx.linuxBackend(); if (backend && backend.catalogChanged) backend.catalogChanged(); } catch { /* backend not started yet */ }
  return catalog.apps.filter((a) => !before.has(a.id)).map((a) => a.name);
}

function state() {
  if (!isPlainObject(ctx.store.catalogUpdate)) ctx.store.catalogUpdate = {};
  const s = ctx.store.catalogUpdate;
  if (!Number.isSafeInteger(s.highestSerial)) s.highestSerial = 0;
  return s;
}

// At start: use the kept catalogue if it still verifies and is newer than the bundled one.
function loadCachedCatalog() {
  try {
    if (!fs.existsSync(cacheFile())) return { ok: false, reason: 'none' };
    const bytes = fs.readFileSync(cacheFile());
    const sig = fs.readFileSync(`${cacheFile()}.sig`, 'utf8');
    const result = verifyEnvelope(bytes, sig, { minSerial: bundledSerial });
    if (!result.ok) return { ok: false, reason: result.reason };
    // Never fall back to a kept file older than one accepted before.
    if (result.envelope.serial < state().highestSerial) return { ok: false, reason: 'older' };
    applyCatalog(result.data, { source: 'update', serial: result.envelope.serial, publishedAt: result.envelope.publishedAt, translations: result.translations });
    return { ok: true, serial: result.envelope.serial };
  } catch (error) { return { ok: false, reason: 'error', message: error.message }; }
}

function download(url, limit = MAX_BYTES, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch { reject(new Error('Invalid catalogue address.')); return; }
    if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) { reject(new Error(`Refusing to download the catalogue from ${parsed.hostname}.`)); return; }
    const request = https.get(parsed, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()} (catalogue)`, 'Cache-Control': 'no-cache' }, timeout: 30000 }, (response) => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.resume();
        if (redirects >= 5) { reject(new Error('Too many redirects.')); return; }
        download(new URL(response.headers.location, parsed).toString(), limit, redirects + 1).then(resolve, reject);
        return;
      }
      if (response.statusCode === 404) { response.resume(); reject(Object.assign(new Error('No catalogue update has been published yet.'), { code: 'NOT_PUBLISHED' })); return; }
      if (response.statusCode !== 200) { response.resume(); reject(new Error(`The catalogue server returned HTTP ${response.statusCode}.`)); return; }
      const chunks = []; let size = 0;
      response.on('data', (chunk) => { size += chunk.length; if (size > limit) { request.destroy(new Error('The catalogue file is unexpectedly large.')); return; } chunks.push(chunk); });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('The catalogue download timed out.')));
    request.on('error', reject);
  });
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/** Downloads, verifies and applies a newer catalogue. */
async function checkForCatalogUpdate({ manual = false } = {}) {
  if (checking) return checking;
  checking = (async () => {
    const s = state();
    s.lastCheckAt = new Date().toISOString();
    /** @type {{ ok: boolean, updated?: boolean, reason?: string, message?: string, [key: string]: any }} */
    let result;
    if (!publicKey()) result = { ok: false, reason: 'not-configured', message: 'Catalogue updates are not set up in this build.' };
    else {
      try {
        const [bytes, sig] = await Promise.all([download(SOURCE_URL), download(`${SOURCE_URL}.sig`, 4096)]);
        // After “Use the built-in catalogue”, the last accepted catalogue may be fetched again, but never an older one.
        const floor = active.source === 'bundled' ? s.highestSerial - 1 : s.highestSerial;
        const verified = verifyEnvelope(bytes, sig.toString('utf8'), { minSerial: Math.max(bundledSerial, floor, active.serial) });
        if (!verified.ok) result = verified.reason === 'not-newer' ? { ok: true, updated: false, message: 'The catalogue is up to date.' } : verified;
        else {
          writeAtomic(`${cacheFile()}.sig`, sig.toString('utf8').trim());
          writeAtomic(cacheFile(), bytes);
          const added = applyCatalog(verified.data, { source: 'update', serial: verified.envelope.serial, publishedAt: verified.envelope.publishedAt, translations: verified.translations });
          s.highestSerial = verified.envelope.serial;
          s.appliedAt = new Date().toISOString();
          s.lastAdded = added.slice(0, 50);
          result = { ok: true, updated: true, added, serial: verified.envelope.serial, message: added.length ? `Catalogue updated: ${added.length} new app(s).` : 'Catalogue updated.' };
        }
      } catch (error) {
        result = error.code === 'NOT_PUBLISHED' ? { ok: true, updated: false, message: 'The catalogue is up to date.' } : { ok: false, reason: 'network', message: `Could not check for a catalogue update: ${error.message}` };
      }
    }
    s.lastResult = { ok: result.ok, reason: result.reason || null, message: String(result.message || '').slice(0, 300) };
    try { saveStore(); } catch { /* best effort */ }
    const publicResult = { ...result, state: publicState() };
    if (result.updated) notifyRenderer('catalog:updated', publicResult);
    else if (manual) notifyRenderer('catalog:state', publicResult.state);
    return publicResult;
  })().finally(() => { checking = null; });
  return checking;
}

function publicState() {
  const s = ctx.store ? state() : {};
  return {
    configured: Boolean(publicKey()),
    enabled: ctx.store?.preferences?.catalogUpdates !== false,
    source: active.source,
    serial: active.serial,
    publishedAt: active.publishedAt,
    apps: catalog.apps.length,
    bundledApps: bundled.apps.length,
    lastCheckAt: s.lastCheckAt || null,
    appliedAt: s.appliedAt || null,
    lastAdded: Array.isArray(s.lastAdded) ? s.lastAdded : [],
    lastResult: s.lastResult || null,
    checking: Boolean(checking)
  };
}

function startCatalogUpdates() {
  const due = () => {
    if (ctx.store?.preferences?.catalogUpdates === false || ctx.gamingModeActive) return;
    const last = Date.parse(state().lastCheckAt || '') || 0;
    if (Date.now() - last >= CHECK_EVERY - 60000) checkForCatalogUpdate().catch(() => {});
  };
  setTimeout(due, 20000).unref?.();
  if (!timer) { timer = setInterval(due, 60 * 60 * 1000); timer.unref?.(); }
}

// Back to the catalogue that shipped with this version (the kept file is removed).
function resetToBundled() {
  try { fs.rmSync(cacheFile(), { force: true }); fs.rmSync(`${cacheFile()}.sig`, { force: true }); } catch { /* ignore */ }
  applyCatalog(bundled, { source: 'bundled', serial: bundledSerial, publishedAt: null, translations: {} });
}

handleIpc('catalog:get', () => catalog);
handleIpc('catalog:translations', () => active.translations || {});
handleIpc('catalog:update-state', () => publicState());
handleIpc('catalog:check', async () => checkForCatalogUpdate({ manual: true }));
handleIpc('catalog:reset', () => { resetToBundled(); notifyRenderer('catalog:updated', { ok: true, updated: true, added: [], reset: true, state: publicState() }); return { ok: true, state: publicState() }; });
handleIpc('settings:set-catalog-updates', (_event, enabled) => {
  ctx.store.preferences.catalogUpdates = enabled !== false;
  saveStore();
  if (ctx.store.preferences.catalogUpdates) setTimeout(() => checkForCatalogUpdate().catch(() => {}), 1000).unref?.();
  return { ok: true, state: publicState() };
});

module.exports = { verifyEnvelope, loadCachedCatalog, checkForCatalogUpdate, startCatalogUpdates, publicState, applyCatalog, resetToBundled, sanitizeTranslations, SOURCE_URL };
