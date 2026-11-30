'use strict';
// Validation for catalogue data that arrives outside an app release (the signed catalogue
// update). The signature proves who published it; these checks are a second line of defence,
// so even a validly signed file cannot smuggle odd values into package managers, the registry
// or the interface. The same rules run in scripts/catalog.js before anything is signed, and in
// CI, so a mistake is caught on the publisher's machine rather than on users' machines.
//
// Only the data sections travel in an update. Tweak definitions (debloat, tweakPresets) are
// tied to code and always come from the app itself.

const DATA_SECTIONS = ['categories', 'apps', 'browserExtensions', 'recommendations', 'resources', 'guides', 'profiles', 'migration'];
// Why a Windows program needs no Linux counterpart (shown by the migration assistant).
const MIGRATION_REASONS = new Set(['runtime', 'codecs', 'driver', 'built-in', 'windows-tweak', 'package-manager', 'opencrate']);
const LICENSES = new Set(['open-source', 'free', 'freemium', 'paid', 'trial', 'subscription']);
const LIMITS = { string: 4000, array: 3000, depth: 7, apps: 3000 };

const RE = {
  id: /^[a-z0-9][a-z0-9.+_-]{0,79}$/,
  wingetId: /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,127}$/,
  flatpakId: /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/,
  distroPackage: /^[A-Za-z0-9][A-Za-z0-9+._:@-]{0,99}$/,
  chocoId: /^[a-z0-9][a-z0-9.+_-]{0,99}$/i,
  chromeWebStoreId: /^[a-p]{32}$/,
  distroKey: /^(debian|fedora|arch|suse)$/
};
const URL_KEYS = /^(url|website|iconUrl|manifest|link|homepage)$/;

