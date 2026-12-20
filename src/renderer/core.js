'use strict';
// Shared renderer state, DOM helpers, app icons, toasts, the output log and links.
// Loaded as classic scripts in order (see index.html); top-level names are shared across the files.
const api = window.opencrate;
// OpenCrate for Linux (1.6.0): the same interface, with Linux wording and controls.
const IS_LINUX = api && api.platform === 'linux';
function L(windowsText, linuxText) { return IS_LINUX ? linuxText : windowsText; }
function applyPlatformTexts(root = document) {
  if (!IS_LINUX) return;
  document.documentElement.dataset.platform = 'linux';
  for (const el of root.querySelectorAll('[data-linux]')) el.textContent = el.getAttribute('data-linux');
  for (const el of root.querySelectorAll('[data-linux-html]')) el.innerHTML = el.getAttribute('data-linux-html');
  for (const el of root.querySelectorAll('[data-linux-title]')) el.setAttribute('title', el.getAttribute('data-linux-title'));
  for (const el of root.querySelectorAll('[data-linux-aria]')) el.setAttribute('aria-label', el.getAttribute('data-linux-aria'));
  for (const el of root.querySelectorAll('[data-linux-placeholder]')) el.setAttribute('placeholder', el.getAttribute('data-linux-placeholder'));
}
applyPlatformTexts();
const state = {
  catalog: null, view: 'apps', category: 'all', search: '', resourceSearch: '', companionSearch: '', debloatSearch: '', guideSearch: '', settingsSearch: '', plan: [], installing: false, companionSelections: {},
  activeGuide: null, tuneupTab: 'tweaks', tweakDetails: new Set(), cleanupDetails: new Set(), cardDetails: new Set(), autoGroups: [], autoGroupsRunning: false, autoGroupsOpen: false, groupEditor: null, showAdvancedTweaks: false, downloadCounts: {}, showAllCategories: false, appUpdate: null, appUpdateState: null, systemStatus: null, installed: [], installedScanned: false, updates: [], history: [], installedTab: 'apps', updateSelection: new Set(),
  debloat: [], debloatSelection: new Set(), prefs: [], prefsLoaded: false, prefsBusy: new Set(), pickedCategories: new Set(), cleanup: [], cleanupSelection: new Set(), cleanupSizes: {}, cleanupScanning: false, cleanupRunning: false, installFolderGroups: [], installFolderNextIndex: 0, individualPaths: {}, scanning: false,
  operationId: null, cancelRequested: false, paused: false, pauseWaiters: [], modalCancelHandler: null,
  settings: { startupUpdateCheckEnabled: false, launchAtLogin: false, acceptUpdateRestartRisk: false, welcomeGuideCompleted: false, appearance: { theme: 'dark', uiScale: 110, textSize: 'normal', density: 'comfortable', language: 'en', layout: 'dock' } },
  pendingView: null, settingsAppearanceLoaded: false, welcomeGuideIndex: 0, welcomeGuideActive: false, pendingWelcomeGuideStart: false, installConfigSubmitting: false
};
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
function escapeHtml(value = '') { return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function appById(id) { return state.catalog.apps.find((item) => item.id === id); }
function appIconCandidates(item) {
  const urls = [];
  if (item.iconUrl && /^https:\/\//i.test(item.iconUrl)) urls.push(item.iconUrl);
  try {
    const origin = new URL(item.website).origin;
    // Publisher-hosted favicon/logo conventions; the initial remains as a safe fallback.
    for (const path of ['/favicon.ico', '/favicon.png', '/favicon.svg', '/apple-touch-icon.png']) urls.push(`${origin}${path}`);
  } catch { /* malformed website is handled by the app card's fallback */ }
  return [...new Set(urls)];
}
// Icons are remembered once they resolve: re-rendering a card (e.g. after adding it to the
// plan) reuses the URL that worked, decoded synchronously from cache, instead of restarting the
// favicon fallback chain — which used to flash the letter placeholder. Apps whose icons all
// failed keep the letter without retrying every render.
const iconResolved = new Map(); const iconFailed = new Set(); const iconDarkKnown = new Set();
function appIconMarkup(item, compact = false) {
  const mark = escapeHtml(item.mark || (item.name || '?').slice(0, 1));
  const id = String(item.id || '');
  const dark = item.iconTone === 'dark' || iconDarkKnown.has(id);
  const open = `<span class="app-mark${compact ? ' app-mark-compact' : ''}${dark ? ' icon-dark' : ''} mark-${escapeHtml(id)}"><span class="app-mark-fallback">${mark}</span>`;
  if (iconFailed.has(id)) return `${open}</span>`;
  const known = iconResolved.get(id);
  if (known) return `${open}<img data-app-icon data-app-id="${escapeHtml(id)}" data-icon-index="0" src="${escapeHtml(known)}" alt="" decoding="sync" referrerpolicy="no-referrer"></span>`;
  const urls = appIconCandidates(item);
  const attrs = urls.slice(1, 4).map((url, index) => `data-icon-fallback-${index + 1}="${escapeHtml(url)}"`).join(' ');
  return `${open}${urls.length ? `<img data-app-icon data-app-id="${escapeHtml(id)}" data-icon-index="0" ${attrs} src="${escapeHtml(urls[0])}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
}
// Some publishers' favicons are painted on a solid black square (Battle.net, Blender…), which
// looks like a hole in light mode. Where the icon host allows reading pixels (CORS), check the
// corners; such icons get the .icon-dark class, which light mode repaints with a hue-preserving
// inversion (black square → white, logo keeps its colours). Hosts that refuse are left as-is
// unless the catalog marks them with iconTone: 'dark'.
const iconToneCache = new Map();
function probeIconTone(img) {
  const url = img.currentSrc || img.src; const mark = img.closest('.app-mark');
  if (!url || !mark || mark.classList.contains('icon-dark')) return;
  const apply = (dark) => { if (dark) { mark.classList.add('icon-dark'); const appId = img.dataset.appId; if (appId) iconDarkKnown.add(appId); } };
  if (iconToneCache.has(url)) { const known = iconToneCache.get(url); if (known instanceof Promise) known.then(apply); else apply(known); return; }
  const job = new Promise((resolve) => {
    const probe = new Image(); probe.crossOrigin = 'anonymous'; probe.referrerPolicy = 'no-referrer';
    probe.onload = () => {
      try {
        const size = 16; const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(probe, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const spots = [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1], [1, 1], [size - 2, 1], [1, size - 2], [size - 2, size - 2]];
        const dark = spots.filter(([x, y]) => { const i = (y * size + x) * 4; return data[i + 3] > 200 && (data[i] + data[i + 1] + data[i + 2]) / 3 < 48; }).length >= 6;
        resolve(dark);
      } catch { resolve(false); }
    };
    probe.onerror = () => resolve(false);
    probe.src = url;
  });
  iconToneCache.set(url, job);
  job.then((dark) => { iconToneCache.set(url, dark); apply(dark); });
}
function wireAppIcons(root = document) {
  root.querySelectorAll('img[data-app-icon]').forEach((img) => {
    if (img.dataset.wired) return;
    img.dataset.wired = '1';
    const remember = () => { if (img.dataset.appId && img.naturalWidth) iconResolved.set(img.dataset.appId, img.currentSrc || img.src); probeIconTone(img); };
    img.addEventListener('load', remember);
    if (img.complete && img.naturalWidth) remember();
    img.addEventListener('error', () => {
      const nextIndex = Number(img.dataset.iconIndex || 0) + 1;
      const nextUrl = img.dataset[`iconFallback${nextIndex}`];
      if (nextUrl) { img.dataset.iconIndex = String(nextIndex); img.src = nextUrl; }
      else {
        if (img.dataset.appId) { if (iconResolved.has(img.dataset.appId)) iconResolved.delete(img.dataset.appId); else iconFailed.add(img.dataset.appId); }
        img.remove();
      }
    });
  });
}
function notify(message, type = 'info') { if (state.settings && state.settings.toastsEnabled === false && (type === 'info' || type === 'success')) return; const toast = document.createElement('div'); toast.className = `toast ${type}`; toast.textContent = message; $('#toast-region').appendChild(toast); window.setTimeout(() => toast.remove(), 4200); }

// Installation/update output log. Appends are batched once per animation frame
// and the log keeps only its most recent part. Previously each output chunk
// re-serialized the whole, ever-growing log (quadratic work), so long install
// or update queues made the interface progressively slower.
const OUTPUT_LOG_LIMIT = 400000;
const outputLog = { pending: '', length: 0, scroll: false, frame: 0 };
function outputElement() { return document.getElementById('install-output'); }
function flushOutput() {
  outputLog.frame = 0;
  const element = outputElement();
  if (!element || !outputLog.pending) return;
  const text = outputLog.pending; outputLog.pending = '';
  if (outputLog.length + text.length > OUTPUT_LOG_LIMIT) {
    const keep = Math.floor(OUTPUT_LOG_LIMIT * 0.75);
    const combined = `${element.textContent}${text}`;
    const tail = combined.slice(-keep);
    element.textContent = `[Earlier output trimmed to keep OpenCrate responsive.]\n${tail}`;
    outputLog.length = element.textContent.length;
  } else {
    // Extend one text node instead of adding a new node per frame.
    const last = element.lastChild;
    if (last && last.nodeType === Node.TEXT_NODE) last.appendData(text);
    else element.append(text);
    outputLog.length += text.length;
  }
  if (outputLog.scroll) { element.scrollTop = element.scrollHeight; outputLog.scroll = false; }
}
function appendOutput(text, options = {}) {
  const value = text === undefined || text === null ? '' : String(text);
  if (!value && !options.scroll) return;
  outputLog.pending += value;
  if (outputLog.pending.length > OUTPUT_LOG_LIMIT) outputLog.pending = outputLog.pending.slice(-OUTPUT_LOG_LIMIT);
  if (options.scroll) outputLog.scroll = true;
  if (!outputLog.frame) outputLog.frame = window.requestAnimationFrame(flushOutput);
}
function setOutput(text) {
  if (outputLog.frame) { window.cancelAnimationFrame(outputLog.frame); outputLog.frame = 0; }
  outputLog.pending = ''; outputLog.scroll = false;
  const element = outputElement(); if (!element) return;
  const value = String(text ?? '');
  element.textContent = value.length > OUTPUT_LOG_LIMIT ? `[Earlier output trimmed to keep OpenCrate responsive.]\n${value.slice(-OUTPUT_LOG_LIMIT)}` : value;
  outputLog.length = element.textContent.length;
}
function openLink(url) { api.openExternal(url).then((r) => { if (!r.ok) notify(r.message || 'Could not open link.', 'error'); }).catch((e) => notify(e.message, 'error')); }
async function openCatalogSite(appId) {
  const item = appById(appId); if (!item) return;
  let check;
  try { check = await api.checkAppSource(appId); }
  catch (error) {
    const tryAnyway = await askModal({ title: 'Publisher check failed', body: `OpenCrate could not verify ${item.name}'s publisher page: ${error.message}. This may be a temporary network or verification problem. You can still try the saved HTTPS publisher URL.`, confirmText: 'Try publisher page', icon: '⚠' });
    if (tryAnyway) openLink(item.website);
    return;
  }
  const website = check.website || {};
  if (website.reachable) { openLink(check.websiteUrl || item.website); return; }
  const openAnyway = await askModal({ title: 'Publisher page could not be verified', body: `${item.name}: ${website.message || 'The website did not respond.'} It may be offline, moved or blocking automated checks. You can still try opening the publisher page.`, confirmText: 'Open anyway', icon: '⚠' });
  if (openAnyway) openLink(item.website);
}
