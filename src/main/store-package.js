'use strict';
// Microsoft Store (MSIX) build support (1.6.6).
// The Store version runs from C:\Program Files\WindowsApps and is updated by the Store, so
// OpenCrate's own updater, its uninstaller and its startup registration behave differently
// there. Everything that differs asks this module first.
const fs = require('fs');
const path = require('path');

// The Store build declares this alias in its manifest (store/AppxManifest.xml). Windows puts it in
// %LOCALAPPDATA%\Microsoft\WindowsApps, and it is the supported way to start a packaged app from
// a command line or the sign-in Run entry: the program folder itself changes on every update.
const STORE_ALIAS = 'opencrate-app.exe';
const STORE_ID_PATTERN = /^9[A-Z0-9]{11}$/;

// The Store build puts resources/opencrate-store.json next to app.asar
// (store/electron-builder.store.js). It is not inside src/, so Repair's checksums are unaffected.
/** @param {string} [resourcesPath] */
function readStoreMeta(resourcesPath = /** @type {any} */ (process).resourcesPath) {
  try {
    if (!resourcesPath) return null;
    const meta = JSON.parse(fs.readFileSync(path.join(resourcesPath, 'opencrate-store.json'), 'utf8'));
    return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
  } catch { return null; }
}

/** @param {{ platform?: string, windowsStore?: boolean, execPath?: string }} [proc] */
function isStorePackage(proc = /** @type {any} */ (process)) {
  if (!proc || proc.platform !== 'win32') return false;
  if (proc.windowsStore === true) return true;
  return /[\\/]WindowsApps[\\/]/i.test(String(proc.execPath || ''));
}

/** @param {any} [meta] */
function storeProductId(meta = readStoreMeta()) {
  const id = String(meta?.storeId || '').trim().toUpperCase();
  return STORE_ID_PATTERN.test(id) ? id : '';
}

// An https link opens the Store app's product page on Windows (and the web page elsewhere).
/** @param {any} [meta] */
function storeProductUrl(meta = readStoreMeta()) {
  const id = storeProductId(meta);
  return id ? `https://apps.microsoft.com/detail/${id.toLowerCase()}` : '';
}

/** @param {Record<string, string | undefined>} [env] */
function storeAliasPath(env = process.env) {
  const base = env.LOCALAPPDATA || (env.USERPROFILE ? path.win32.join(env.USERPROFILE, 'AppData', 'Local') : '');
  return base ? path.win32.join(base, 'Microsoft', 'WindowsApps', STORE_ALIAS) : '';
}

// The program Windows should start at sign-in. For the Store version that is the alias, because
// the versioned WindowsApps folder disappears with the next Store update.
/** @param {any} [proc] @param {Record<string, string | undefined>} [env] */
function loginItemPath(proc = process, env = process.env) {
  if (!isStorePackage(proc)) return proc.execPath;
  return storeAliasPath(env) || proc.execPath;
}

module.exports = { STORE_ALIAS, STORE_ID_PATTERN, readStoreMeta, isStorePackage, storeProductId, storeProductUrl, storeAliasPath, loginItemPath };