function isHttpsUrl(value) {
  try { const u = new URL(String(value)); return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.'); } catch { return false; }
}

/**
 * Checks the shape of every value: string lengths, array sizes, nesting depth, no control
 * characters, and https-only links. Returns problems as readable strings.
 * @param {unknown} value
 * @param {string} where
 * @param {string[]} problems
 * @param {number} depth
 */
function checkShape(value, where, problems, depth = 0) {
  if (problems.length > 50) return;
  if (depth > LIMITS.depth) { problems.push(`${where}: nested too deeply`); return; }
  if (typeof value === 'string') {
    if (value.length > LIMITS.string) problems.push(`${where}: text is longer than ${LIMITS.string} characters`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/.test(value)) problems.push(`${where}: contains control or bidirectional-override characters`);
    return;
  }
  if (typeof value === 'number') { if (!Number.isFinite(value)) problems.push(`${where}: not a finite number`); return; }
  if (typeof value === 'boolean' || value === null) return;
  if (Array.isArray(value)) {
    if (value.length > LIMITS.array) problems.push(`${where}: more than ${LIMITS.array} items`);
    value.forEach((item, i) => checkShape(item, `${where}[${i}]`, problems, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') { problems.push(`${where}: forbidden key "${key}"`); continue; }
      if (URL_KEYS.test(key) && item !== undefined && item !== null && item !== '' && !isHttpsUrl(item)) problems.push(`${where}.${key}: must be an https:// link`);
      if (key === 'stores' && item && typeof item === 'object') for (const [store, link] of Object.entries(item)) if (!isHttpsUrl(link)) problems.push(`${where}.stores.${store}: must be an https:// link`);
      checkShape(item, `${where}.${key}`, problems, depth + 1);
    }
    return;
  }
  problems.push(`${where}: unsupported value type ${typeof value}`);
}

/**
 * Validates the data sections of a catalogue for one platform.
 * @param {any} data Catalogue object (only DATA_SECTIONS are looked at).
 * @param {'windows'|'linux'} platform
 * @returns {{ ok: boolean, problems: string[], data: Record<string, any> }}
 */
function validateCatalogData(data, platform) {
  const problems = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, problems: ['The catalogue is not an object.'], data: {} };
  const out = {};
  for (const section of DATA_SECTIONS) {
    if (data[section] === undefined) continue;
    out[section] = data[section];
  }
  checkShape(out, 'catalog', problems);
  if (!Array.isArray(out.categories) || !out.categories.length) problems.push('categories: missing or empty');
  if (!Array.isArray(out.apps) || !out.apps.length) problems.push('apps: missing or empty');
  if (problems.length) return { ok: false, problems, data: {} };
  if (out.apps.length > LIMITS.apps) problems.push(`apps: more than ${LIMITS.apps} entries`);

  const categoryIds = new Set();
  out.categories.forEach((c, i) => {
    if (!c || !RE.id.test(String(c.id))) problems.push(`categories[${i}].id: invalid`);
    else if (categoryIds.has(c.id)) problems.push(`categories[${i}].id: duplicate "${c.id}"`);
    else categoryIds.add(c.id);
    if (typeof c?.label !== 'string' || !c.label.trim()) problems.push(`categories[${i}].label: missing`);
  });
  const ids = new Set();
  const checkCommon = (item, where) => {
    if (!item || typeof item !== 'object') { problems.push(`${where}: not an object`); return false; }
    if (!RE.id.test(String(item.id))) problems.push(`${where}.id: invalid "${item.id}"`);
    else if (ids.has(item.id)) problems.push(`${where}.id: duplicate "${item.id}"`);
    else ids.add(item.id);
    for (const key of ['name', 'description']) if (typeof item[key] !== 'string' || !item[key].trim()) problems.push(`${where}.${key}: missing`);
    if (!categoryIds.has(item.category)) problems.push(`${where}.category: unknown "${item.category}"`);
    if (!isHttpsUrl(item.website)) problems.push(`${where}.website: must be an https:// link`);
    if (item.tags !== undefined && (!Array.isArray(item.tags) || item.tags.some((t) => typeof t !== 'string'))) problems.push(`${where}.tags: must be a list of words`);
    if (item.popularity !== undefined && !(Number.isFinite(item.popularity) && item.popularity >= 0 && item.popularity <= 100)) problems.push(`${where}.popularity: must be 0–100`);
    if (item.license !== undefined && !LICENSES.has(item.license)) problems.push(`${where}.license: unknown "${item.license}"`);
    return true;
  };
  out.apps.forEach((app, i) => {
    const where = `apps[${i}] (${app?.id || '?'})`;
    if (!checkCommon(app, where)) return;
    if (app.installId !== undefined) {
      const source = app.source || (platform === 'linux' ? 'flatpak' : 'winget');
      if (platform === 'windows' && !RE.wingetId.test(String(app.installId))) problems.push(`${where}.installId: not a valid WinGet ID`);
      if (platform === 'linux' && source === 'flatpak' && !RE.flatpakId.test(String(app.installId))) problems.push(`${where}.installId: not a valid Flatpak ID`);
      if (platform === 'linux' && source === 'native' && !RE.distroPackage.test(String(app.installId))) problems.push(`${where}.installId: not a valid package name`);
    }
    if (app.source !== undefined && !(platform === 'linux' && ['flatpak', 'native'].includes(app.source))) problems.push(`${where}.source: unknown "${app.source}"`);
    if (app.chocoId !== undefined && !RE.chocoId.test(String(app.chocoId))) problems.push(`${where}.chocoId: invalid`);
    if (app.matchNames !== undefined && (!Array.isArray(app.matchNames) || app.matchNames.some((n) => typeof n !== 'string' || !n.trim() || n.length > 80))) problems.push(`${where}.matchNames: must be a list of names`);
    if (app.storePackages !== undefined && (platform !== 'windows' || !Array.isArray(app.storePackages) || app.storePackages.some((n) => !/^(?:[0-9A-Z]{12}|[A-Za-z0-9][A-Za-z0-9.-]{2,99})$/.test(String(n))))) problems.push(`${where}.storePackages: must be Microsoft Store package names (Publisher.App) or Store IDs`);
    if (app.iconUrl !== undefined && !isHttpsUrl(app.iconUrl)) problems.push(`${where}.iconUrl: must be an https:// link`);
    if (app.packages !== undefined) {
      if (platform !== 'linux' || !app.packages || typeof app.packages !== 'object' || Array.isArray(app.packages)) problems.push(`${where}.packages: not allowed here`);
      else for (const [distro, list] of Object.entries(app.packages)) {
        if (!RE.distroKey.test(distro)) problems.push(`${where}.packages.${distro}: unknown distribution family`);
        for (const name of String(list).split(/\s+/).filter(Boolean)) if (!RE.distroPackage.test(name)) problems.push(`${where}.packages.${distro}: invalid package name "${name}"`);
      }
    }
  });
  (out.browserExtensions || []).forEach((ext, i) => {
    const where = `browserExtensions[${i}] (${ext?.id || '?'})`;
    if (!checkCommon(ext, where)) return;
    if (ext.chromeWebStoreId !== undefined && !RE.chromeWebStoreId.test(String(ext.chromeWebStoreId))) problems.push(`${where}.chromeWebStoreId: invalid`);
  });
  const appIds = new Set(out.apps.map((a) => a.id));
  (out.profiles || []).forEach((p, i) => {
    if (!p || !RE.id.test(String(p.id))) problems.push(`profiles[${i}].id: invalid`);
    for (const id of p?.apps || []) if (!appIds.has(id)) problems.push(`profiles[${i}] (${p.id}): unknown app "${id}"`);
  });
  if (out.recommendations !== undefined) {
    if (!out.recommendations || typeof out.recommendations !== 'object' || Array.isArray(out.recommendations)) problems.push('recommendations: must be an object');
    else for (const [appId, list] of Object.entries(out.recommendations)) if (!Array.isArray(list)) problems.push(`recommendations.${appId}: must be a list`);
  }
  // Windows → Linux migration data (Linux catalogue only): Windows catalogue id → Linux app ids.
  if (out.migration !== undefined) {
    const m = out.migration;
    if (!m || typeof m !== 'object' || Array.isArray(m)) problems.push('migration: must be an object');
    else {
      for (const [winId, list] of Object.entries(m.alternatives || {})) {
        if (!RE.id.test(winId)) problems.push(`migration.alternatives: invalid id "${winId}"`);
        if (!Array.isArray(list)) { problems.push(`migration.alternatives.${winId}: must be a list`); continue; }
        for (const id of list) if (!appIds.has(id)) problems.push(`migration.alternatives.${winId}: unknown app "${id}"`);
      }
      for (const [winId, reason] of Object.entries(m.notNeeded || {})) if (!RE.id.test(winId) || !MIGRATION_REASONS.has(reason)) problems.push(`migration.notNeeded.${winId}: invalid`);
      for (const [winId, link] of Object.entries(m.web || {})) if (!RE.id.test(winId) || !isHttpsUrl(link)) problems.push(`migration.web.${winId}: must be an https:// link`);
      if (m.noEquivalent !== undefined && (!Array.isArray(m.noEquivalent) || m.noEquivalent.some((id) => !RE.id.test(String(id))))) problems.push('migration.noEquivalent: must be a list of ids');
    }
  }
  for (const section of ['guides', 'resources']) (out[section] || []).forEach((x, i) => { if (!x || !RE.id.test(String(x.id))) problems.push(`${section}[${i}].id: invalid`); });
  return { ok: problems.length === 0, problems: problems.slice(0, 50), data: problems.length ? {} : out };
}

module.exports = { validateCatalogData, isHttpsUrl, DATA_SECTIONS, MIGRATION_REASONS };
