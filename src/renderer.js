'use strict';
const api = window.opencrate;
const state = {
  catalog: null, view: 'apps', category: 'all', search: '', resourceSearch: '', companionSearch: '', debloatSearch: '', guideSearch: '', settingsSearch: '', plan: [], installing: false, companionSelections: {},
  activeGuide: null, tuneupTab: 'tweaks', autoGroups: [], autoGroupsRunning: false, autoGroupsOpen: false, groupEditor: null, showAdvancedTweaks: false, downloadCounts: {}, showAllCategories: false, appUpdate: null, appUpdateState: null, systemStatus: null, installed: [], installedScanned: false, updates: [], history: [], installedTab: 'apps', updateSelection: new Set(),
  debloat: [], debloatSelection: new Set(), prefs: [], prefsLoaded: false, prefsBusy: new Set(), pickedCategories: new Set(), cleanup: [], cleanupSelection: new Set(), cleanupSizes: {}, cleanupScanning: false, cleanupRunning: false, installFolderGroups: [], installFolderNextIndex: 0, individualPaths: {}, scanning: false,
  operationId: null, cancelRequested: false, paused: false, pauseWaiters: [], modalCancelHandler: null,
  settings: { startupUpdateCheckEnabled: false, acceptUpdateRestartRisk: false, welcomeGuideCompleted: false, appearance: { theme: 'dark', uiScale: 110, textSize: 'normal', density: 'comfortable', language: 'en', layout: 'classic' } },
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
const LAYOUTS = ['classic', 'dock', 'rail', 'gallery'];
const DEFAULT_APPEARANCE = { theme: 'dark', uiScale: 110, textSize: 'normal', density: 'comfortable', language: 'en', layout: 'classic' };
const selectedLayoutChoice = () => document.querySelector('input[name="layout-choice"]:checked')?.value || 'classic';
function setLayoutChoice(layout) { const input = document.querySelector(`input[name="layout-choice"][value="${LAYOUTS.includes(layout) ? layout : 'classic'}"]`); if (input) input.checked = true; }
function readAppearanceControls() {
  return {
    layout: selectedLayoutChoice(),
    theme: $('#theme-select').value,
    uiScale: Number($('#ui-scale').value),
    textSize: $('#text-size-select').value,
    density: $('#density-select').value,
    language: $('#language-select').value
  };
}
function appearanceIsDirty() {
  if (!state.settingsAppearanceLoaded || !state.settings.appearance) return false;
  const draft = readAppearanceControls();
  const saved = state.settings.appearance;
  return ['theme', 'uiScale', 'textSize', 'density', 'language', 'layout'].some((key) => draft[key] !== (saved[key] ?? DEFAULT_APPEARANCE[key]));
}
function updateAppearanceSaveState() {
  const dirty = appearanceIsDirty();
  $('#save-appearance').disabled = !dirty;
  $('#discard-appearance').disabled = !dirty;
  $('#appearance-save-status').textContent = dirty
    ? 'Unsaved changes — these settings take effect only after you save.'
    : 'All appearance settings are saved.';
  $('#appearance-save-status').classList.toggle('is-dirty', dirty);
  $('.appearance-save-bar')?.classList.toggle('is-dirty', dirty);
}
function updateNavState() {
  const key = state.view;
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.view === key));
  const labels = { apps: state.category === 'installed' ? 'EXPLORE TOOLS · INSTALLED' : 'EXPLORE TOOLS', debloat: 'WINDOWS TUNE-UP', resources: 'FREE & OPEN LIBRARY', guides: 'GUIDES & LEARN', settings: 'SETTINGS', about: 'ABOUT OPENCRATE' };
  $('#crumb-label').textContent = labels[key] || 'WORKSPACE';
  updatePlanVisibility();
}
// The X on the installation plan hides the whole panel; the workspace widens and a topbar button brings it back.
function updatePlanVisibility() {
  // Dock and Gallery keep the plan on screen as a dock or basket, so it is never closed there.
  const showPlan = state.view === 'apps' && (floatingPlanLayout() || !state.planClosed);
  $('#plan-panel').classList.toggle('panel-visible', showPlan);
  $('.app-shell').classList.toggle('plan-hidden', !showPlan);
  $('.app-shell').classList.toggle('plan-closed', !showPlan);
  $('#plan-reopen').classList.toggle('hidden', !(state.view === 'apps' && state.planClosed) || floatingPlanLayout());
  document.documentElement.dataset.view = state.view;
}
function setPlanClosed(closed) { state.planClosed = Boolean(closed); updatePlanVisibility(); }
function commitView(view) {
  if (view === 'installed') { state.category = 'installed'; renderCategories(); renderApps(); view = 'apps'; if (!state.installedScanned && !state.scanning && state.systemStatus?.winget) scanInstalled(); }
  state.view = view;
  $$('.view').forEach((el) => el.classList.toggle('active', el.id === `view-${view}`));
  updateNavState();
  if (view === 'apps' && state.category === 'installed') loadHistory().catch(() => {});
  updateScanIndicators();
  if (view === 'debloat') setTuneupTab(state.tuneupTab);
  if (view === 'settings') loadSettings();
  if (state.pendingWelcomeGuideStart && view === 'apps') { state.pendingWelcomeGuideStart = false; window.setTimeout(startWelcomeTour, 0); }
}
function setView(view) {
  if (view === 'installed') { if (state.view === 'apps') { selectCategory('installed'); return true; } }
  if (view === state.view) return true;
  if (state.view === 'settings' && appearanceIsDirty()) {
    state.pendingView = view;
    $('#settings-unsaved-backdrop').classList.remove('hidden');
    return false;
  }
  commitView(view);
  return true;
}

function renderProfiles() {
  $('#profile-list').innerHTML = state.catalog.profiles.map((p) => `<button class="profile-button" data-profile="${escapeHtml(p.id)}"><span class="profile-swatch">✳</span><span>${escapeHtml(p.name)}</span><span class="profile-arrow">↗</span></button>`).join('');
}
function renderCategories() {
  const total = state.catalog.apps.length + (state.catalog.browserExtensions || []).length;
  // "Installed" is set apart at the start of the row and highlighted so it is easy to find.
  const installedCount = state.installedScanned ? `<b>${state.installed.length}</b>` : (state.scanning ? '<span class="chip-scanning" aria-label="Scanning"></span>' : '');
  const installedChip = `<button class="filter-chip chip-installed ${isCategoryActive('installed') ? 'selected' : ''}" data-category="installed" aria-pressed="${isCategoryActive('installed')}" title="${state.category === 'installed' ? 'Click again to show all tools' : 'Apps detected on this PC'}">Installed${installedCount}</button>`;
  const multi = activeCatalogCategories().length > 1;
  $('#category-filters').dataset.multiselect = multi ? 'true' : 'false';
  $('#category-filters').innerHTML = installedChip + state.catalog.categories.map((cat) => {
    const count = cat.id === 'all' ? total : cat.id === 'browser-extensions' ? (state.catalog.browserExtensions || []).length : state.catalog.apps.filter((item) => item.category === cat.id).length;
    const active = isCategoryActive(cat.id);
    const extra = !SIMPLE_CATEGORIES.has(cat.id) && !active;
    return `<button class="filter-chip ${active ? 'selected' : ''}${extra ? ' chip-extra' : ''}" data-category="${escapeHtml(cat.id)}" aria-pressed="${active}">${escapeHtml(cat.label)}${count ? `<b>${count}</b>` : ''}</button>`;
  }).join('') + `<button class="filter-chip chip-more" type="button" id="more-categories" aria-expanded="${state.showAllCategories ? 'true' : 'false'}">${state.showAllCategories ? 'Fewer categories' : 'More categories'}</button>`;
  $('#category-filters').classList.toggle('show-all', Boolean(state.showAllCategories));
}
// Simple mode shows these categories up front; the rest sit behind "More categories".
const SIMPLE_CATEGORIES = new Set(['all', 'essentials', 'communication', 'media', 'privacy', 'creative', 'music', 'gaming']);
function selectCategory(id) {
  // Selecting a single category resets any multiselection to just that one (unless it is a special mode).
  state.pickedCategories = id === 'all' || id === 'installed' ? new Set() : new Set([id]);
  state.category = id === 'installed' ? 'installed' : id === 'all' ? 'all' : 'catalog';
  renderCategories(); renderApps(); updateNavState();
  if (id === 'installed') {
    loadHistory().catch(() => {});
    if (!state.installedScanned && !state.scanning && state.systemStatus?.winget) scanInstalled();
  }
}
// Multiselect: a chip click adds or removes that category from the active filter.
function toggleCategory(id) {
  if (id === 'all') { selectCategory('all'); return; }
  if (id === 'installed') { selectCategory(state.category === 'installed' ? 'all' : 'installed'); return; }
  const picked = state.category === 'catalog' ? new Set(state.pickedCategories) : new Set();
  if (picked.has(id)) picked.delete(id); else picked.add(id);
  if (!picked.size) { selectCategory('all'); return; }
  state.pickedCategories = picked;
  state.category = 'catalog';
  renderCategories(); renderApps(); updateNavState();
}
// A category chip is active when it is the current exclusive mode or part of the multiselection.
function isCategoryActive(id) {
  if (id === 'all') return state.category === 'all';
  if (id === 'installed') return state.category === 'installed';
  return state.category === 'catalog' && state.pickedCategories.has(id);
}
function activeCatalogCategories() {
  return state.category === 'catalog' ? [...state.pickedCategories] : [];
}
// Catalog apps detected on this PC, keyed by catalog ID. Rebuilt after every scan.
function indexInstalledCatalog() {
  const map = new Map();
  if (state.installedScanned) for (const app of state.catalog.apps) { const entry = findInstalledCatalogEntry(app); if (entry) map.set(app.id, entry); }
  state.installedByCatalog = map;
}
function installedEntryFor(appId) { return state.installedByCatalog?.get(appId) || null; }
function onInventoryChanged() {
  indexInstalledCatalog();
  // Apps found on the PC cannot stay in the installation plan; their cards offer Repair, Update and Remove instead.
  const removed = state.plan.filter((id) => installedEntryFor(id));
  if (removed.length && !isPlanLocked()) {
    state.plan = state.plan.filter((id) => !installedEntryFor(id));
    renderPlan();
    notify(`${removed.length} app(s) in your plan are already installed and were removed from it.`, 'info');
  }
  renderCategories();
  if (state.view === 'apps') renderApps();
}
function getFilteredApps() {
  const q = state.search.trim().toLowerCase();
  const extensions = (state.catalog.browserExtensions || []).map((item) => ({ ...item, isBrowserExtension: true }));
  const picked = activeCatalogCategories();
  const source = state.category === 'all'
    ? [...state.catalog.apps, ...extensions]
    : picked.includes('browser-extensions') && picked.length === 1
      ? extensions
      : [
          ...state.catalog.apps.filter((item) => picked.includes(item.category)),
          ...(picked.includes('browser-extensions') ? extensions : [])
        ];
  return source.filter((item) => {
    const companionText = item.isBrowserExtension ? '' : (state.catalog.recommendations?.[item.id] || []).map((pick) => `${pick.name} ${pick.description}`).join(' ');
    let text = [item.name, item.publisher, item.kind, item.description, item.strength || '', ...(item.tags || []), ...(item.browsers || []), companionText].join(' ');
    // Also match the translated wording when the interface is not in English.
    if (window.OpenCrateI18n && window.OpenCrateI18n.language !== 'en') text += ` ${[item.kind, item.description, item.strength || '', ...(item.tags || [])].map((part) => window.OpenCrateI18n.translate(part)).join(' ')}`;
    text = text.toLowerCase();
    return !q || text.includes(q);
  });
}
function browserStoreId(appId) {
  return ({ firefox: 'firefox', chrome: 'chrome', brave: 'brave', vivaldi: 'vivaldi', opera: 'opera', 'microsoft-edge': 'edge' })[appId] || null;
}
function getCompanionSelection(appId) {
  if (!state.companionSelections[appId]) state.companionSelections[appId] = [];
  return state.companionSelections[appId];
}
function renderCompanionPanel(app, expanded = false) {
  const picks = state.catalog.recommendations?.[app.id] || [];
  if (!picks.length) return '';
  const selected = getCompanionSelection(app.id);
  const browser = browserStoreId(app.id);
  const visible = picks.filter((pick) => !pick.browsers || !browser || pick.browsers.includes(browser));
  const appCount = selected.filter((id) => visible.some((p) => p.id === id && p.type === 'app')).length;
  const linkCount = selected.filter((id) => visible.some((p) => p.id === id && p.type !== 'app')).length;
  const rows = visible.map((pick) => {
    const checked = selected.includes(pick.id);
    const detail = pick.description || '';
    const displayName = pick.browserNames?.[browser] || pick.name;
    return `<label class="companion-option"><input type="checkbox" data-companion-check="${escapeHtml(app.id)}" value="${escapeHtml(pick.id)}" ${checked ? 'checked' : ''}><span class="companion-copy"><span class="companion-title-line"><strong>${escapeHtml(displayName)}</strong><em>${escapeHtml(pick.badge || (pick.type === 'app' ? 'APP' : 'LINK'))}</em></span><small>${escapeHtml(detail)}</small></span></label>`;
  }).join('');
  return `<details class="companion-panel"${expanded ? ' open' : ''}><summary><span class="companion-cta-left"><span class="companion-cta-icon">✦</span><span class="companion-cta-copy"><strong>Explore companion picks</strong><small>Discover add-ons, useful tools & integrations</small></span></span><span class="companion-cta-right"><b>${visible.length} OPTIONS</b><span class="companion-chevron">⌄</span></span></summary><div class="companion-content"><div class="companion-list">${rows}</div><div class="companion-actions"><button class="mini-action companion-add" data-add-companions="${escapeHtml(app.id)}" ${appCount ? '' : 'disabled'}>Add selected apps${appCount ? ` (${appCount})` : ''}</button><button class="mini-action companion-open" data-open-companions="${escapeHtml(app.id)}" ${linkCount ? '' : 'disabled'}>Open selected links${linkCount ? ` (${linkCount})` : ''}</button></div><p class="companion-footnote">Curated workflow ideas, not usage tracking. App picks join your installation plan; extensions and add-ons open in their publisher or selected app for your approval.</p></div></details>`;
}
function updateCompanionActions(appId, root = document) {
  const selected = getCompanionSelection(appId);
  const picks = state.catalog.recommendations?.[appId] || [];
  const appCount = selected.filter((id) => picks.some((p) => p.id === id && p.type === 'app')).length;
  const linkCount = selected.filter((id) => picks.some((p) => p.id === id && p.type !== 'app')).length;
  const add = root.querySelector(`[data-add-companions="${CSS.escape(appId)}"]`);
  const open = root.querySelector(`[data-open-companions="${CSS.escape(appId)}"]`);
  if (add) { add.disabled = !appCount; add.textContent = `Add selected apps${appCount ? ` (${appCount})` : ''}`; }
  if (open) { open.disabled = !linkCount; open.textContent = `Open selected links${linkCount ? ` (${linkCount})` : ''}`; }
}
function renderInstalledCardFoot(item, entry) {
  const version = entry.version && entry.version !== 'Unknown' ? ` · ${escapeHtml(entry.version)}` : '';
  const id = entry.id || '';
  const update = id ? state.updates.find((u) => (u.id || '').toLowerCase() === id.toLowerCase()) : null;
  let actions;
  if (id) {
    actions = `<button class="mini-action" data-card-action="update" ${update ? `title="Update to ${escapeHtml(update.available || 'the latest version')}"` : 'disabled title="No update available"'}>${update ? 'Update' : 'Up to date'}</button><button class="mini-action" data-card-action="repair">Repair</button><button class="mini-action mini-action-danger" data-card-action="remove">Remove</button>${entry.rollbackVersion ? `<button class="mini-action" data-revert-package="${escapeHtml(id)}" title="Restore recorded version ${escapeHtml(entry.rollbackVersion)}">Revert to ${escapeHtml(entry.rollbackVersion)}</button>` : ''}`;
  } else if (entry.canUninstall && entry.registryPath) {
    actions = `<span class="card-hint" title="This copy is not managed by WinGet, so Repair and Update are not available.">Not managed by WinGet</span><button class="mini-action mini-action-danger" data-card-action="remove">Remove</button>`;
  } else {
    actions = `<span class="card-hint">Not managed by WinGet</span><button class="mini-action" data-card-action="settings">Windows Settings</button>`;
  }
  return `<div class="card-foot"><span class="installed-badge">INSTALLED${version}</span><div class="card-actions">${actions}</div></div>`;
}
function renderApps() {
  const installedView = state.category === 'installed';
  // One Explore section: the Installed category only adds its toolbar and history around the same card grid.
  syncInstalledPanels();
  $('#tool-count').textContent = state.catalog.apps.length + (state.catalog.browserExtensions || []).length;
  updateScanIndicators();
  if (installedView) { renderInstalled(); return; }
  $('#apps-empty-title').textContent = 'No tools found';
  $('#apps-empty-text').textContent = 'Try another search term or category.';
  const apps = getFilteredApps();
  const picked = activeCatalogCategories();
  const labelFor = (id) => state.catalog.categories.find((c) => c.id === id)?.label || id;
  const categoryLabel = picked.length > 1 ? `${picked.length} categories` : labelFor(picked[0] || state.category);
  $('#results-summary').textContent = state.category === 'all' ? `${apps.length} tools · all categories`
    : (picked.length === 1 && picked[0] === 'browser-extensions') ? `${apps.length} browser plugins · ${categoryLabel}` : `${apps.length} tools · ${categoryLabel}`;
  $('#apps-empty').classList.toggle('hidden', apps.length !== 0);
  $('#apps-grid').innerHTML = apps.map(renderAppCard).join('');
  wireAppIcons($('#apps-grid'));
}
function renderAppCard(item) {
    const tags = (item.tags || []).slice(0, 3).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('');
    if (item.isBrowserExtension) {
      const browsers = (item.browsers || []).map((browser) => browser.toUpperCase()).join(' · ');
      return `<article class="app-card browser-plugin-card" tabindex="0" data-card-kind="browser-plugin" aria-label="Open ${escapeHtml(item.name)} project page"><div class="card-head">${appIconMarkup(item)}<span class="app-kind">BROWSER PLUGIN</span><button class="more-button" data-open-extension="${escapeHtml(item.id)}" title="Official project page">↗</button></div><h3>${escapeHtml(item.name)}</h3><div class="publisher">BY ${escapeHtml((item.publisher || '').toUpperCase())}</div><p class="app-description">${escapeHtml(item.description)}</p><div class="tag-row">${tags}</div><div class="card-spacer"></div><div class="browser-support"><span>SUPPORTED BROWSERS</span><small>${escapeHtml(browsers)}</small></div><div class="card-foot"><span class="source-label"><i></i>REVIEW & INSTALL YOURSELF</span><span class="plan-state">Opens project page ↗</span></div></article>`;
    }
    const installed = installedEntryFor(item.id);
    const added = !installed && state.plan.includes(item.id);
    const label = installed ? `${escapeHtml(item.name)} is installed` : (added ? `Remove ${escapeHtml(item.name)} from the installation plan` : `Add ${escapeHtml(item.name)} to the installation plan`);
    const foot = installed
      ? renderInstalledCardFoot(item, installed)
      : `<div class="card-foot"><span class="source-label"><i></i>${item.installId && !item.manual ? 'WINGET PACKAGE' : 'PUBLISHER LINK'}</span><span class="plan-state">${added ? '✓ In your plan' : 'Click to add'}</span></div>`;
    return `<article class="app-card${added ? ' in-plan' : ''}${installed ? ' is-installed' : ''}" tabindex="0" data-card-app="${escapeHtml(item.id)}"${installed ? ' data-card-installed="1"' : ''} aria-label="${label}"${installed ? '' : ` aria-pressed="${added}"`}><div class="card-head">${appIconMarkup(item)}<span class="app-kind">${escapeHtml(item.kind)}</span><button class="more-button" data-open-site="${escapeHtml(item.id)}" title="Publisher website">↗</button></div><h3>${escapeHtml(item.name)}</h3><div class="publisher">BY ${escapeHtml((item.publisher || '').toUpperCase())}${downloadBadge(item)}</div><p class="app-description">${escapeHtml(item.description)}</p>${item.strength ? `<div class="strength-note"><strong>Strength:</strong> ${escapeHtml(item.strength)}</div>` : ''}<div class="tag-row">${tags}</div>${item.notice ? `<div class="card-notice">ⓘ ${escapeHtml(item.notice)}</div>` : ''}<div class="card-spacer"></div>${renderCompanionPanel(item)}${foot}</article>`;
}
function addSelectedCompanionApps(appId) {
  if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; }
  const picks = state.catalog.recommendations?.[appId] || [];
  const selected = getCompanionSelection(appId);
  const candidates = picks.filter((p) => selected.includes(p.id) && p.type === 'app').map((p) => p.target).filter((id) => appById(id));
  const targets = candidates.filter((id) => !installedEntryFor(id));
  if (candidates.length > targets.length) notify(`${candidates.length - targets.length} selected companion app(s) are already installed.`, 'info');
  const before = state.plan.length;
  state.plan = [...new Set([...state.plan, ...targets])];
  renderPlan(); renderApps(); refreshOpenInstallConfig();
  const count = state.plan.length - before;
  notify(count ? `${count} companion app(s) added to your plan.` : 'Those companion apps are already in your plan.', count ? 'success' : 'info');
}
async function openSelectedCompanionLinks(appId) {
  const picks = state.catalog.recommendations?.[appId] || [];
  const selected = getCompanionSelection(appId);
  const browser = browserStoreId(appId);
  const targets = picks.filter((p) => selected.includes(p.id) && p.type !== 'app');
  const needsHost = targets.some((p) => p.type === 'extension' || p.type === 'stremio');
  let hostInstalled = true;
  if (needsHost) {
    let inventory = state.installed;
    try { const scan = await api.scanInstalled(); if (scan.ok) { inventory = scan.items || []; state.installed = inventory; } } catch { /* ask before proceeding if inventory cannot be verified */ }
    const hostApp = appById(appId);
    const normalized = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const hostNameKey = normalized(hostApp?.name);
    hostInstalled = Boolean(hostApp && inventory.some((entry) => (hostApp.installId && entry.id && entry.id.toLowerCase() === hostApp.installId.toLowerCase()) || normalized(entry.name) === hostNameKey || (hostNameKey && normalized(entry.name).includes(hostNameKey)) || (entry.catalogId && entry.catalogId === hostApp.id)));
    if (!hostInstalled) {
      const hostName = hostApp?.name || 'the related application';
      const proceed = await askModal({ title: `${hostName} may not be installed`, body: `Some selected companion picks need ${hostName} (or the browser represented by this card) to already be installed. OpenCrate can open available public pages in your default browser, but the extension or integration cannot be installed or activated until the host app is installed. Continue anyway?`, confirmText: 'Open selected links', cancelText: 'Go back', icon: 'ⓘ' });
      if (!proceed) return;
    }
  }
  let opened = 0; let failed = 0; let stremioHostFallbackOpened = false;
  for (const pick of targets) {
    try {
      let result;
      if (pick.type === 'stremio') {
        if (hostInstalled) result = await api.installStremioAddon(pick.manifest);
        else if (!stremioHostFallbackOpened) { result = await api.openExternal(appById(appId)?.website); stremioHostFallbackOpened = true; }
        else { continue; }
      } else if (pick.type === 'extension') {
        if (!browser) { failed++; continue; }
        const url = pick.stores?.[browser] || pick.url;
        result = hostInstalled ? await api.openBrowserUrl({ browser, url }) : await api.openExternal(url);
        if (!result?.ok) { failed++; continue; }
      } else if (pick.url) result = await api.openExternal(pick.url);
      else { failed++; continue; }
      if (result?.ok) opened++; else failed++;
    } catch { failed++; }
  }
  if (opened) notify(`Opened ${opened} selected publisher/store page(s). Complete any installation or sign-in in the app or browser.`, 'success');
  if (failed) notify(`${failed} selected item(s) could not be opened.`, 'warning');
}
function renderPlan() {
  const items = state.plan.map(appById).filter(Boolean);
  $('#plan-count').textContent = items.length;
  const clearButton = $('#plan-clear-all');
  if (clearButton) {
    if (items.length && planUndo) { window.clearTimeout(planUndo.timer); planUndo = null; }
    const undo = Boolean(planUndo) && !items.length;
    clearButton.textContent = undo ? 'Undo' : 'Remove all';
    clearButton.title = undo ? 'Put the removed apps back' : 'Remove every app from the installation plan';
    clearButton.classList.toggle('is-undo', undo);
    clearButton.disabled = (!items.length && !undo) || isPlanLocked();
  }
  $('#plan-reopen-count').textContent = items.length;
  $('#plan-intro').textContent = items.length ? 'Review your picks, group them and choose where they should go.' : 'Build a setup that fits the way you use your PC.';
  $('#install-selected').disabled = !items.length || state.installing;
  $('#install-selected').textContent = state.installing ? 'Installation in progress…' : 'Choose install options →';
  $('#plan-items').innerHTML = items.length ? items.map((item) => `<div class="plan-item">${appIconMarkup(item, true)}<div class="plan-item-copy"><strong>${escapeHtml(item.name)}</strong><small>${item.installId && !item.manual ? 'Ready for WinGet' : 'Publisher download'}</small></div><button class="plan-open" data-plan-open="${escapeHtml(item.id)}" aria-label="Open publisher page">↗</button><button class="remove-plan" data-remove="${escapeHtml(item.id)}" aria-label="Remove">×</button></div>`).join('') : `<div class="plan-empty"><div>＋</div><strong>Your list is empty</strong><p>Add tools from the catalog to create a setup plan.</p></div>`;
  wireAppIcons($('#plan-items'));
  updatePlanScrollHints();
}
// Dock layout: the plan row scrolls sideways. A vertical mouse wheel scrolls it left/right,
// and soft fades show when there are more icons off either edge.
function updatePlanScrollHints() {
  const list = $('#plan-items'); if (!list) return;
  const scrollable = list.scrollWidth > list.clientWidth + 2;
  list.classList.toggle('is-scrollable', scrollable);
  list.classList.toggle('at-start', scrollable && list.scrollLeft <= 2);
  list.classList.toggle('at-end', scrollable && list.scrollLeft + list.clientWidth >= list.scrollWidth - 2);
}
function wirePlanScroller() {
  const list = $('#plan-items'); if (!list) return;
  list.addEventListener('wheel', (event) => {
    if (document.documentElement.dataset.layout !== 'dock') return;
    if (list.scrollWidth <= list.clientWidth + 2) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    list.scrollBy({ left: delta * (event.deltaMode === 1 ? 32 : 1), behavior: 'auto' });
  }, { passive: false });
  list.addEventListener('scroll', updatePlanScrollHints, { passive: true });
  list.addEventListener('transitionend', updatePlanScrollHints);
  window.addEventListener('resize', updatePlanScrollHints);
}
function isPlanLocked() { return Boolean(state.installing || state.operationId || state.installConfigSubmitting); }
function refreshOpenInstallConfig() {
  const backdrop = $('#install-config-backdrop');
  if (!backdrop || backdrop.classList.contains('hidden')) return;
  renderIndividualPaths();
  renderInstallFolderGroups();
}
function addToPlan(id) { if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; } if (installedEntryFor(id)) { notify(`${appById(id)?.name || 'This app'} is already installed. Use Repair, Update or Remove on its card.`, 'info'); return; } if (!state.plan.includes(id)) state.plan.push(id); renderPlan(); renderApps(); refreshOpenInstallConfig(); const item = appById(id); if (item) notify(`${item.name} added to your plan.`); }
// "Remove all" empties the installation plan in one click; for a few seconds afterwards the
// same button offers Undo, in case it was pressed by mistake.
let planUndo = null;
function clearPlan() {
  if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; }
  if (planUndo && !state.plan.length) { state.plan = planUndo.ids; window.clearTimeout(planUndo.timer); planUndo = null; renderPlan(); renderApps(); refreshOpenInstallConfig(); notify('Installation plan restored.', 'success'); return; }
  if (!state.plan.length) return;
  const ids = [...state.plan]; state.plan = [];
  if (planUndo) window.clearTimeout(planUndo.timer);
  planUndo = { ids, timer: window.setTimeout(() => { planUndo = null; renderPlan(); }, 8000) };
  renderPlan(); renderApps(); refreshOpenInstallConfig();
  notify(`Removed ${ids.length} app(s) from the installation plan.`, 'info');
}
function removeFromPlan(id) { if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; } state.plan = state.plan.filter((x) => x !== id); renderPlan(); renderApps(); refreshOpenInstallConfig(); }
function renderResources() {
  const q = state.resourceSearch.trim().toLowerCase();
  const list = state.catalog.resources.filter((r) => [r.name, r.category, r.description, r.kind].join(' ').toLowerCase().includes(q));
  $('#resource-grid').innerHTML = list.map((item, i) => `<article class="resource-card" tabindex="0" data-resource-card="${escapeHtml(item.id)}" aria-label="Open ${escapeHtml(item.name)} source"><div class="resource-top"><span class="resource-number">${String(i + 1).padStart(2, '0')}</span><span class="resource-badge">${escapeHtml(item.badge || 'OPEN RESOURCE')}</span></div><div class="resource-symbol">${['⌕', '♫', '✧', '▧', '▶', '✳', '◈', '⇣'][i % 8]}</div><div class="resource-category">${escapeHtml((item.category || '').toUpperCase())}</div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.description)}</p><div class="resource-foot"><span>${escapeHtml(item.kind || '')}</span><button data-resource-open="${escapeHtml(item.id)}">Visit source ↗</button></div></article>`).join('') || '<div class="empty-resource">No sources match that search.</div>';
}
function renderGuides() {
  const q = state.guideSearch.trim().toLowerCase();
  const guides = state.catalog.guides.filter((g) => [g.title, g.summary, g.time, ...(g.steps || [])].join(' ').toLowerCase().includes(q));
  $('#guide-list').innerHTML = guides.map((g, i) => `<button class="guide-row ${state.activeGuide === g.id ? 'selected' : ''}" data-guide="${escapeHtml(g.id)}"><span class="guide-index">${String(i + 1).padStart(2, '0')}</span><span class="guide-row-copy"><strong>${escapeHtml(g.title)}</strong><small>${escapeHtml(g.summary)}</small></span><span class="guide-time">${escapeHtml(g.time || '')} ↗</span></button>`).join('') || '<div class="empty-panel">No guides match your search.</div>';
  if (state.activeGuide && guides.some((g) => g.id === state.activeGuide)) showGuide(state.activeGuide);
}
function showGuide(id) {
  const g = state.catalog.guides.find((x) => x.id === id); if (!g) return;
  state.activeGuide = id; $$('.guide-row').forEach((e) => e.classList.toggle('selected', e.dataset.guide === id));
  $('#guide-detail').innerHTML = `<div class="detail-topline"><span>FIELD NOTE / ${escapeHtml((g.time || '').toUpperCase())}</span><span>OPENCRATE GUIDE</span></div><h2>${escapeHtml(g.title)}</h2><p class="guide-lede">${escapeHtml(g.summary)}</p><ol class="guide-steps">${g.steps.map((s, i) => `<li><span>${String(i + 1).padStart(2, '0')}</span><p>${escapeHtml(s)}</p></li>`).join('')}</ol><div class="guide-bottom"><span>KEEP THIS GUIDE HANDY</span><button class="copy-guide" data-copy-guide="${escapeHtml(id)}">Copy checklist ↗</button></div>`;
}
function applyProfile(id) {
  if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; }
  const profile = state.catalog.profiles.find((p) => p.id === id); if (!profile) return;
  const alreadyInstalled = profile.apps.filter((appId) => installedEntryFor(appId)).length;
  state.plan = [...new Set([...state.plan, ...profile.apps.filter((appId) => !installedEntryFor(appId))])]; setView('apps'); state.category = 'all'; state.pickedCategories = new Set(); updateNavState();
  if (alreadyInstalled) notify(`${alreadyInstalled} app(s) from this profile are already installed and were not added.`, 'info'); state.search = ''; $('#search-input').value = ''; renderCategories(); renderApps(); renderPlan(); notify(`${profile.name} added to your setup plan.`);
}
function showModal({ title, body, confirmText = 'Continue', icon = '!' }, onConfirm) {
  $('#modal-title').textContent = title; $('#modal-body').textContent = body; $('#modal-confirm').textContent = confirmText; $('#modal-icon').textContent = icon; $('#modal-cancel').textContent = 'Cancel'; $('#modal-skip').classList.add('hidden'); $('#modal-backdrop').classList.remove('hidden');
  const close = () => $('#modal-backdrop').classList.add('hidden');
  $('#modal-close').onclick = close; $('#modal-cancel').onclick = close;
  $('#modal-confirm').onclick = async () => { close(); if (onConfirm) { try { await onConfirm(); } catch (error) { notify(error.message || 'Action failed.', 'error'); } } };
}
function askModal(options) {
  return new Promise((resolve) => {
    showModal(options, null);
    let resolved = false;
    const finish = (value) => { if (resolved) return; resolved = true; $('#modal-backdrop').classList.add('hidden'); $('#modal-skip').classList.add('hidden'); state.modalCancelHandler = null; resolve(value); };
    $('#modal-cancel').textContent = options.cancelText || 'Cancel';
    $('#modal-confirm').classList.toggle('modal-danger-confirm', Boolean(options.confirmDanger));
    $('#modal-skip').textContent = options.skipText || 'Skip';
    $('#modal-skip').classList.toggle('hidden', !options.skipText);
    $('#modal-confirm').onclick = () => finish(true);
    $('#modal-skip').onclick = () => finish('skip');
    $('#modal-close').onclick = () => finish(false);
    $('#modal-cancel').onclick = () => finish(false);
    state.modalCancelHandler = () => finish(false);
    $('#modal-backdrop').onclick = (event) => { if (event.target.id === 'modal-backdrop') finish(false); };
  });
}
function askPackageVersionChoice({ title, body, versions, allowAllVersions = false }) {
  return new Promise((resolve) => {
    const rows = Array.isArray(versions) ? versions : [];
    const row = $('#modal-choice-row');
    const select = $('#modal-choice-select');
    $('#modal-title').textContent = title;
    $('#modal-body').textContent = body;
    $('#modal-icon').textContent = '⚠';
    $('#modal-confirm').textContent = rows.some((entry) => entry.version !== 'Unknown') ? 'Use selected version' : 'Continue';
    $('#modal-cancel').textContent = 'Cancel';
    $('#modal-skip').textContent = 'Uninstall all versions';
    $('#modal-skip').classList.toggle('hidden', !allowAllVersions);
    $('#modal-skip').classList.toggle('modal-danger-option', allowAllVersions);
    select.innerHTML = rows.map((entry, index) => `<option value="${index}">${escapeHtml(entry.version)}${entry.source ? ` · ${escapeHtml(entry.source)}` : ''}</option>`).join('');
    row.classList.remove('hidden');
    $('#modal-backdrop').classList.remove('hidden');
    let resolved = false;
    const finish = (value) => {
      if (resolved) return;
      resolved = true;
      $('#modal-backdrop').classList.add('hidden');
      row.classList.add('hidden');
      $('#modal-skip').classList.add('hidden');
      $('#modal-skip').classList.remove('modal-danger-option');
      $('#modal-backdrop').onclick = null;
      state.modalCancelHandler = null;
      resolve(value);
    };
    $('#modal-confirm').onclick = () => {
      const chosen = rows[Number(select.value)] || null;
      if (!chosen || chosen.version === 'Unknown') {
        if (allowAllVersions) notify('Choose a known version or use the explicit all-versions option.', 'warning');
        else notify('WinGet did not provide a selectable version. Cancel and scan installed apps again.', 'warning');
        return;
      }
      finish({ version: chosen.version, source: chosen.source || null });
    };
    $('#modal-skip').onclick = () => finish({ allVersions: true });
    $('#modal-cancel').onclick = () => finish(false);
    $('#modal-close').onclick = () => finish(false);
    $('#modal-backdrop').onclick = (event) => { if (event.target.id === 'modal-backdrop') finish(false); };
    state.modalCancelHandler = () => finish(false);
  });
}
function newOperationId() { return `oc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`; }
function setBusy(isBusy, title = '', options = {}) {
  const cancellable = isBusy && options.cancellable !== false;
  $('#cancel-operation').disabled = !cancellable;
  $('#cancel-operation').textContent = state.cancelRequested ? 'Stopping…' : 'Cancel';
  $('#cancel-operation').classList.toggle('hidden', !cancellable);
  $('#install-drawer').classList.toggle('is-running', Boolean(isBusy));
  if (title) $('#drawer-title').textContent = title;
}
async function cancelCurrentOperation() {
  if (!state.operationId || state.cancelRequested) return;
  state.cancelRequested = true;
  state.paused = false; state.pauseWaiters.splice(0).forEach(resolve => resolve());
  $('#cancel-operation').disabled = true; $('#cancel-operation').textContent = 'Stopping…';
  const result = await api.cancelOperation({ operationId: state.operationId });
  $('#drawer-status').textContent = result.message || 'Cancellation requested…';
  notify('Cancellation requested. An installer may have partially completed changes.', 'warning');
}
async function finishCurrentOperation() {
  if (state.operationId) await api.finishOperation({ operationId: state.operationId });
  state.operationId = null; setBusy(false);
}

function setSystemStatus(status) {
  const pill = $('#system-pill'); const label = $('#system-label'); pill.classList.remove('good', 'warn', 'bad');
  if (status.winget) { pill.classList.add('good'); label.textContent = `WinGet ${status.wingetVersion}`; }
  else if (status.supported) { pill.classList.add('warn'); label.textContent = 'WinGet not detected'; }
  else { pill.classList.add('bad'); label.textContent = 'Windows required'; }
  pill.title = status.message;
}

// Install destination workflow
function openInstallConfig() {
  if (state.installing || state.operationId || state.installConfigSubmitting || !state.plan.length) return;
  state.individualPaths = {};
  state.installFolderGroups = [];
  state.installFolderNextIndex = 0;
  $('#install-group-name').value = `OpenCrate setup ${new Date().toLocaleDateString()}`;
  $$('input[name="path-mode"]').forEach((r) => { r.checked = r.value === 'default'; });
  $('#grouped-assignments').classList.add('hidden');
  $('#individual-path-list').classList.add('hidden');
  $('#config-app-count').textContent = `${state.plan.length} selected app(s)`;
  renderIndividualPaths(); renderInstallFolderGroups();
  $('#install-config-backdrop').classList.remove('hidden');
}
function defaultGroupFolderName(index) {
  let value = Math.max(0, Number(index) || 0); let suffix = '';
  do { suffix = String.fromCharCode(65 + (value % 26)) + suffix; value = Math.floor(value / 26) - 1; } while (value >= 0);
  return `Group${suffix}`;
}
function groupFolderNameIndex(name) {
  const match = /^Group([A-Z]+)$/i.exec(String(name || '').trim());
  if (!match) return -1;
  let value = 0;
  for (const letter of match[1].toUpperCase()) value = value * 26 + (letter.charCodeAt(0) - 64);
  return value - 1;
}
function installFolderApps() { return state.plan.map(appById).filter((item) => item && item.installId && !item.manual); }
function getFolderAppAssignments() {
  const assigned = new Map();
  for (const group of state.installFolderGroups) for (const appId of group.appIds || []) assigned.set(appId, group.id);
  return assigned;
}
function updateGroupedInstallSummary() {
  const apps = installFolderApps();
  const assignments = getFolderAppAssignments();
  const assignedCount = apps.filter((item) => assignments.has(item.id)).length;
  const unassignedCount = apps.length - assignedCount;
  const manualCount = state.plan.map(appById).filter((item) => item && (!item.installId || item.manual)).length;
  $('#grouped-unassigned-summary').textContent = !apps.length
    ? `No WinGet apps need a folder${manualCount ? ` · ${manualCount} publisher-download item(s) will still open separately` : ''}.`
    : unassignedCount
      ? `${assignedCount} of ${apps.length} WinGet app(s) assigned · ${unassignedCount} still need a folder${manualCount ? ` · ${manualCount} publisher-download item(s) cannot use a managed install folder` : ''}.`
      : `All ${apps.length} WinGet app(s) have a folder${manualCount ? ` · ${manualCount} publisher-download item(s) will still open separately` : ''}.`;
  const hasDraft = state.installFolderGroups.some((group) => !group.folderPath);
  $('#add-install-folder').disabled = !unassignedCount || hasDraft || !apps.length;
  $('#config-app-count').textContent = $('#path-mode-grouped')?.checked
    ? `${assignedCount}/${apps.length} apps assigned to folders`
    : `${state.plan.length} selected app(s)`;
}
function renderInstallFolderGroups() {
  const host = $('#install-folder-groups');
  if (!host) return;
  const apps = installFolderApps();
  const assignments = getFolderAppAssignments();
  host.innerHTML = state.installFolderGroups.map((group, index) => {
    const ownIds = new Set(group.appIds || []);
    const visibleApps = apps.filter((item) => !assignments.has(item.id) || assignments.get(item.id) === group.id);
    const appRows = group.folderPath
      ? (visibleApps.length ? visibleApps.map((item) => `<label class="grouped-app-option"><input type="checkbox" data-group-app="${escapeHtml(group.id)}" value="${escapeHtml(item.id)}" ${ownIds.has(item.id) ? 'checked' : ''}><span>${escapeHtml(item.name)}</span></label>`).join('') : '<div class="grouped-empty">No unassigned apps remain for this folder.</div>')
      : '<div class="grouped-empty">Choose a parent path and create this folder before assigning apps.</div>';
    const assignedCount = apps.filter((item) => ownIds.has(item.id)).length;
    return `<article class="install-folder-card" data-folder-group="${escapeHtml(group.id)}"><div class="install-folder-card-head"><div><span class="section-kicker">FOLDER GROUP ${index + 1}</span><small>${assignedCount} app(s) assigned</small></div><button type="button" class="mini-action mini-action-danger" data-remove-folder-group="${escapeHtml(group.id)}">Remove folder</button></div><label class="folder-name-field"><span>Folder name</span><input type="text" maxlength="80" value="${escapeHtml(group.name)}" data-folder-name="${escapeHtml(group.id)}" aria-label="Folder name"></label><div class="folder-location-row"><div><strong>Parent location</strong><small>${escapeHtml(group.parentPath || 'No parent location selected')}</small></div><button type="button" class="button button-quiet" data-pick-folder-parent="${escapeHtml(group.id)}" ${group.folderPath ? 'disabled title="Folder already created; create a new group to choose another parent"' : ''}>Browse…</button></div>${group.folderPath ? `<div class="folder-created-path"><span>CREATED FOLDER</span><code>${escapeHtml(group.folderPath)}</code><button type="button" class="mini-action" data-rename-folder="${escapeHtml(group.id)}">Rename folder</button></div>` : `<div class="folder-create-row"><button type="button" class="button button-primary" data-create-folder="${escapeHtml(group.id)}">Create folder & continue →</button>${group.error ? `<small class="folder-error">${escapeHtml(group.error)}</small>` : ''}</div>`}${group.folderPath ? `<div class="grouped-app-assignments"><div class="shared-select-toolbar"><span>SELECT APPS FOR ${escapeHtml(group.name.toUpperCase())}</span><small>Only unassigned apps are shown</small></div><div class="grouped-app-list">${appRows}</div></div>` : ''}</article>`;
  }).join('');
  updateGroupedInstallSummary();
}
function addInstallFolderGroup() {
  if (state.installing || state.operationId || state.installConfigSubmitting) return;
  if (state.installFolderGroups.some((group) => !group.folderPath)) { notify('Create the current folder before adding another one.', 'warning'); return; }
  const assignments = getFolderAppAssignments();
  if (!installFolderApps().some((item) => !assignments.has(item.id))) { notify('Every WinGet app is already assigned to a folder.', 'info'); return; }
  const index = state.installFolderNextIndex++;
  state.installFolderGroups.push({ id: `folder-${Date.now()}-${index}`, index, name: defaultGroupFolderName(index), autoName: true, parentPath: '', folderPath: '', appIds: [], error: '' });
  renderInstallFolderGroups();
}
function renderIndividualPaths() {
  const items = state.plan.map(appById).filter(Boolean);
  $('#individual-path-list').innerHTML = items.map((item) => `<div class="individual-path-row"><div><strong>${escapeHtml(item.name)}</strong><small>${item.installId && !item.manual ? escapeHtml(state.individualPaths[item.id] || 'Use default installer location') : 'Publisher link only · OpenCrate cannot set this app location'}</small></div><button class="button button-quiet" data-pick-app="${escapeHtml(item.id)}" ${!item.installId || item.manual ? 'disabled' : ''}>Choose…</button></div>`).join('');
}
async function browseDirectory(title, defaultPath) { try { const r = await api.pickDirectory({ title, defaultPath: defaultPath || undefined }); return r.canceled ? null : r.path; } catch (error) { notify(`Folder picker could not open: ${error.message || 'Unknown error.'}`, 'error'); return null; } }
function updateQueueProgress(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('#queue-progress-label').textContent = `${done} of ${total} ${state.consoleUnit || 'apps processed'}`;
  $('#queue-progress-percent').textContent = `${pct}%`;
  $('#queue-progress-fill').style.width = `${pct}%`;
}
function setPaused(paused) {
  state.paused = paused;
  $('#pause-operation').textContent = paused ? 'Continue' : 'Pause';
  $('#drawer-status').textContent = paused ? 'Paused between applications. Continue when ready.' : 'Continuing installation queue…';
  if (!paused) state.pauseWaiters.splice(0).forEach(resolve => resolve());
}
async function waitIfPaused() {
  while (state.paused && !state.cancelRequested) await new Promise(resolve => state.pauseWaiters.push(resolve));
}
async function startInstallQueue() {
  if (state.installing || state.operationId || state.installConfigSubmitting) return;
  const items = state.plan.map(appById).filter(Boolean); if (!items.length) return;
  state.installConfigSubmitting = true;
  $('#install-config-start').disabled = true;
  if (!state.systemStatus?.winget) {
    $('#install-config-backdrop').classList.add('hidden');
    try {
      for (const item of items) await openCatalogSite(item.id);
      state.plan = []; renderPlan(); renderApps();
      notify('WinGet is unavailable. Publisher pages were opened and the plan was cleared; install App Installer to enable one-click installs.', 'error');
    } finally {
      state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
    }
    return;
  }
  const mode = $('input[name="path-mode"]:checked')?.value || 'default';
  const groupName = ($('#install-group-name').value || 'OpenCrate installs').trim().slice(0, 80) || 'OpenCrate installs';
  const destinations = {};
  if (mode === 'grouped') {
    const eligible = items.filter((item) => item.installId && !item.manual);
    const assignments = getFolderAppAssignments();
    const unfinishedFolders = state.installFolderGroups.filter((group) => !group.folderPath);
    if (unfinishedFolders.length) {
      state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
      notify('Create or remove every unfinished folder before starting the installation.', 'warning');
      return;
    }
    const uncommittedNames = state.installFolderGroups.filter((group) => group.folderPath && group.name.trim() !== group.folderPath.split(/[\\/]/).pop());
    if (uncommittedNames.length) {
      state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
      notify('Save each edited folder name with its Rename folder button before starting.', 'warning');
      return;
    }
    const missing = eligible.filter((item) => !assignments.has(item.id) || !state.installFolderGroups.some((group) => group.id === assignments.get(item.id) && group.folderPath));
    if (missing.length) {
      state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
      notify(`Assign all ${missing.length} remaining WinGet app(s) to a created folder before starting.`, 'warning');
      return;
    }
    const emptyGroups = state.installFolderGroups.filter((group) => !(group.appIds || []).some((id) => eligible.some((item) => item.id === id)));
    if (emptyGroups.length) {
      state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
      notify('Each created folder must contain at least one selected app. Assign an app or remove the empty folder.', 'warning');
      return;
    }
    for (const item of eligible) {
      const groupId = assignments.get(item.id);
      const group = state.installFolderGroups.find((entry) => entry.id === groupId);
      // Keep each application's files isolated inside the shared group directory.
      const safeAppFolder = item.name.replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ').replace(/[. ]+$/g, '').trim() || item.id;
      destinations[item.id] = `${group.folderPath.replace(/[\\/]+$/g, '')}\\${safeAppFolder}`;
    }
  } else if (mode === 'individual') {
    for (const item of items) {
      if (!item.installId || item.manual) continue;
      const selected = state.individualPaths[item.id] || await browseDirectory(`Choose installation folder for ${item.name}`);
      if (!selected) { state.installConfigSubmitting = false; $('#install-config-start').disabled = false; notify(`No location selected for ${item.name}; installation cancelled.`, 'error'); return; }
      destinations[item.id] = selected; state.individualPaths[item.id] = selected;
    }
  }
  // Do not stack the confirmation dialog behind the destination dialog.
  // Hide the configuration window while asking, then restore it if cancelled.
  $('#install-config-backdrop').classList.add('hidden');
  const proceed = await askModal({
    title: `Install ${items.length} selected tool(s)?`,
    body: 'OpenCrate will launch each publisher installer through WinGet in interactive mode. You can cancel the queue at any time; stopping an installer may leave partial changes. A vendor installer can still have its own restart behavior.',
    confirmText: 'Start installation', icon: '↓'
  });
  if (!proceed) {
    state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
    $('#install-config-backdrop').classList.remove('hidden');
    return;
  }
  state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
  const groupId = `ocg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  state.installing = true; state.cancelRequested = false; state.paused = false; state.operationId = newOperationId(); renderPlan(); openInstallDrawer(`Installing ${items.length} selected tool(s)`); setBusy(true); $('#pause-operation').disabled = false; updateQueueProgress(0, items.length);
  let processed = 0; let successes = 0; let failures = 0; let manualCount = 0; const completedPlanIds = new Set();
  try {
    for (const item of items) {
      await waitIfPaused();
      if (state.cancelRequested) break;
      if (!item.installId || item.manual) {
        manualCount++; $('#drawer-status').textContent = `${item.name} requires a publisher download`;
        appendOutput(`\n[MANUAL] ${item.name}: opening publisher page.\n`);
        await openCatalogSite(item.id); completedPlanIds.add(item.id); processed++; updateQueueProgress(processed, items.length); continue;
      }
      $('#drawer-status').textContent = state.paused ? `Pause requested · finishing ${item.name}…` : `Installing ${item.name}…`;
      appendOutput(`\n\n=== ${item.name} (${item.installId}) ===\n`);
      let result;
      try { result = await api.installApp({ appId: item.id, installPath: destinations[item.id] || null, groupId, groupName, operationId: state.operationId }); }
      catch (error) { result = { ok: false, message: `Installer request failed: ${error.message || 'Unknown error.'}`, publisherUrl: item.website }; }
      appendOutput(`${result.output || ''}\n${result.message || ''}\n`, { scroll: true });
      if (result.cancelled) { state.cancelRequested = true; break; }
      completedPlanIds.add(item.id); processed++; updateQueueProgress(processed, items.length);
      if (result.ok) { successes++; notify(`${item.name} installed.`, 'success'); }
      else {
        failures++; notify(result.message || `Could not install ${item.name}.`, 'error');
        if (!result.cancelled && result.publisherUrl) {
          const title = result.unavailable ? `${item.name} is unavailable in WinGet` : `${item.name} installation failed`;
          const openPublisher = await askModal({ title, body: `${result.message || 'The package installation did not complete.'}\n\nCheck the publisher's page for a current download, service notice or migration instructions.`, confirmText: 'Open publisher page', icon: '⚠' });
          if (openPublisher) openLink(result.publisherUrl);
        }
      }
    }
  } finally {
    await finishCurrentOperation(); state.paused = false; $('#pause-operation').disabled = true; state.installing = false;
    state.plan = state.cancelRequested ? state.plan.filter((id) => !completedPlanIds.has(id)) : [];
    renderPlan(); renderApps();
    $('#drawer-status').textContent = state.cancelRequested ? `Cancelled · ${successes} installed · ${failures} failed · ${manualCount} manual link(s)` : `Finished · ${successes} installed · ${failures} failed · ${manualCount} manual download(s)`;
    $('#drawer-title').textContent = state.cancelRequested ? 'Installation queue cancelled' : 'Installation queue finished';
    await loadHistory();
    // Keep an already-scanned inventory current after new installs (runs in the background).
    if (state.installedScanned && successes) scanInstalled({ force: true }).then(() => scanUpdates()).catch(() => {});
  }
  if (successes || failures || state.cancelRequested) notify(state.cancelRequested ? `Queue cancelled after ${successes} successful installation(s).` : `Install group complete: ${successes} successful, ${failures} failed.`, state.cancelRequested || failures ? 'warning' : 'success');
  if (!state.cancelRequested && (successes || failures || manualCount)) {
    announceCompletion(failures ? 'Installs finished with problems' : 'All installs finished', `${successes} installed · ${failures} failed · ${manualCount} manual download(s)`);
  }
}

// Completion alerts: a short two-note chime (Web Audio, no sound file) and a Windows notification.
let chimeContext = null;
function playChime() {
  try {
    chimeContext ||= new (window.AudioContext || window.webkitAudioContext)();
    const ctx = chimeContext; if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const start = ctx.currentTime + 0.02;
    [[659.25, 0], [987.77, 0.13]].forEach(([frequency, offset]) => {
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.16, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.7);
      osc.connect(gain).connect(ctx.destination); osc.start(start + offset); osc.stop(start + offset + 0.75);
    });
    return true;
  } catch { return false; }
}
async function announceCompletion(title, body) {
  if (state.settings.chimeOnComplete !== false) playChime();
  if (state.settings.notifyOnComplete !== false) {
    // OpenCrate's own translation is applied so the notification matches the interface language.
    const tr = (text) => window.OpenCrateI18n?.translate?.(text) ?? text;
    try { await api.notifyComplete({ title: tr(title), body: tr(body) }); } catch { /* notifications are best effort */ }
  }
}
async function saveCompletionAlert(key, checkbox) {
  const requested = checkbox.checked; checkbox.disabled = true;
  state.settings[key === 'notify' ? 'notifyOnComplete' : 'chimeOnComplete'] = requested;
  try {
    const r = await api.setCompletionAlerts({ [key]: requested });
    if (!r?.ok) throw new Error(r?.message || 'Could not save this setting.');
    if (key === 'chime' && requested) playChime();
  } catch (error) {
    state.settings[key === 'notify' ? 'notifyOnComplete' : 'chimeOnComplete'] = !requested; checkbox.checked = !requested;
    notify(error.message || 'Could not save this setting.', 'error');
  } finally { checkbox.disabled = false; }
}

function openInstallDrawer(title, options = {}) { state.consoleUnit = options.unit || 'apps processed'; $('#drawer-kicker').textContent = options.kicker || 'INSTALLATION OUTPUT'; applyConsoleMode(); $('#drawer-title').textContent = title; $('#drawer-status').textContent = options.status || 'Preparing Windows Package Manager…'; setOutput(''); $('#install-drawer').classList.add('drawer-visible'); $('#cancel-operation').classList.remove('hidden'); $('#cancel-operation').disabled = false; $('#cancel-operation').textContent = 'Cancel'; $('#pause-operation').classList.remove('hidden'); $('#pause-operation').disabled = true; $('#pause-operation').textContent = 'Pause'; updateQueueProgress(0, 0); $('#pause-operation').classList.toggle('hidden', options.pausable === false); window.requestAnimationFrame(keepConsoleOnScreen); }

// Activity console: full output, minimized, or a compact progress bar when the
// console is turned off in Settings. It can be dragged anywhere by its title bar.
function consoleEnabled() { return state.settings.consoleEnabled !== false; }
function applyConsoleMode() {
  const drawer = $('#install-drawer');
  const compact = !consoleEnabled();
  drawer.classList.toggle('console-compact', compact);
  drawer.classList.toggle('drawer-minimized', !compact && Boolean(state.settings.consoleMinimized));
  const minimize = $('#drawer-minimize');
  const minimized = Boolean(state.settings.consoleMinimized);
  minimize.textContent = minimized ? '▢' : '–';
  minimize.title = minimized ? 'Restore console' : 'Minimize console';
  minimize.setAttribute('aria-label', minimize.title);
  window.requestAnimationFrame(keepConsoleOnScreen);
}
function dockConsoleAtBottom() {
  const drawer = $('#install-drawer');
  if (!state.consolePosition) return; // already in its default place at the bottom
  const zoom = welcomeTourZoom();
  state.consoleDockLeft = state.consolePosition.left;
  state.consolePosition = null;
  drawer.style.left = `${state.consoleDockLeft / zoom}px`;
  drawer.style.right = 'auto';
  drawer.style.top = 'auto';
  drawer.style.bottom = ''; // stylesheet bottom offset, same as the default position
}
async function toggleConsoleMinimized() {
  state.settings.consoleMinimized = !state.settings.consoleMinimized;
  if (state.settings.consoleMinimized) dockConsoleAtBottom();
  applyConsoleMode();
  if (!state.settings.consoleMinimized) { const output = outputElement(); if (output) output.scrollTop = output.scrollHeight; }
  try { await api.setConsolePreferences({ minimized: Boolean(state.settings.consoleMinimized) }); } catch { /* the choice still applies for this session */ }
}
function placeConsole(left, top) {
  const drawer = $('#install-drawer');
  const zoom = welcomeTourZoom();
  const rect = drawer.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
  const margin = 8;
  const clampedLeft = Math.min(Math.max(margin, left), Math.max(margin, viewportWidth - rect.width - margin));
  const clampedTop = Math.min(Math.max(margin, top), Math.max(margin, viewportHeight - rect.height - margin));
  drawer.style.left = `${clampedLeft / zoom}px`;
  drawer.style.top = `${clampedTop / zoom}px`;
  drawer.style.right = 'auto';
  drawer.style.bottom = 'auto';
  state.consolePosition = { left: clampedLeft, top: clampedTop };
  state.consoleDockLeft = null;
}
function keepConsoleOnScreen() {
  const drawer = $('#install-drawer');
  if (!drawer.classList.contains('drawer-visible')) return;
  if (state.consolePosition) { placeConsole(state.consolePosition.left, state.consolePosition.top); return; }
  if (state.consoleDockLeft !== undefined && state.consoleDockLeft !== null) {
    // Docked at the bottom after minimizing: only keep it horizontally inside the window.
    const zoom = welcomeTourZoom();
    const width = drawer.getBoundingClientRect().width;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    state.consoleDockLeft = Math.min(Math.max(8, state.consoleDockLeft), Math.max(8, viewportWidth - width - 8));
    drawer.style.left = `${state.consoleDockLeft / zoom}px`;
  }
}
function resetConsolePosition() {
  const drawer = $('#install-drawer');
  for (const property of ['left', 'top', 'right', 'bottom']) drawer.style[property] = '';
  state.consolePosition = null;
  state.consoleDockLeft = null;
}
function setupConsoleDragging() {
  const drawer = $('#install-drawer');
  const handle = $('#drawer-drag-handle');
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button, a, input, select')) return;
    event.preventDefault();
    // Stop the slide-in animation first so the grab offset is measured from the final position.
    drawer.classList.add('is-dragging');
    const rect = drawer.getBoundingClientRect();
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    try { handle.setPointerCapture(event.pointerId); } catch { /* pointer already released */ }
    const move = (moveEvent) => placeConsole(moveEvent.clientX - offsetX, moveEvent.clientY - offsetY);
    const stop = () => {
      drawer.classList.remove('is-dragging');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  });
  handle.addEventListener('dblclick', (event) => { if (!event.target.closest('button')) resetConsolePosition(); });
  window.addEventListener('resize', () => window.requestAnimationFrame(keepConsoleOnScreen));
}

// Installed applications and update management
async function scanInstalled(options = {}) {
  if (state.scanning) {
    // A refresh requested after a change must not reuse a scan that started before it.
    if (!options?.force) return state.scanPromise;
    try { await state.scanPromise; } catch { /* the earlier scan reported its own error */ }
    if (state.scanning) return state.scanPromise;
  }
  state.scanPromise = runInstalledScan();
  return state.scanPromise;
}
async function runInstalledScan() {
  state.scanning = true; renderCategories(); updateScanIndicators(); if (state.view === 'apps' && state.category === 'installed') renderInstalled(); $('#inventory-summary').textContent = 'Scanning applications visible to WinGet…'; $('#scan-installed').disabled = true;
  try {
    const result = await api.scanInstalled();
    if (!result.ok) { $('#inventory-summary').textContent = result.message; notify(result.message, 'error'); return; }
    state.installed = result.items || []; state.installedScanned = true; state.updates = state.installed.filter((item) => item.available); state.updatesChecked = true; onInventoryChanged(); renderInstalled(); $('#inventory-summary').textContent = result.message || `${state.installed.length} installed application(s) found.`;
  } catch (e) { $('#inventory-summary').textContent = e.message; notify(e.message, 'error'); }
  finally { state.scanning = false; $('#scan-installed').disabled = false; renderCategories(); updateScanIndicators(); if (state.view === 'apps' && state.category === 'installed') renderInstalled(); }
}
async function scanUpdates(options = {}) {
  const quiet = Boolean(options?.quiet);
  state.updateScanning = true; updateScanIndicators(); if (state.category === 'installed' && state.installedTab === 'updates') renderUpdates();
  $('#inventory-summary').textContent = 'Checking upgrade availability…'; $('#scan-updates').disabled = true;
  try {
    const result = await api.scanUpdates();
    if (!result.ok) { $('#inventory-summary').textContent = result.message; if (!quiet) notify(result.message, 'error'); return; }
    state.updates = result.items || []; state.updatesChecked = true; if (state.view === 'apps') renderApps(); else renderInstalled(); $('#inventory-summary').textContent = `${state.updates.length} update(s) currently available according to WinGet.`;
    if (!quiet) notify(state.updates.length ? `${state.updates.length} update(s) found.` : 'No WinGet updates found.', state.updates.length ? 'success' : 'info');
  } catch (e) { if (!quiet) notify(e.message, 'error'); }
  finally { $('#scan-updates').disabled = false; state.updateScanning = false; updateScanIndicators(); if (state.category === 'installed' && state.installedTab === 'updates') renderUpdates(); }
}
// Refresh the inventory, update list and history after anything that changes installed software.
async function refreshAfterChange() {
  const status = $('#drawer-status');
  const previous = status.textContent;
  status.textContent = 'Refreshing installed apps…';
  try {
    await scanInstalled({ force: true });
    await scanUpdates();
    await loadHistory();
  } catch (error) { notify(`Could not refresh the installed-app list: ${error.message || 'Unknown error.'}`, 'warning'); }
  finally { if (status.textContent === 'Refreshing installed apps…') status.textContent = previous; }
}
// Installed category: every detected program as a card in the Explore grid.
// Catalog apps reuse their normal card (with companion picks); others get a plain card.
function renderInventoryCard(entry) {
  const id = entry.id || '';
  const update = id ? state.updates.find((u) => (u.id || '').toLowerCase() === id.toLowerCase()) : null;
  const version = entry.version && entry.version !== 'Unknown' ? ` · ${escapeHtml(entry.version)}` : '';
  let actions;
  if (id) {
    actions = `<button class="mini-action" data-update-package="${escapeHtml(id)}" ${update ? `title="Update to ${escapeHtml(update.available || 'the latest version')}"` : 'disabled title="No update available"'}>${update ? 'Update' : 'Up to date'}</button><button class="mini-action" data-repair-package="${escapeHtml(id)}">Repair</button><button class="mini-action mini-action-danger" data-uninstall-package="${escapeHtml(id)}">Remove</button>${entry.rollbackVersion ? `<button class="mini-action" data-revert-package="${escapeHtml(id)}" title="Restore recorded version ${escapeHtml(entry.rollbackVersion)}">Revert to ${escapeHtml(entry.rollbackVersion)}</button>` : ''}`;
  } else if (entry.canUninstall && entry.registryPath) {
    actions = `<span class="card-hint">Not managed by WinGet</span><button class="mini-action mini-action-danger" data-uninstall-registry="${escapeHtml(entry.registryPath)}">Remove</button>`;
  } else {
    actions = `<span class="card-hint">Not managed by WinGet</span><button class="mini-action" data-open-app-settings>Windows Settings</button>`;
  }
  const mark = escapeHtml(String(entry.name || '?').trim().charAt(0).toUpperCase() || '?');
  const notices = `${entry.installationPathMissing ? '<div class="card-notice">Recorded install folder missing · try Repair</div>' : ''}${entry.usesQuietUninstaller ? '<div class="card-notice">Quiet uninstaller: the app may be removed without its usual wizard.</div>' : ''}`;
  return `<article class="app-card is-installed inventory-card"><div class="card-head"><span class="app-mark"><span class="app-mark-fallback">${mark}</span></span><span class="app-kind">${id ? 'WINGET PACKAGE' : 'WINDOWS PROGRAM'}</span></div><h3>${escapeHtml(entry.name)}</h3><div class="publisher">${entry.publisher ? `BY ${escapeHtml(String(entry.publisher).toUpperCase())}` : '&nbsp;'}</div><p class="app-description">${id ? escapeHtml(id) : 'Listed in Windows installed programs.'}</p>${notices}<div class="card-spacer"></div><div class="card-foot"><span class="installed-badge">INSTALLED${version}</span><div class="card-actions">${actions}</div></div></article>`;
}
function renderInstalled() {
  pruneUpdateSelection();
  const review = $('#update-all');
  review.disabled = !state.updates.length;
  review.textContent = state.updates.length ? `Review updates (${state.updates.length})` : 'Review updates';
  renderInstalledTabCounts();
  if (!(state.view === 'apps' && state.category === 'installed')) return;
  syncInstalledPanels();
  if (state.installedTab === 'updates') { renderUpdates(); return; }
  if (state.installedTab === 'companions') { renderInstalledCompanions(); return; }
  if (state.installedTab === 'history') { renderHistory(); return; }
  const grid = $('#apps-grid');
  const query = state.search.trim().toLowerCase();
  const appForEntry = new Map();
  for (const [appId, entry] of state.installedByCatalog || []) appForEntry.set(entry, appId);
  const cards = []; const shownApps = new Set();
  for (const entry of state.installed) {
    const app = appForEntry.has(entry) ? appById(appForEntry.get(entry)) : null;
    const text = [entry.name, entry.id, entry.publisher, entry.version, app?.name, app?.description, ...(app?.tags || [])].join(' ').toLowerCase();
    if (query && !text.includes(query)) continue;
    if (app) { if (!shownApps.has(app.id)) { shownApps.add(app.id); cards.push(renderAppCard(app)); } }
    else cards.push(renderInventoryCard(entry));
  }
  grid.innerHTML = cards.join('');
  wireAppIcons(grid);
  const empty = !cards.length;
  $('#apps-empty').classList.toggle('hidden', !empty);
  if (empty) {
    $('#apps-empty-title').textContent = state.installedScanned ? 'No installed apps match' : (state.scanning ? 'Scanning this PC…' : 'No scan yet');
    $('#apps-empty-text').textContent = state.installedScanned ? 'Try another search term.' : (state.scanning ? 'Installed apps appear here when the scan finishes.' : 'Use Scan again to list the applications installed on this PC.');
  }
  $('#results-summary').textContent = state.installedScanned
    ? `${state.installed.length} installed application(s) on this PC${query ? ` · ${cards.length} match your search` : ''}`
    : (state.scanning ? 'Scanning the applications installed on this PC…' : 'Scan this PC to list its installed applications.');
}
// Installed has four parts: the app cards, updates, companion picks and installation history.
const INSTALLED_TABS = ['apps', 'updates', 'companions', 'history'];
function syncInstalledPanels() {
  const installedView = state.category === 'installed';
  const tab = state.installedTab;
  $('#installed-subtabs').classList.toggle('hidden', !installedView);
  $$('#installed-subtabs .installed-subtab').forEach((button) => { const active = button.dataset.installedTab === tab; button.classList.toggle('active', active); button.setAttribute('aria-selected', active ? 'true' : 'false'); });
  $('#installed-toolbar').classList.toggle('hidden', !installedView || tab !== 'apps');
  $('#apps-grid').classList.toggle('hidden', installedView && tab !== 'apps');
  if (installedView && tab !== 'apps') $('#apps-empty').classList.add('hidden');
  $('#installed-updates').classList.toggle('hidden', !installedView || tab !== 'updates');
  $('#installed-companions-panel').classList.toggle('hidden', !installedView || tab !== 'companions');
  $('#installed-history').classList.toggle('hidden', !installedView || tab !== 'history');
}
function setInstalledTab(tab) {
  state.installedTab = INSTALLED_TABS.includes(tab) ? tab : 'apps';
  if (state.category !== 'installed') { selectCategory('installed'); return; }
  renderInstalled();
  if (state.installedTab === 'history' && !state.history.length) loadHistory();
  if (state.installedTab === 'updates' && !state.updatesChecked && !state.updateScanning) scanUpdates({ quiet: true });
}
function installedCompanionOwners() {
  if (!state.installedScanned) return [];
  return state.catalog.apps.filter((app) => (state.catalog.recommendations?.[app.id] || []).length && installedCatalogMatches(app));
}
function renderInstalledTabCounts() {
  const set = (id, value) => { const el = $(`#installed-tab-count-${id}`); if (el) { el.textContent = value ? String(value) : ''; el.classList.toggle('hidden', !value); } };
  set('apps', state.installedScanned ? state.installed.length : 0);
  set('updates', state.updates.length);
  set('companions', installedCompanionOwners().length);
  set('history', state.history.length);
  $('[data-installed-tab="updates"]')?.classList.toggle('has-updates', state.updates.length > 0);
}
const updateKey = (item) => String(item?.id || '').toLowerCase();
function pruneUpdateSelection() {
  const available = new Set(state.updates.map(updateKey));
  for (const id of [...state.updateSelection]) if (!available.has(id)) state.updateSelection.delete(id);
}
function catalogAppForEntry(entry) {
  if (!entry) return null;
  if (entry.catalogId) return appById(entry.catalogId);
  for (const [appId, matched] of state.installedByCatalog || []) if (matched === entry) return appById(appId);
  return null;
}
function inventoryEntryForUpdate(update) { return state.installed.find((entry) => updateKey(entry) === updateKey(update)) || null; }
function visibleUpdates() {
  const query = state.search.trim().toLowerCase();
  return state.updates.filter((item) => item.id && (!query || [item.name, item.id, inventoryEntryForUpdate(item)?.publisher].join(' ').toLowerCase().includes(query)));
}
function renderUpdates() {
  const host = $('#updates-list');
  const shown = visibleUpdates();
  const selectedCount = state.updateSelection.size;
  const busy = Boolean(state.operationId);
  $('#updates-summary').textContent = state.updateScanning ? 'Checking WinGet for newer versions…'
    : !state.updatesChecked && !state.updates.length ? 'Check for updates to see which apps have a newer version.'
    : state.updates.length ? `${state.updates.length} app(s) have an update available. Choose which ones to update.` : 'All WinGet-managed apps are up to date.';
  const updateSelected = $('#update-selected');
  updateSelected.disabled = !selectedCount || busy;
  updateSelected.textContent = selectedCount ? `Update selected (${selectedCount})` : 'Update selected';
  $('#updates-select-all').disabled = !shown.length || shown.every((item) => state.updateSelection.has(updateKey(item)));
  $('#updates-select-none').disabled = !selectedCount;
  $('#updates-check').disabled = Boolean(state.updateScanning);
  if (!state.updates.length) {
    host.innerHTML = `<div class="empty-panel">${state.updateScanning ? 'Checking for updates…' : (state.updatesChecked ? 'No updates available. Everything WinGet manages is up to date.' : 'No update check yet. Use Check for updates.')}</div>`;
    return;
  }
  if (!shown.length) { host.innerHTML = '<div class="empty-panel">No updates match your search.</div>'; return; }
  host.innerHTML = shown.map((item) => {
    const key = updateKey(item); const entry = inventoryEntryForUpdate(item); const app = catalogAppForEntry(entry);
    const current = item.version || entry?.version || 'Unknown';
    const checked = state.updateSelection.has(key);
    const name = app?.name || item.name || entry?.name || item.id;
    const mark = escapeHtml(String(name).trim().charAt(0).toUpperCase() || '?');
    return `<div class="update-row${checked ? ' selected' : ''}"><label class="update-pick"><input type="checkbox" data-update-select="${escapeHtml(key)}" ${checked ? 'checked' : ''} aria-label="Select ${escapeHtml(name)}"></label>${app ? appIconMarkup(app, true) : `<span class="app-mark"><span class="app-mark-fallback">${mark}</span></span>`}<div class="update-info"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(item.id)}${item.source ? ` · ${escapeHtml(item.source)}` : ''}</small></div><div class="update-versions"><span>${escapeHtml(current)}</span><i>→</i><b>${escapeHtml(item.available || 'Newer version')}</b></div><button class="mini-action" data-update-package="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>Update</button></div>`;
  }).join('');
  wireAppIcons(host);
}
async function updateSelected() {
  const targets = state.updates.filter((item) => state.updateSelection.has(updateKey(item)));
  if (!targets.length) return;
  const consented = Boolean(state.settings.acceptUpdateRestartRisk);
  const list = targets.map((item) => `• ${item.name || item.id}: ${item.version || inventoryEntryForUpdate(item)?.version || '?'} → ${item.available || 'newer version'}`).join('\n');
  const accepted = await askModal({
    title: `Update ${targets.length} selected app(s)?`,
    body: consented
      ? `Your saved restart-risk consent is enabled, so OpenCrate will update these apps one after another without asking again.\n\nApps to update:\n${list}\n\n${RESTART_NOTICE}`
      : `OpenCrate will ask you before each update, so you can still skip any of them.\n\nApps to update:\n${list}\n\n${RESTART_NOTICE}`,
    confirmText: consented ? 'Start updates' : 'Review one by one', icon: '↻'
  });
  if (!accepted) return;
  targets.forEach((item) => state.updateSelection.delete(updateKey(item)));
  await runUpdateQueue(targets);
}
function renderInstalledCompanions() {
  const host = $('#installed-companions');
  if (!host) return;
  if (!state.installedScanned) {
    host.innerHTML = `<div class="empty-panel"><strong>${state.scanning ? 'Scanning this PC…' : 'Scan your installed software first'}</strong><p>OpenCrate shows companion picks only for applications it finds on this PC.</p>${state.scanning ? '' : '<button class="button button-primary" id="scan-installed-companions">Scan installed apps ↻</button>'}</div>`;
    return;
  }
  const q = state.search.trim().toLowerCase();
  const owners = installedCompanionOwners()
    .filter((app) => !q || [app.name, app.publisher, ...(state.catalog.recommendations?.[app.id] || []).flatMap((pick) => [pick.name, pick.description])].join(' ').toLowerCase().includes(q));
  if (!owners.length) {
    host.innerHTML = `<div class="empty-panel">${q ? 'No installed apps or companion picks match your search.' : 'None of the apps found on this PC have companion picks yet.'}</div>`;
    return;
  }
  host.innerHTML = `<div class="installed-companion-intro"><strong>${owners.length} installed app(s) with companion picks</strong><span>Select desktop companions to add them to your installation plan, or open the official pages for extensions and integrations.</span></div><div class="installed-companion-grid">${owners.map((app) => {
    const inventoryItem = findInstalledCatalogEntry(app);
    return `<article class="installed-companion-app"><div class="installed-companion-heading">${appIconMarkup(app, true)}<div><strong>${escapeHtml(app.name)}</strong><small>INSTALLED${inventoryItem?.version && inventoryItem.version !== 'Unknown' ? ` · ${escapeHtml(inventoryItem.version)}` : ''}</small></div><span class="installed-pick-count">${(state.catalog.recommendations?.[app.id] || []).length} PICKS</span></div>${renderCompanionPanel(app, true)}</article>`;
  }).join('')}</div>`;
  wireAppIcons(host);
}
// Highlighted notice while the inventory or update list is being refreshed.
function updateScanIndicators() {
  const scanning = Boolean(state.scanning || state.updateScanning);
  const title = state.scanning ? 'Scanning this PC for installed apps…' : 'Checking for app updates…';
  $('#scan-banner').classList.toggle('hidden', !(scanning && state.view === 'apps'));
  $('#scan-banner-title').textContent = title;
  $('#scan-pill').classList.toggle('hidden', !scanning);
}
function findInstalledCatalogEntry(app) {
  const normalized = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const packageId = String(app.installId || '').toLowerCase();
  const appName = normalized(app.name);
  return state.installed.find((entry) => {
    const installedName = normalized(entry.name);
    return Boolean(
      entry.catalogId === app.id
      || (packageId && String(entry.id || '').toLowerCase() === packageId)
      || installedName === appName
      // Registry display names for manual packages often append the version or architecture.
      || (app.manual && appName && installedName.startsWith(`${appName} `))
    );
  }) || null;
}
function installedCatalogMatches(app) { return state.installedByCatalog ? state.installedByCatalog.has(app.id) : Boolean(findInstalledCatalogEntry(app)); }
const RESTART_NOTICE = 'Before proceeding: OpenCrate uses WinGet interactive mode and does not pass --allow-reboot. However, a publisher installer may still request or trigger a restart in a vendor-specific way. OpenCrate cannot reliably intercept every installer-initiated restart. Save your work first.';
async function doPackageAction(action, packageId, catalogId = null) {
  if (state.operationId) { notify('Another package operation is already running. Wait for it to finish first.', 'warning'); return; }
  const verb = ['repair', 'uninstall'].includes(action) ? action : 'update';
  const packageRow = state.installed.find((entry) => (entry.id || '').toLowerCase() === String(packageId).toLowerCase());
  const sourceApp = appById(catalogId || packageRow?.catalogId);
  let chosenVersion = null;
  let chosenSource = packageRow?.source || null;
  let allVersions = false;
  let useRecordedInstallPath = true;
  let folderMappingAmbiguous = false;

  if (verb === 'repair' || verb === 'uninstall') {
    let versionInfo;
    try { versionInfo = await api.getPackageVersions({ packageId }); }
    catch (error) { versionInfo = { ok: false, message: error.message || 'Could not inspect installed package versions.' }; }
    if (!versionInfo?.ok) {
      notify(versionInfo?.message || 'Could not inspect installed package versions. Scan installed apps again and retry.', 'error');
      return;
    }
    const versions = Array.isArray(versionInfo.versions) ? versionInfo.versions : [];
    const knownVersions = versions.filter((entry) => entry.version && entry.version !== 'Unknown');
    if (versions.length > 1 || knownVersions.length > 1) {
      useRecordedInstallPath = false;
      folderMappingAmbiguous = true;
      const choice = await askPackageVersionChoice({
        title: `${verb === 'uninstall' ? 'Choose version to uninstall' : 'Choose version to repair'} · ${packageRow?.name || packageId}`,
        body: verb === 'uninstall'
          ? 'WinGet reports more than one installed version. Select one exact version, or use the separate all-versions action. OpenCrate will not remove every version unless you explicitly choose that option.'
          : 'More than one version is installed. Select the exact version to repair. If its normal repair operation fails, OpenCrate may download and reinstall this same version. Because several versions may use different folders, OpenCrate will not guess which recorded folder belongs to the selected version.',
        versions,
        allowAllVersions: verb === 'uninstall'
      });
      if (!choice) return;
      if (choice.allVersions) { allVersions = true; chosenSource = null; }
      else { chosenVersion = choice.version; chosenSource = choice.source || chosenSource; }
    } else if (knownVersions.length === 1) {
      chosenVersion = knownVersions[0].version;
      chosenSource = knownVersions[0].source || chosenSource;
    } else if (safeUiVersion(packageRow?.version)) {
      chosenVersion = packageRow.version;
    }
  }

  let body;
  if (verb === 'repair') {
    body = `OpenCrate will first ask WinGet to run the publisher's repair operation${chosenVersion ? ` for version ${chosenVersion}` : ''}. If that fails, OpenCrate will verify that the exact same version is still available, then attempt a forced reinstall that re-downloads the installer and can restore missing program files and the registered uninstaller. It will not silently switch to the latest version. Some packages do not support repair or may not publish the selected version anymore.${packageRow?.installationPathMissing ? '\n\nThe recorded installation folder is missing. Repair may restore it; if the publisher installer uses a different default location, it may not restore the original custom folder.' : ''}${folderMappingAmbiguous ? '\n\nSeveral installed versions are present, so OpenCrate will not guess which saved folder belongs to the selected version. If recovery is needed, the publisher installer will choose its own destination.' : ''}`;
  } else if (verb === 'uninstall') {
    body = allVersions
      ? `WinGet will attempt to uninstall ALL installed versions of ${packageRow?.name || packageId}. OpenCrate will rescan afterwards and attempt exact-version cleanup if WinGet leaves side-by-side entries behind. Any versions still detected will remain visible and will not be marked as uninstalled. Application data, preferences and shared components may remain.`
      : `WinGet will launch the registered uninstaller for ${packageRow?.name || packageId}${chosenVersion ? ` version ${chosenVersion}` : ''} in interactive mode. Review the publisher's uninstaller before confirming. Application data, preferences or shared components may remain, depending on the package.`;
  } else {
    body = `WinGet will start the publisher's update in interactive mode.\n\n${RESTART_NOTICE}`;
  }
  const accepted = verb === 'update' && state.settings.acceptUpdateRestartRisk
    ? true
    : await askModal({ title: `${verb[0].toUpperCase()}${verb.slice(1)} ${packageRow?.name || packageId}?`, body, confirmText: allVersions ? 'Uninstall all versions' : `${verb[0].toUpperCase()}${verb.slice(1)} app`, confirmDanger: allVersions, icon: verb === 'uninstall' ? '−' : '↻' });
  if (!accepted) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
  const actionTitle = verb === 'repair' ? 'Repairing' : (verb === 'uninstall' ? 'Uninstalling' : 'Updating');
  openInstallDrawer(`${actionTitle} ${packageRow?.name || packageId}`); setBusy(true);
  updateQueueProgress(0, 1);
  if (verb === 'update' && state.settings.acceptUpdateRestartRisk) setOutput(`Saved restart-risk consent is active. This update is starting without an additional confirmation.\n\n${RESTART_NOTICE}\n`);
  try {
    let result;
    try { result = await api.packageAction({
      action: verb,
      packageId,
      catalogId,
      source: chosenSource,
      version: chosenVersion,
      installLocation: folderMappingAmbiguous ? null : (packageRow?.installLocation || null),
      useRecordedInstallPath: useRecordedInstallPath && !folderMappingAmbiguous,
      allVersions,
      operationId: state.operationId
    }); }
    catch (error) { result = { ok: false, message: `Package action request failed: ${error.message || 'Unknown error.'}` }; }
    appendOutput(result.output || result.message || '');
    updateQueueProgress(1, 1);
    $('#drawer-status').textContent = result.message || (result.ok ? 'Completed.' : 'Action failed.');
    notify(result.message || (result.ok ? `${verb} complete.` : `${verb} failed.`), result.ok ? 'success' : (result.cancelled ? 'warning' : 'error'));
    if (!result.ok && !result.cancelled && sourceApp?.website && verb !== 'uninstall') {
      const openPublisher = await askModal({ title: `${sourceApp.name} ${verb} failed`, body: `${result.message || 'WinGet could not complete the action.'}\n\nYou can check the publisher page for a current installer or known service issue.`, confirmText: 'Open publisher page', icon: '⚠' });
      if (openPublisher) openLink(sourceApp.website);
    }
    await refreshAfterChange();
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); } }
}

// Repair / Update / Remove buttons on cards of apps that are already installed.
function runInstalledCardAction(appId, action) {
  const entry = installedEntryFor(appId);
  if (!entry) { notify('This app is no longer detected. Scan installed apps again.', 'warning'); return; }
  if (action === 'settings') { api.openAppsSettings().then((r) => { if (!r?.ok) notify(r?.message || 'Could not open Windows Apps settings.', 'error'); }); return; }
  if (entry.id && ['update', 'repair', 'remove'].includes(action)) { doPackageAction(action === 'remove' ? 'uninstall' : action, entry.id, appId); return; }
  if (action === 'remove' && entry.registryPath && entry.canUninstall) { doRegistryUninstall(entry.registryPath); return; }
  notify('This copy is not managed by WinGet. Use Windows Settings to change it.', 'info');
}
// Buttons on installed-program cards (and Revert on catalog cards).
function handleInventoryButton(e) {
  const u = e.target.closest('[data-update-package]'); const r = e.target.closest('[data-repair-package]'); const x = e.target.closest('[data-uninstall-package]'); const v = e.target.closest('[data-revert-package]'); const registryUninstall = e.target.closest('[data-uninstall-registry]'); const openSettings = e.target.closest('[data-open-app-settings]');
  if (!(u || r || x || v || registryUninstall || openSettings)) return false;
  if (registryUninstall) doRegistryUninstall(registryUninstall.dataset.uninstallRegistry);
  else if (openSettings) api.openAppsSettings().then((result) => { if (!result?.ok) notify(result?.message || 'Could not open Windows Apps settings.', 'error'); });
  else if (u) doPackageAction('update', u.dataset.updatePackage);
  else if (r) doPackageAction('repair', r.dataset.repairPackage);
  else if (x) doPackageAction('uninstall', x.dataset.uninstallPackage);
  else if (v) rollbackPackage(v.dataset.revertPackage);
  return true;
}
function safeUiVersion(value) {
  const version = String(value || '').trim();
  return Boolean(version && version.toLowerCase() !== 'unknown' && !/[\s\r\n]/.test(version) && version.length <= 80);
}

async function doRegistryUninstall(registryPath) {
  if (state.operationId) { notify('Another package operation is already running. Wait for it to finish first.', 'warning'); return; }
  const item = state.installed.find((entry) => entry.registryPath === registryPath);
  if (!item || !item.canUninstall) { notify('A safe registered uninstaller is no longer available. Use Windows Settings instead.', 'warning'); return; }
  const extra = item.usesQuietUninstaller ? '\n\nOnly a quiet uninstaller is registered, so the publisher may remove the app without showing its normal wizard.' : '';
  const accepted = await askModal({
    title: `Uninstall ${item.name}?`,
    body: `OpenCrate will launch the registered uninstaller for ${item.name}. Review any publisher dialog before confirming removal. Application data, settings or shared components may remain.${extra}`,
    confirmText: 'Launch uninstaller',
    icon: '−'
  });
  if (!accepted) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
  openInstallDrawer(`Uninstalling ${item.name}`); setBusy(true); updateQueueProgress(0, 1);
  try {
    let result;
    try { result = await api.uninstallRegistryApp({ registryPath, operationId: state.operationId }); }
    catch (error) { result = { ok: false, message: `Could not launch the registered uninstaller: ${error.message || 'Unknown error.'}` }; }
    appendOutput(result.output || result.message || '');
    updateQueueProgress(1, 1);
    $('#drawer-status').textContent = result.message || (result.ok ? 'Uninstall completed.' : 'Uninstall failed.');
    notify(result.message || (result.ok ? `${item.name} removed.` : `Could not uninstall ${item.name}.`), result.ok ? 'success' : (result.cancelled ? 'warning' : 'error'));
    if (!result.ok && !result.cancelled) {
      const openSettings = await askModal({ title: `Could not uninstall ${item.name}`, body: `${result.message || 'The registered uninstaller did not complete.'}\n\nYou can open Windows Installed Apps and try the publisher's uninstall option there.`, confirmText: 'Open Windows Settings', icon: '⚠' });
      if (openSettings) await api.openAppsSettings();
    }
    await refreshAfterChange();
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); } }
}

async function runUpdateQueue(targets) {
  if (!targets.length) return;
  if (state.operationId) { notify('Another package operation is already running.', 'warning'); return; }
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
  openInstallDrawer(`Updating ${targets.length} application(s)`); setBusy(true);
  let ok = 0; let skipped = 0; let failed = 0; let processed = 0;
  updateQueueProgress(0, targets.length);
  try {
    for (const item of targets) {
      if (state.cancelRequested) break;
      let accepted = true;
      if (!state.settings.acceptUpdateRestartRisk) {
        const versionLabel = item.available ? ` Available version: ${item.available}.` : '';
        accepted = await askModal({
          title: `Update ${item.name}?`,
          body: `Installed version: ${item.version || 'Unknown'}.${versionLabel}\n\n${RESTART_NOTICE}\n\nChoose Continue to update this app, or Skip to leave it unchanged.`,
          confirmText: 'Continue with this update', cancelText: 'Cancel queue', skipText: 'Skip this app', icon: '⚠'
        });
      } else {
        appendOutput(`\n[CONSENT] Restart-risk preference is enabled; per-app confirmation skipped for ${item.name}.\n`);
      }
      if (accepted === 'skip') {
        skipped++; processed++; updateQueueProgress(processed, targets.length);
        appendOutput(`\n[SKIPPED] ${item.name}\n`);
        continue;
      }
      if (!accepted) { state.cancelRequested = true; await api.cancelOperation({ operationId: state.operationId }); break; }
      if (state.cancelRequested) break;
      $('#drawer-status').textContent = `Updating ${item.name}…`;
      let r;
      try {
        r = await api.packageAction({ action: 'update', packageId: item.id, catalogId: item.catalogId, operationId: state.operationId });
      } catch (error) {
        failed++; processed++; updateQueueProgress(processed, targets.length);
        appendOutput(`\n=== ${item.name} (${item.id}) ===\n[ERROR] ${error.message || 'Update request failed.'}\n`);
        const sourceApp = appById(item.catalogId);
        if (sourceApp?.website) {
          const openPublisher = await askModal({ title: `${item.name} update request failed`, body: `${error.message || 'OpenCrate could not complete the update request.'}\n\nYou can check the publisher page for a current installer or service notice.`, confirmText: 'Open publisher page', icon: '⚠' });
          if (openPublisher) openLink(sourceApp.website);
        }
        continue;
      }
      appendOutput(`\n=== ${item.name} (${item.id}) ===\n${r.output || r.message}\n`);
      processed++; updateQueueProgress(processed, targets.length);
      if (r.cancelled) { state.cancelRequested = true; break; }
      if (r.ok) ok++;
      else {
        failed++;
        const sourceApp = appById(item.catalogId);
        if (sourceApp?.website) {
          const openPublisher = await askModal({ title: `${item.name} update failed`, body: `${r.message || 'WinGet could not complete this update.'}\n\nYou can check the publisher page for a current installer, release note or known service issue.`, confirmText: 'Open publisher page', icon: '⚠' });
          if (openPublisher) openLink(sourceApp.website);
        }
      }
    }
  } finally {
    await finishCurrentOperation();
    state.installing = false; renderPlan();
    const summary = state.cancelRequested ? `Cancelled · ${ok} updated · ${skipped} skipped · ${failed} failed` : `Update run finished · ${ok} updated · ${skipped} skipped · ${failed} failed`;
    await refreshAfterChange();
    $('#drawer-status').textContent = summary;
  }
  notify(state.cancelRequested ? `Update queue cancelled after ${ok} successful update(s).` : `${ok} updated · ${skipped} skipped · ${failed} failed.`, state.cancelRequested || failed ? 'warning' : 'success');
  if (!state.cancelRequested && (ok || failed)) announceCompletion(failed ? 'Updates finished with problems' : 'All updates finished', `${ok} updated · ${skipped} skipped · ${failed} failed`);
}
async function rollbackPackage(packageId) {
  if (state.operationId) { notify('Another package operation is already running.', 'warning'); return; }
  const item = state.installed.find((x) => x.id?.toLowerCase() === packageId.toLowerCase());
  if (!item?.rollbackVersion) return;
  const accepted = await askModal({
    title: `Revert ${item.name || packageId}?`,
    body: `OpenCrate recorded ${item.rollbackVersion} as a previously installed version. It will verify that WinGet still has that version, then attempt to reinstall it. Downgrades are not supported by every package; app data or settings may not be compatible with older releases. Save your work first.`,
    confirmText: `Attempt revert to ${item.rollbackVersion}`, icon: '↶'
  });
  if (!accepted) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan(); openInstallDrawer(`Reverting ${item.name || packageId}`); setBusy(true);
  updateQueueProgress(0, 1);
  try {
    let result;
    try { result = await api.rollbackPackage({ packageId, operationId: state.operationId }); }
    catch (error) { result = { ok: false, message: `Revert request failed: ${error.message || 'Unknown error.'}` }; }
    appendOutput(result.output || result.message);
    updateQueueProgress(1, 1);
    $('#drawer-status').textContent = result.message;
    notify(result.message, result.ok ? 'success' : (result.cancelled ? 'warning' : 'error'));
    await refreshAfterChange();
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); } }
}

// OpenCrate installation history and named groups
async function loadHistory() { state.history = await api.getHistory(); renderHistory(); renderInstalledTabCounts(); }
function renderHistory() {
  const host = $('#history-list');
  const query = (state.category === 'installed' ? state.search : '').trim().toLowerCase();
  const visibleHistory = state.history.filter((group) => `${group.name} ${(group.items || []).map((item) => `${item.name} ${item.packageId || ''}`).join(' ')}`.toLowerCase().includes(query));
  if (!state.history.length) { host.innerHTML = '<div class="empty-panel">No OpenCrate installation groups yet. Install something from Explore tools to start a history.</div>'; return; }
  if (!visibleHistory.length) { host.innerHTML = '<div class="empty-panel">No installation groups match your search.</div>'; return; }
  host.innerHTML = visibleHistory.map((group) => `<article class="history-group"><div class="history-group-head"><div class="history-group-title"><input type="text" maxlength="80" value="${escapeHtml(group.name)}" data-group-name="${escapeHtml(group.id)}"><button class="mini-action" data-save-group="${escapeHtml(group.id)}">Save name</button><span>${(group.items || []).length} recorded app(s) · ${new Date(group.createdAt).toLocaleString()}</span></div><div class="history-actions"><button class="mini-action" data-group-update="${escapeHtml(group.id)}">Update group</button><button class="mini-action" data-group-repair="${escapeHtml(group.id)}">Repair group</button><button class="mini-action mini-action-danger" data-group-uninstall="${escapeHtml(group.id)}">Uninstall group</button><button class="mini-action mini-action-danger" data-delete-history-group="${escapeHtml(group.id)}">Delete history</button></div></div><div class="history-items">${(group.items || []).map((item) => `<div class="history-item"><div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.packageId || 'Manual install')} · ${escapeHtml(item.requestedInstallPath || 'Default installer path')} · ${new Date(item.installedAt).toLocaleString()}</small></div><span class="status-label ${item.status === 'installed' ? 'good' : 'warn'}">${escapeHtml(item.status)}</span></div>`).join('')}</div></article>`).join('');
}
async function deleteHistoryGroup(groupId) {
  const group = state.history.find((entry) => entry.id === groupId);
  if (!group) return;
  const accepted = await askModal({ title: 'Delete installation history?', body: `This removes the recorded history group “${group.name}” from OpenCrate. It does not uninstall or modify any installed applications.`, confirmText: 'Delete history', icon: '!' });
  if (!accepted) return;
  const result = await api.deleteHistoryGroup({ groupId });
  if (!result.ok) { notify(result.message || 'Could not delete history group.', 'error'); return; }
  await loadHistory(); notify('Installation history group deleted. Installed applications were not changed.', 'success');
}
async function renameGroup(groupId) { const input = $(`[data-group-name="${CSS.escape(groupId)}"]`); if (!input) return; const r = await api.renameHistoryGroup({ groupId, name: input.value }); notify(r.message || (r.ok ? 'Group renamed.' : 'Could not rename group.'), r.ok ? 'success' : 'error'); if (r.ok) await loadHistory(); }
async function doGroupAction(groupId, action) {
  if (state.operationId) { notify('Another package operation is already running.', 'warning'); return; }
  const group = state.history.find((x) => x.id === groupId);
  if (!group) return;
  if (action === 'update') {
    const scan = await api.scanUpdates();
    if (!scan.ok) { notify(scan.message, 'error'); return; }
    const groupIds = new Set((group.items || []).filter((x) => x.status === 'installed' && x.packageId).map((x) => x.packageId.toLowerCase()));
    const targets = (scan.items || []).filter((x) => x.id && groupIds.has(x.id.toLowerCase()));
    if (!targets.length) { notify('No pending updates were found for this installation group.'); return; }
    const consented = Boolean(state.settings.acceptUpdateRestartRisk);
    const accepted = await askModal({
      title: `Review ${targets.length} update(s) in ${group.name}?`,
      body: consented
        ? `Your saved restart-risk consent is enabled. OpenCrate will update this group's selected apps without asking Yes or No for each app.\n\n${RESTART_NOTICE}`
        : `OpenCrate will ask before each application update. Enable saved restart-risk consent in Settings to skip those per-app prompts.\n\n${RESTART_NOTICE}`,
      confirmText: consented ? 'Start group updates' : 'Review group updates', icon: '↻'
    });
    if (accepted) await runUpdateQueue(targets);
    return;
  }
  if (action === 'uninstall') {
    const targets = (group.items || []).filter((item) => item.status === 'installed' && item.packageId);
    if (!targets.length) { notify('No installed WinGet packages are recorded in this group.'); return; }
    const accepted = await askModal({ title: `Uninstall ${targets.length} app(s) in ${group.name}?`, body: 'OpenCrate will launch each recorded WinGet package uninstaller interactively, one at a time. If WinGet detects multiple installed versions of a package in this group, all versions of that package ID will be targeted because you are uninstalling the entire group. Review each publisher prompt. This does not remove manual-download apps or their user data, and cancellation can leave some apps installed.', confirmText: 'Uninstall group', icon: '!' });
    if (!accepted) return;
    state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan(); openInstallDrawer('Uninstalling installation group'); setBusy(true); updateQueueProgress(0, 1);
    try {
      let result;
      try { result = await api.groupAction({ groupId, action: 'uninstall', operationId: state.operationId }); }
      catch (error) { result = { ok: false, results: [], message: `Group uninstall request failed: ${error.message || 'Unknown error.'}` }; }
      setOutput(result.results?.map((x) => `${x.packageId}: ${x.message}\n${x.output || ''}`).join('\n') || result.message); updateQueueProgress(1, 1);
      notify(result.message, result.ok ? 'success' : (result.cancelled ? 'warning' : 'error'));
      await refreshAfterChange();
      $('#drawer-status').textContent = result.message;
    } finally { await finishCurrentOperation(); state.installing = false; renderPlan(); }
    return;
  }
  const accepted = await askModal({ title: 'Repair this installation group?', body: 'OpenCrate will attempt WinGet repair for each recorded installed package. Some installers do not provide repair support. The process can be cancelled, but stopping an installer may leave partial changes.', confirmText: 'Repair group', icon: '↻' });
  if (!accepted) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan(); openInstallDrawer('Repairing installation group'); setBusy(true); updateQueueProgress(0, 1);
  try {
    let r;
    try { r = await api.groupAction({ groupId, action, operationId: state.operationId }); }
    catch (error) { r = { ok: false, results: [], message: `Group repair request failed: ${error.message || 'Unknown error.'}` }; }
    setOutput(r.results?.map((x) => `${x.packageId}: ${x.message}\n${x.output || ''}`).join('\n') || r.message); updateQueueProgress(1, 1);
    notify(r.message, r.ok ? 'success' : (r.cancelled ? 'warning' : 'error'));
    await refreshAfterChange();
    $('#drawer-status').textContent = r.message;
  } finally { await finishCurrentOperation(); state.installing = false; renderPlan(); }
}

// Debloat / optional Windows settings
function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
// ---- Keyboard shortcuts (1.5.4) — rebindable in Settings → Interface. ----
const SHORTCUT_DEFS = [
  { id: 'search', label: 'Search', defaultCombo: 'Ctrl+F' },
  { id: 'explore', label: 'Go to Explore tools', defaultCombo: 'Ctrl+1' },
  { id: 'tuneup', label: 'Go to Windows tune-up', defaultCombo: 'Ctrl+2' },
  { id: 'library', label: 'Go to Free & open library', defaultCombo: 'Ctrl+3' },
  { id: 'guides', label: 'Go to Guides & learn', defaultCombo: 'Ctrl+4' },
  { id: 'settings', label: 'Open Settings', defaultCombo: 'Ctrl+Comma' },
  { id: 'plan', label: 'Show or hide the installation plan', defaultCombo: 'Ctrl+B' },
  { id: 'install', label: 'Choose install options for the plan', defaultCombo: 'Ctrl+Enter' },
];
let shortcutOverrides = {}; let shortcutCapture = null;
function shortcutFor(id) { return Object.prototype.hasOwnProperty.call(shortcutOverrides, id) ? shortcutOverrides[id] : (SHORTCUT_DEFS.find((d) => d.id === id)?.defaultCombo || ''); }
const KEY_NAMES = { ',': 'Comma', '.': 'Period', '/': 'Slash', Enter: 'Enter', ' ': 'Space' };
function comboFromEvent(event) {
  let key = event.key;
  if (/^F([1-9]|1[0-2])$/.test(key)) { /* function key */ }
  else if (KEY_NAMES[key]) key = KEY_NAMES[key];
  else if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (event.code === 'Comma' || event.code === 'Period' || event.code === 'Slash') key = event.code;
  else return null;
  return `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
}
function comboLabel(combo) { return combo ? combo.replace(/Comma/g, ',').replace(/Period/g, '.').replace(/Slash/g, '/').split('+').join(' ') : 'Off'; }
function comboIsSafe(combo) { return /^(Ctrl|Alt)\+/.test(combo) || /(^|\+)F([1-9]|1[0-2])$/.test(combo); }
function applyShortcutSettings(overrides) {
  shortcutOverrides = overrides && typeof overrides === 'object' ? { ...overrides } : {};
  const kbd = $('#search-kbd'); if (kbd) { const c = shortcutFor('search'); kbd.textContent = comboLabel(c); kbd.classList.toggle('hidden', !c); }
  renderShortcutList();
}
function renderShortcutList() {
  const host = $('#shortcut-list'); if (!host) return;
  host.innerHTML = SHORTCUT_DEFS.map((d) => {
    const capturing = shortcutCapture === d.id; const combo = shortcutFor(d.id);
    return `<div class="shortcut-row"><span>${escapeHtml(d.label)}</span><button type="button" class="shortcut-key${capturing ? ' capturing' : ''}${combo ? '' : ' unbound'}" data-shortcut-action="${d.id}" aria-label="${escapeHtml(`Change shortcut for ${d.label}`)}">${capturing ? 'Press keys…' : `<kbd>${escapeHtml(comboLabel(combo))}</kbd>`}</button></div>`;
  }).join('');
  if (shortcutCapture) host.querySelector(`[data-shortcut-action="${shortcutCapture}"]`)?.focus();
}
function beginShortcutCapture(id) { shortcutCapture = shortcutCapture === id ? null : id; renderShortcutList(); }
async function saveShortcuts(overrides) {
  const previous = shortcutOverrides;
  applyShortcutSettings(overrides);
  try {
    const r = await api.setShortcuts({ shortcuts: overrides });
    if (!r?.ok) throw new Error(r?.message || 'Could not save the shortcut.');
    state.settings.shortcuts = r.shortcuts; applyShortcutSettings(r.shortcuts);
  } catch (error) { applyShortcutSettings(previous); notify(error.message, 'error'); }
}
function captureShortcutKey(event) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return true;
  event.preventDefault(); event.stopPropagation();
  const id = shortcutCapture;
  if (event.key === 'Escape') { shortcutCapture = null; renderShortcutList(); return true; }
  if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.altKey) { shortcutCapture = null; saveShortcuts({ ...shortcutOverrides, [id]: '' }); return true; }
  const combo = comboFromEvent(event);
  if (!combo || !comboIsSafe(combo)) { notify('Use Ctrl or Alt with a letter, number or key, or a function key (F1–F12).', 'warning'); return true; }
  const clash = SHORTCUT_DEFS.find((d) => d.id !== id && shortcutFor(d.id) === combo);
  if (clash) { notify(`${comboLabel(combo)} is already used for “${clash.label}”.`, 'warning'); return true; }
  shortcutCapture = null; saveShortcuts({ ...shortcutOverrides, [id]: combo });
  return true;
}
function runShortcut(id) {
  switch (id) {
    case 'search': { const moved = setView('apps'); if (moved !== false) { const input = $('#search-input'); input.focus(); input.select(); } break; }
    case 'explore': setView('apps'); break;
    case 'tuneup': setView('debloat'); break;
    case 'library': setView('resources'); break;
    case 'guides': setView('guides'); break;
    case 'settings': setView('settings'); break;
    case 'plan': if (state.view !== 'apps') { if (setView('apps') !== false) setPlanClosed(false); } else setPlanClosed(!state.planClosed); break;
    case 'install': if (!$('#install-selected').disabled) $('#install-selected').click(); break;
    default: break;
  }
}
// Returns true when the key press was a shortcut (or a capture) and has been handled.
function handleShortcutKey(event) {
  if (shortcutCapture) return captureShortcutKey(event);
  if (state.welcomeGuideActive) return false;
  if (!$('#modal-backdrop').classList.contains('hidden') || !$('#install-config-backdrop').classList.contains('hidden')) return false;
  const combo = comboFromEvent(event); if (!combo) return false;
  const def = SHORTCUT_DEFS.find((d) => shortcutFor(d.id) === combo); if (!def) return false;
  event.preventDefault(); runShortcut(def.id); return true;
}
const TUNEUP_TABS = ['cleanup', 'tweaks', 'prefs'];
// Windows tune-up is split into three tabs (like Installed), so each section is one click away.
function setTuneupTab(tab) {
  state.tuneupTab = TUNEUP_TABS.includes(tab) ? tab : 'tweaks';
  for (const name of TUNEUP_TABS) {
    const active = name === state.tuneupTab;
    const button = $(`#tuneup-tabs [data-tuneup-tab="${name}"]`);
    if (button) { button.classList.toggle('active', active); button.setAttribute('aria-selected', active ? 'true' : 'false'); button.tabIndex = active ? 0 : -1; }
    $(`#tuneup-panel-${name}`)?.classList.toggle('hidden', !active);
  }
  if (state.tuneupTab === 'tweaks' && !state.debloat.length) loadDebloat();
  if (state.tuneupTab === 'cleanup' && !state.cleanup.length) loadCleanup();
  if (state.tuneupTab === 'prefs' && !state.prefsLoaded) loadPreferences();
  updateTuneupCounts();
}
function updateTuneupCounts() {
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const applied = (state.debloat || []).filter((item) => item.applied).length;
  set('#tuneup-count-tweaks', applied ? String(applied) : '');
  const reclaim = Object.values(state.cleanupSizes || {}).reduce((sum, row) => sum + (row && row.bytes > 0 ? row.bytes : 0), 0);
  set('#tuneup-count-cleanup', reclaim > 0 ? formatBytes(reclaim) : '');
}
async function loadCleanup() {
  try {
    const result = await api.getCleanup();
    state.cleanup = result.items || [];
    state.settings.autoCleanup = result.autoCleanup || 'off';
    state.settings.lastAutoCleanupAt = result.lastAutoCleanupAt || null;
    renderCleanup();
  } catch { state.cleanup = []; }
}
function cleanupTotalBytes() {
  return [...state.cleanupSelection].reduce((sum, id) => { const s = state.cleanupSizes[id]; return sum + (s && s.bytes > 0 ? s.bytes : 0); }, 0);
}
function renderCleanup() {
  updateTuneupCounts();
  const host = $('#cleanup-list'); if (!host) return;
  const scanned = Object.keys(state.cleanupSizes).length > 0;
  const busy = state.cleanupScanning || state.cleanupRunning || Boolean(state.operationId);
  $('#cleanup-scan').disabled = busy;
  $('#cleanup-scan').textContent = state.cleanupScanning ? 'Scanning…' : 'Scan for reclaimable space ↻';
  $('#cleanup-run').disabled = !state.cleanupSelection.size || busy;
  $('#cleanup-run').textContent = state.cleanupRunning ? 'Cleaning…' : (state.cleanupSelection.size ? `Clean selected (${state.cleanupSelection.size})` : 'Clean selected');
  const total = cleanupTotalBytes();
  $('#cleanup-total-value').textContent = scanned ? (total > 0 ? formatBytes(total) : (state.cleanupSelection.size ? '0 B' : '—')) : '—';
  host.innerHTML = state.cleanup.map((t) => {
    const checked = state.cleanupSelection.has(t.id);
    const size = state.cleanupSizes[t.id];
    const sizeText = state.cleanupScanning ? '<span class="cleanup-size scanning">scanning…</span>'
      : size ? `<span class="cleanup-size${(size.bytes > 0 || size.freed > 0) ? ' has' : ''}">${size.emptied ? 'emptied' : size.unknown ? 'ready' : formatBytes(size.bytes)}${size.freed > 0 ? ` · freed ${formatBytes(size.freed)}` : ''}</span>`
      : '<span class="cleanup-size">—</span>';
    return `<label class="cleanup-item${checked ? ' selected' : ''}"><input type="checkbox" data-cleanup-check="${escapeHtml(t.id)}" ${checked ? 'checked' : ''}><span class="cleanup-info"><span class="cleanup-item-head"><strong>${escapeHtml(t.label)}</strong>${t.elevated ? '<span class="admin-badge" title="Needs administrator approval">🛡 admin</span>' : ''}</span><small>${escapeHtml(t.description)}</small><span class="cleanup-pills"><span class="soft-pill">${escapeHtml(t.benefit)}</span></span></span>${sizeText}</label>`;
  }).join('');
}
async function scanCleanup() {
  if (state.cleanupScanning || state.cleanupRunning) return;
  state.cleanupScanning = true; renderCleanup();
  try {
    const result = await api.scanCleanup({ ids: state.cleanup.map((t) => t.id) });
    if (result.ok) { const sizes = {}; for (const [id, info] of Object.entries(result.targets || {})) sizes[id] = { bytes: info.bytes, files: info.files, unknown: info.unknown, accessible: info.accessible }; state.cleanupSizes = sizes; }
    else notify(result.message || 'Could not measure reclaimable space.', 'warning');
  } catch (error) { notify(`Scan failed: ${error.message}`, 'error'); }
  finally { state.cleanupScanning = false; renderCleanup(); }
}
async function runCleanup() {
  const ids = [...state.cleanupSelection]; if (!ids.length || state.cleanupRunning) return;
  const items = state.cleanup.filter((t) => ids.includes(t.id));
  const needsAdmin = items.some((t) => t.elevated);
  const total = cleanupTotalBytes();
  const body = `${ids.length} location(s) selected${total > 0 ? `, about ${formatBytes(total)} reclaimable` : ''}.

${items.map((t) => `• ${t.label}`).join('\n')}

${needsAdmin ? 'Windows will ask once for administrator approval to clean the admin-level locations. ' : ''}Files in use and very recent temporary files are skipped. This permanently deletes the listed temporary and cache files.`;
  const ok = await askModal({ title: 'Clean the selected locations?', body, confirmText: needsAdmin ? 'Clean (approve admin prompt)' : 'Clean selected', icon: '🧹' });
  if (!ok) return;
  state.cleanupRunning = true; renderCleanup();
  try {
    const result = await api.runCleanup({ ids });
    if (result.ok) {
      for (const [id, info] of Object.entries(result.targets || {})) { state.cleanupSizes[id] = { ...(state.cleanupSizes[id] || {}), bytes: 0, freed: info.freed > 0 ? info.freed : 0, emptied: info.deleted < 0, unknown: false }; }
      notify(`Freed ${formatBytes(result.freed)} across ${result.deleted} item(s)${result.errors ? ` · ${result.errors} item(s) were in use and skipped` : ''}.`, result.errors ? 'warning' : 'success');
      state.cleanupSelection.clear();
    } else if (result.declined) notify(result.message, 'warning');
    else notify(result.message || 'The cleanup could not be completed.', 'error');
  } catch (error) { notify(`Cleanup failed: ${error.message}`, 'error'); }
  finally { state.cleanupRunning = false; renderCleanup(); }
}
// "Customize preferences": live Windows switches, DNS, multiplane overlay and power plan.
const PREF_TEXT = {
  'bsod-verbose': ['Detailed blue-screen (BSoD) information', 'Shows the technical stop-code details on a crash screen instead of the sad face.'],
  'dark-theme': ['Dark theme for Windows', 'Use dark mode for Windows and apps.'],
  'long-paths': ['Enable long file paths', 'Allows paths longer than 260 characters for apps that support it, such as developer tools.'],
  'file-extensions': ['Show file extensions', 'Shows .exe, .pdf and other extensions in File Explorer so disguised files are easier to spot.'],
  'hidden-files': ['Show hidden files', 'Shows hidden files and folders in File Explorer.'],
  'game-mode': ['Game Mode', 'Lets Windows prioritise games and pause some background work while you play.'],
  'lock-screen-off': ['Skip the lock screen', 'Go straight to the sign-in box instead of the picture lock screen.'],
  'logon-blur': ['Sign-in screen blur', 'Blurs the background image on the sign-in screen.'],
  'logon-verbose': ['Detailed sign-in and shutdown messages', 'Shows what Windows is doing (for example “Applying user settings”) while signing in or shutting down.'],
  'new-outlook': ['New Outlook for Windows', 'Uses the new Outlook app instead of classic Outlook, where both are installed.'],
  'mouse-acceleration': ['Mouse acceleration', 'Enhance pointer precision. Many gamers turn this off for consistent aim.'],
  'numlock-startup': ['Num Lock on at startup', 'Turns Num Lock on at the sign-in screen and when you sign in.'],
  's0-network': ['Network connectivity in Modern Standby', 'Keeps Wi-Fi/Ethernet connected while the PC sleeps on mains power (laptops and modern-standby PCs).'],
  's3-sleep': ['Classic S3 sleep instead of Modern Standby', 'Uses traditional sleep on PCs whose firmware still supports it, which can stop a laptop draining in your bag. Restart required.'],
  'scrollbars-visible': ['Always show scrollbars', 'Keeps scrollbars visible instead of hiding them until you hover.'],
  'settings-home': ['Settings home page', 'Shows the Home page (with recommendations) when Settings opens.'],
  'start-bing-search': ['Bing web results in Start search', 'Includes web results from Bing when you search from the Start menu.'],
  'start-recommendations': ['Start menu recommendations', 'Shows the Recommended section in Start. Turning it off also disables Windows Spotlight on the lock screen.'],
  'sticky-keys': ['Sticky Keys shortcut', 'Pressing Shift five times offers to turn on Sticky Keys. Many gamers turn the shortcut off.'],
  'battery-percentage': ['Battery percentage in the system tray', 'Shows the battery percentage next to the battery icon (laptops, recent Windows 11).'],
  'taskbar-centered': ['Centred taskbar icons', 'Centres the taskbar icons; turn off to align them left like Windows 10.'],
  'taskbar-search': ['Search icon on the taskbar', 'Shows the search icon on the taskbar.'],
  'taskbar-task-view': ['Task View button on the taskbar', 'Shows the Task View (virtual desktops) button.'],
  'window-snapping': ['Window snapping', 'Snap windows to screen edges and corners by dragging them.']
};
async function loadPreferences() {
  const grid = $('#prefs-grid'); if (!grid) return;
  try {
    const r = await api.getPreferences();
    if (!r?.ok) { grid.innerHTML = `<div class="empty-panel">${escapeHtml(r?.message || 'Could not read the current Windows settings.')}</div>`; return; }
    state.prefs = r.items || []; state.prefsLoaded = true;
    if (r.mpo) $('#mpo-select').value = r.mpo;
    $('#prefs-elevated-note')?.classList.toggle('hidden', !r.elevated);
    renderPreferences();
  } catch (error) { grid.innerHTML = `<div class="empty-panel">${escapeHtml(`Could not read the current Windows settings: ${error.message}`)}</div>`; }
  loadDns(); loadPowerPlan();
}
function renderPreferences() {
  const grid = $('#prefs-grid'); if (!grid) return;
  const items = state.prefs.filter((p) => PREF_TEXT[p.id]).sort((a, b) => PREF_TEXT[a.id][0].localeCompare(PREF_TEXT[b.id][0]));
  grid.innerHTML = items.map((p) => { const [label, desc] = PREF_TEXT[p.id]; return `<div class="pref-row${state.prefsBusy.has(p.id) ? ' busy' : ''}"><label class="switch"><input type="checkbox" data-pref="${escapeHtml(p.id)}" ${p.on ? 'checked' : ''} aria-label="${escapeHtml(label)}"><span class="switch-slider"></span></label><span class="pref-copy"><strong>${escapeHtml(label)}${p.admin ? ' <span class="admin-badge" title="Needs administrator approval">🛡 admin</span>' : ''}</strong><small>${escapeHtml(desc)}</small></span></div>`; }).join('') || '<div class="empty-panel">No preferences are available.</div>';
}
async function togglePreference(id, on) {
  const pref = state.prefs.find((p) => p.id === id); if (!pref || state.prefsBusy.has(id)) return;
  state.prefsBusy.add(id); renderPreferences();
  try {
    const r = await api.setPreference({ id, on });
    if (r.ok) { pref.on = Boolean(r.on); notify(`${PREF_TEXT[id]?.[0] || id}: ${pref.on ? 'on' : 'off'}.`, 'success'); }
    else notify(r.message || 'Windows did not accept the change.', r.declined ? 'warning' : 'error');
  } catch (error) { notify(`Could not change this setting: ${error.message}`, 'error'); }
  finally { state.prefsBusy.delete(id); renderPreferences(); }
}
async function loadDns() {
  try {
    const r = await api.getDns(); if (!r?.ok) return;
    $('#dns-select').innerHTML = r.providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}${p.servers.length ? ` (${escapeHtml(p.servers[0])})` : ''}</option>`).join('');
    $('#dns-select').value = r.provider;
    const servers = r.adapters?.[0]?.servers?.join(', ');
    $('#dns-current').textContent = servers ? `Current DNS on ${r.adapters[0].name}: ${servers}.` : 'Choose which DNS service resolves website names on every connected adapter.';
  } catch { /* leave defaults */ }
}
async function loadPowerPlan() {
  try {
    const r = await api.getPowerPlan(); if (!r?.ok) return;
    $('#power-plan-status').textContent = r.installed ? `Ultimate Performance is installed${r.active ? ' and active' : ` (active plan: ${r.activeName})`}. Not for laptops: it shortens battery life and adds heat.` : `Not installed (active plan: ${r.activeName || 'unknown'}). Not for laptops: it shortens battery life and adds heat.`;
    $('#power-plan-add').disabled = Boolean(r.installed && r.active); $('#power-plan-remove').disabled = !r.installed;
  } catch { /* leave defaults */ }
}
async function runSystemControl(button, call, after) {
  button.disabled = true;
  try { const r = await call(); notify(r.message || (r.ok ? 'Done.' : 'Windows did not accept the change.'), r.ok ? 'success' : r.declined ? 'warning' : 'error'); if (after) await after(r); }
  catch (error) { notify(`Could not apply this change: ${error.message}`, 'error'); }
  finally { button.disabled = false; }
}
async function loadDebloat() { const result = await api.getDebloat(); state.debloat = result.items || []; renderDebloat(); }
function debloatCard(item) {
  const checked = state.debloatSelection.has(item.id);
  const done = item.applied || item.removed;
  const status = item.action ? (done ? '<span class="soft-pill">Ran before</span>' : '')
    : done ? '<span class="soft-pill">Previously applied</span>' : (item.manualAction ? '<span class="soft-pill caution">Manual change in Windows Settings</span>' : '');
  const kindPill = item.action ? 'One-time action' : item.reversible ? 'Reversible · Undo after applying' : 'App removal · reinstall separately';
  return `<article class="debloat-card ${done && !item.action ? 'applied' : ''}"><label class="debloat-label"><input type="checkbox" data-debloat-check="${escapeHtml(item.id)}" ${checked ? 'checked' : ''}><span class="debloat-copy"><strong>${escapeHtml(item.title)}${item.admin ? ' <span class="admin-badge" title="Needs administrator approval">🛡 admin</span>' : ''}</strong><p>${escapeHtml(item.description)}</p><span class="meta-row"><span class="soft-pill">${escapeHtml(item.category)}</span><span class="soft-pill ${item.risk === 'Medium' ? 'caution' : item.risk === 'High' ? 'danger' : ''}">${escapeHtml(item.risk)} risk</span><span class="soft-pill">${kindPill}</span>${item.restart ? '<span class="soft-pill">Restart needed</span>' : ''}${status}</span></span></label>${item.reversible && !item.action && (item.applied || item.backupAvailable) ? `<button type="button" class="mini-action" data-undo-debloat="${escapeHtml(item.id)}">${item.applied ? 'Undo this change' : 'Restore saved values'}</button>` : ''}</article>`;
}
function renderDebloat() {
  updateTuneupCounts();
  const reversible = state.debloat.filter((x) => x.reversible && !x.action).length;
  $('#debloat-meta').textContent = `${state.debloat.length} options · ${reversible} reversible · ${state.debloat.filter((x) => x.kind === 'appx').length} app removals · ${state.debloat.filter((x) => x.admin).length} need administrator approval`;
  $('#debloat-apply').disabled = !state.debloatSelection.size;
  $('#debloat-apply').textContent = state.debloatSelection.size ? `Apply selected changes (${state.debloatSelection.size})` : 'Apply selected changes';
  const q = state.debloatSearch.trim().toLowerCase();
  const visible = state.debloat.filter((item) => [item.title, item.description, item.category, item.risk].join(' ').toLowerCase().includes(q));
  const essential = visible.filter((x) => x.tier !== 'advanced'); const advanced = visible.filter((x) => x.tier === 'advanced');
  const section = (title, sub, items, cls) => items.length ? `<div class="debloat-tier ${cls}"><div class="debloat-tier-head"><h3>${title}</h3><span>${sub}</span></div><div class="debloat-tier-grid">${items.map(debloatCard).join('')}</div></div>` : '';
  const simple = isSimpleMode();
  // Advanced tweaks always sit under a distinct warning. In Simple mode the warning stands in
  // for the list (filling the right-hand column) until the user chooses to show them.
  const advancedWarning = `<div class="advanced-warning" role="note"><div class="advanced-warning-icon" aria-hidden="true">⚠</div><div><strong>Advanced tweaks — for experienced users</strong><p>These change deeper Windows behaviour, remove built-in apps or need administrator rights. Some cannot be undone with one click. Only apply what you understand, and create a restore point first.</p></div></div>`;
  const collapsed = simple && !state.showAdvancedTweaks;
  const advancedSection = !advanced.length ? '' : collapsed
    ? `<div class="debloat-tier tier-advanced tier-advanced-collapsed"><div class="debloat-tier-head"><h3>Advanced tweaks — caution</h3><span>${escapeHtml(`${advanced.length} hidden in Simple mode`)}</span></div>${advancedWarning}<button class="button button-quiet advanced-reveal" type="button" id="advanced-reveal">${escapeHtml(`Show ${advanced.length} advanced tweaks anyway`)}</button></div>`
    : `<div class="debloat-tier tier-advanced"><div class="debloat-tier-head"><h3>Advanced tweaks — caution</h3><span>Read each description before applying</span></div>${advancedWarning}<div class="debloat-tier-grid">${advanced.map(debloatCard).join('')}</div>${simple ? '<button class="button button-quiet advanced-reveal" type="button" id="advanced-hide">Hide advanced tweaks</button>' : ''}</div>`;
  $('#debloat-grid').innerHTML = (section('Essential tweaks', 'Safe for most PCs', essential, 'tier-essential') + advancedSection) || '<div class="empty-panel">No tune-up options match your search.</div>';
  $('#advanced-reveal')?.addEventListener('click', () => { state.showAdvancedTweaks = true; renderDebloat(); });
  $('#advanced-hide')?.addEventListener('click', () => { state.showAdvancedTweaks = false; renderDebloat(); });
}
function selectTweakPreset(name) {
  const ids = state.catalog?.tweakPresets?.[name] || [];
  state.debloatSelection = new Set(ids.filter((id) => state.debloat.some((x) => x.id === id && !(x.applied && !x.action))));
  renderDebloat();
  notify(name === 'minimal' ? `Minimal preset selected (${state.debloatSelection.size} items not yet applied).` : `Standard preset selected (${state.debloatSelection.size} items not yet applied).`, 'info');
}
async function applyDebloatSelection() {
  const ids = [...state.debloatSelection]; if (!ids.length) return;
  if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
  const items = ids.map((id) => state.debloat.find((x) => x.id === id)).filter(Boolean);
  const removals = items.filter((x) => x.kind === 'appx').length;
  const needsAdmin = items.some((x) => x.admin);
  const hasRestorePoint = ids.includes('restore-point-create');
  const body = `${ids.length} changes are selected.${removals ? ` ${removals} remove optional apps and cannot be automatically restored.` : ''} Settings are backed up so you can undo them.${needsAdmin ? ' Windows will ask once for administrator approval for the system-level changes.' : ''}${hasRestorePoint ? ' A restore point is created first.' : ' Tip: include “Create a restore point” for an extra safety net.'}`;
  showModal({ title: 'Apply selected Windows changes?', body, confirmText: needsAdmin ? 'Apply (approve admin prompt)' : 'Apply selected', icon: '🛠' }, async () => {
    if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
    state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
    openInstallDrawer(`Applying ${ids.length} Windows tune-up change(s)`, { kicker: 'WINDOWS TUNE-UP', unit: 'changes processed', pausable: false, status: 'Applying selected changes…' });
    setBusy(true, '', { cancellable: false }); updateQueueProgress(0, ids.length);
    appendOutput(`Applying ${ids.length} selected change(s) for the current Windows user…\n`);
    let completed = 0; let manual = 0; let failed = 0; let processed = 0; let restartRecommended = false;
    const systemIds = ids.filter((id) => state.debloat.find((x) => x.id === id)?.system);
    const legacyIds = ids.filter((id) => !systemIds.includes(id));
    try {
      if (systemIds.length) {
        $('#drawer-status').textContent = `Applying ${systemIds.length} system change(s)…`;
        appendOutput(`\n=== System changes (${systemIds.length}) ===\n`, { scroll: true });
        let r;
        try { r = await api.applySystemTweaks({ ids: systemIds }); }
        catch (error) { r = { ok: false, message: `Request failed: ${error.message || 'Unknown error.'}` }; }
        if (!r.ok) { appendOutput(`${r.message || 'The system changes could not be applied.'}\n`, { scroll: true }); failed += systemIds.length; }
        else {
          for (const id of systemIds) {
            const one = r.results?.[id] || { ok: false, message: 'No result was returned.' };
            appendOutput(`${one.ok ? '✓' : '✗'} ${one.message || ''}\n`, { scroll: true });
            if (one.ok) completed++; else failed++;
          }
          restartRecommended = Boolean(r.restartRecommended);
        }
        processed += systemIds.length; updateQueueProgress(processed, ids.length);
      }
      for (const id of legacyIds) {
        const item = state.debloat.find((x) => x.id === id);
        const title = item?.title || id;
        $('#drawer-status').textContent = `Applying ${title}…`;
        appendOutput(`\n=== ${title} ===\n`, { scroll: true });
        let r;
        try { r = await api.applyDebloat({ id }); }
        catch (error) { r = { ok: false, message: `Request failed: ${error.message || 'Unknown error.'}` }; }
        appendOutput(`${r.message || (r.ok ? 'Completed.' : 'Could not apply this change.')}\n${r.output ? `${r.output}\n` : ''}`, { scroll: true });
        if (r.ok) completed++; else if (r.manualAction) manual++; else failed++;
        processed++; updateQueueProgress(processed, ids.length);
      }
    } finally {
      state.debloatSelection.clear();
      try { await loadDebloat(); } catch { /* the list refreshes next time the page opens */ }
      await finishCurrentOperation(); state.installing = false; renderPlan();
    }
    const summary = `${completed} of ${ids.length} changes applied${manual ? ` · ${manual} requires a manual Windows Settings change` : ''}${failed ? ` · ${failed} could not be applied` : ''}.${restartRecommended ? ' Restart Windows to finish some changes.' : ''}`;
    $('#drawer-title').textContent = 'Windows tune-up finished';
    $('#drawer-status').textContent = summary;
    appendOutput(`\n${summary}\n`, { scroll: true });
    notify(summary, failed ? 'error' : manual ? 'warning' : 'success');
  });
}
async function undoDebloat(id) {
  const item = state.debloat.find((x) => x.id === id);
  if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
  showModal({ title: `Undo ${item?.title || 'this setting'}?`, body: item?.admin ? 'OpenCrate will restore the saved previous values, including system settings and service start types. Windows will ask for administrator approval.' : 'OpenCrate will restore the saved previous registry values for the current Windows user.', confirmText: 'Undo change', icon: '↶' }, async () => {
    if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
    const title = item?.title || 'this setting';
    state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
    openInstallDrawer(`Undoing ${title}`, { kicker: 'WINDOWS TUNE-UP', unit: 'changes processed', pausable: false, status: 'Restoring saved values…' });
    setBusy(true, '', { cancellable: false }); updateQueueProgress(0, 1);
    let r;
    try {
      try { r = await api.undoDebloat({ id }); }
      catch (error) { r = { ok: false, message: `Request failed: ${error.message || 'Unknown error.'}` }; }
      appendOutput(`${r.message || ''}\n${r.output ? `${r.output}\n` : ''}`, { scroll: true });
      updateQueueProgress(1, 1);
      $('#drawer-title').textContent = r.ok ? 'Windows tune-up change undone' : 'Undo did not complete';
      $('#drawer-status').textContent = r.message || (r.ok ? 'Undo complete.' : 'Undo failed.');
      try { await loadDebloat(); } catch { /* refreshed next visit */ }
    } finally { await finishCurrentOperation(); state.installing = false; renderPlan(); }
    notify(r.message || 'Undo complete.', r.ok ? 'success' : 'error');
  });
}

// Preferences and sign-in update prompt
// Interface language: see i18n.js. Translations are applied to everything the app shows.
function applyLanguage(language) {
  if (window.OpenCrateI18n) window.OpenCrateI18n.setLanguage(language);
  window.requestAnimationFrame(fitDockNav);
}
// Layouts rearrange the same interface; only Gallery moves an element (the category list goes into the sidebar).
function applyLayout(value) {
  const layout = LAYOUTS.includes(value) ? value : 'classic';
  document.documentElement.dataset.layout = layout;
  window.requestAnimationFrame(updatePlanScrollHints);
  setLayoutChoice(layout);
  const filters = $('#category-filters');
  if (filters) {
    if (layout === 'gallery') { if (filters.parentElement !== $('#sidebar-categories')) $('#sidebar-categories').append(filters); }
    else if (filters.parentElement === $('#sidebar-categories')) $('.explore-search-row').before(filters);
  }
  setProfilesOpen(false); setBasketOpen(false);
  updatePlanVisibility();
  fitDockNav();
  if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour());
}
// In Dock, the top bar shows icons only when the labels would not fit (narrow window, large scale or long translations).
function fitDockNav() {
  const sidebar = $('.sidebar'); if (!sidebar) return;
  sidebar.classList.remove('dock-compact');
  if (document.documentElement.dataset.layout !== 'dock') return;
  const nav = $('.primary-nav');
  if (nav.scrollWidth > nav.clientWidth + 1) sidebar.classList.add('dock-compact');
}
const floatingPlanLayout = () => ['dock', 'gallery'].includes(document.documentElement.dataset.layout);
function setProfilesOpen(open) {
  const toggle = $('#profiles-toggle'); if (!toggle) return;
  $('.sidebar').classList.toggle('profiles-open', Boolean(open));
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function setBasketOpen(open) {
  const toggle = $('#plan-basket-toggle'); if (!toggle) return;
  $('.app-shell').classList.toggle('basket-open', Boolean(open));
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  toggle.textContent = open ? 'Hide list' : 'Show list';
}
function applyAppearance(appearance = {}) {
  const theme = ['dark', 'light', 'midnight'].includes(appearance.theme) ? appearance.theme : 'dark';
  const scale = Math.max(85, Math.min(135, Number(appearance.uiScale) || 110));
  const textSize = ['small', 'normal', 'large'].includes(appearance.textSize) ? appearance.textSize : 'normal';
  const density = ['compact', 'comfortable', 'spacious'].includes(appearance.density) ? appearance.density : 'comfortable';
  document.documentElement.dataset.theme = theme;
  document.body.style.zoom = `${scale}%`;
  document.body.style.setProperty('--inverse-ui-scale', String(100 / scale));
  document.body.dataset.textSize = textSize;
  document.body.dataset.density = density;
  $('#theme-select').value = theme; $('#ui-scale').value = scale; $('#ui-scale-value').textContent = `${scale}%`;
  $('#text-size-select').value = textSize; $('#density-select').value = density;
  const lang = ['en', 'el', 'es'].includes(appearance.language) ? appearance.language : 'en';
  $('#language-select').value = lang; applyLanguage(lang);
  applyLayout(appearance.layout);
  if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour());
}
function resetAppearanceDraft() {
  const saved = { ...DEFAULT_APPEARANCE, ...(state.settings.appearance || {}) };
  setLayoutChoice(saved.layout);
  $('#theme-select').value = saved.theme;
  $('#ui-scale').value = saved.uiScale;
  $('#ui-scale-value').textContent = `${saved.uiScale}%`;
  $('#text-size-select').value = saved.textSize;
  $('#density-select').value = saved.density;
  $('#language-select').value = saved.language;
  updateAppearanceSaveState();
}
async function saveAppearance(options = {}) {
  const appearance = readAppearanceControls();
  $('#save-appearance').disabled = true;
  try {
    const result = await api.saveSettings({ appearance });
    if (!result.ok) { notify(result.message || 'Could not save appearance settings.', 'error'); updateAppearanceSaveState(); return false; }
    state.settings.appearance = { ...result.appearance };
    applyAppearance(result.appearance);
    updateAppearanceSaveState();
    notify('Appearance settings saved and applied.', 'success');
    if (options.navigateAfter && state.pendingView) {
      const target = state.pendingView; state.pendingView = null;
      $('#settings-unsaved-backdrop').classList.add('hidden');
      commitView(target);
    }
    return true;
  } catch (error) {
    notify(error.message || 'Could not save appearance settings.', 'error');
    updateAppearanceSaveState();
    return false;
  }
}
async function loadSettings() {
  state.settings = await api.getSettings();
  state.settings.appearance = { ...DEFAULT_APPEARANCE, ...(state.settings.appearance || {}) };
  state.settings.acceptUpdateRestartRisk = Boolean(state.settings.acceptUpdateRestartRisk);
  state.settings.welcomeGuideCompleted = Boolean(state.settings.welcomeGuideCompleted);
  $('#accept-update-restart-risk-toggle').checked = state.settings.acceptUpdateRestartRisk;
  $('#startup-updates-toggle').checked = Boolean(state.settings.startupUpdateCheckEnabled);
  state.settings.consoleEnabled = state.settings.consoleEnabled !== false;
  state.settings.consoleMinimized = Boolean(state.settings.consoleMinimized);
  $('#console-enabled-toggle').checked = state.settings.consoleEnabled;
  applyConsoleMode();
  state.settings.notifyOnComplete = state.settings.notifyOnComplete !== false;
  state.settings.chimeOnComplete = state.settings.chimeOnComplete !== false;
  $('#notify-complete-toggle').checked = state.settings.notifyOnComplete;
  $('#chime-complete-toggle').checked = state.settings.chimeOnComplete;
  state.settings.toastsEnabled = state.settings.toastsEnabled !== false;
  if (!['basic', 'advanced'].includes(state.settings.experienceLevel)) state.settings.experienceLevel = state.settings.welcomeGuideCompleted ? 'advanced' : null;
  applyExperience(state.settings.experienceLevel);
  $('#experience-select').value = state.settings.experienceLevel || 'advanced';
  state.settings.showDownloadCounts = state.settings.showDownloadCounts !== false;
  $('#download-counts-toggle').checked = state.settings.showDownloadCounts;
  $('#app-update-mode').value = ['auto', 'notify', 'off'].includes(state.settings.appUpdates) ? state.settings.appUpdates : 'notify';
  $('#app-update-beta').checked = state.settings.includeBetaUpdates === true;
  $('#close-action-select').value = state.settings.closeAction === 'tray' ? 'tray' : 'quit';
  $('#start-hidden-toggle').checked = state.settings.startHiddenInTray !== false;
  $('#toasts-toggle').checked = state.settings.toastsEnabled;
  applyShortcutSettings(state.settings.shortcuts);
  { const v = ($('.version-line span')?.textContent || '').replace(/^v/i, ''); if (v && $('#about-version')) $('#about-version').textContent = v; }
  // Automatic cleanup interval + last-run note
  try {
    const c = await api.getCleanup();
    state.settings.autoCleanup = c.autoCleanup || 'off';
    state.settings.lastAutoCleanupAt = c.lastAutoCleanupAt || null;
  } catch { /* leave defaults */ }
  const sel = $('#auto-cleanup-select');
  if (sel) {
    sel.value = state.settings.autoCleanup || 'off';
    const note = $('#auto-cleanup-last');
    if (note) note.textContent = state.settings.lastAutoCleanupAt ? `Last automatic cleanup: ${new Date(state.settings.lastAutoCleanupAt).toLocaleString()}.` : 'No automatic cleanup has run yet.';
  }
  $('#local-data-path').textContent = state.settings.userDataPath || '%APPDATA%\\OpenCrate';
  if (state.settings.dataLocationStartupIssue) { $('#local-data-status').textContent = state.settings.dataLocationStartupIssue; notify(state.settings.dataLocationStartupIssue, 'warning'); }
  applyAppearance(state.settings.appearance);
  state.settingsAppearanceLoaded = true;
  updateAppearanceSaveState();
  $('#app-update-status').textContent = 'Ready to check the official OpenCrate GitHub releases.';
}
async function checkOpenCrateUpdate() {
  $('#app-update-check').disabled = true; $('#app-update-status').textContent = 'Checking OpenCrate releases on GitHub…';
  try {
    const result = await api.checkAppUpdate();
    state.appUpdate = result;
    $('#app-update-status').textContent = result.message || 'Update check finished.';
    if (!result.ok) { notify(result.message || 'Could not check GitHub releases.', 'warning'); return result; }
    renderAppUpdateButtons();
    if (result.updateAvailable) notify(`OpenCrate ${result.latestVersion} is available.`, 'success');
    else notify(result.message, 'success');
    return result;
  } catch (error) { $('#app-update-status').textContent = error.message; notify(error.message, 'error'); return null; }
  finally { $('#app-update-check').disabled = false; }
}
// ---- OpenCrate self-update UI (1.5.5) ----
function renderAppUpdateButtons() {
  const info = state.appUpdate; const st = state.appUpdateState || {};
  const install = $('#app-update-install'); const notes = $('#app-update-notes');
  const available = Boolean(info?.updateAvailable);
  $('#app-update-check').classList.toggle('button-primary', !available && !st.ready);
  $('#app-update-check').classList.toggle('button-quiet', available || Boolean(st.ready));
  notes.classList.toggle('hidden', !available || !info.releaseUrl);
  if (available && !info.canSelfUpdate) {
    install.classList.remove('hidden'); install.textContent = 'Open release page ↗'; install.dataset.mode = 'page';
  } else if (available || st.ready) {
    install.classList.remove('hidden'); install.dataset.mode = 'install';
    install.textContent = st.ready ? `Restart & install ${st.readyVersion || info?.latestVersion || ''}`.trim() : `Download & install ${info?.latestVersion || ''}`.trim();
    install.disabled = st.phase === 'downloading';
  } else install.classList.add('hidden');
  const pill = $('#app-update-pill');
  pill.classList.toggle('hidden', !(st.ready || available));
  pill.classList.toggle('is-ready', Boolean(st.ready));
  $('#app-update-pill-label').textContent = st.ready ? 'Restart to update' : `Update ${info?.latestVersion || ''} available`.replace(/\s+available$/, ' available');
}
function renderAppUpdateState(value) {
  state.appUpdateState = value || {};
  updateDialogFromState(state.appUpdateState);
  const st = state.appUpdateState; const bar = $('#app-update-progress');
  if (st.phase === 'downloading') {
    bar.classList.remove('hidden');
    const pct = st.total ? Math.min(100, Math.round((st.received / st.total) * 100)) : 0;
    $('#app-update-bar-fill').style.width = `${pct}%`;
    $('#app-update-progress-label').textContent = `Downloading OpenCrate ${st.latestVersion || ''} — ${formatBytes(st.received || 0)} of ${formatBytes(st.total || 0)} (${pct}%)`;
  } else bar.classList.add('hidden');
  if (st.phase === 'ready') $('#app-update-status').textContent = `OpenCrate ${st.readyVersion || st.latestVersion} is downloaded and verified. Restart to install it.`;
  if (st.phase === 'error' && st.message) $('#app-update-status').textContent = st.message;
  renderAppUpdateButtons();
}
// ---- Update window (progress for download → verify → install → reopen) ----
const UPDATE_STEPS = ['download', 'verify', 'install', 'reopen'];
function setUpdateDialog({ step = null, done = [], percent = null, status = '', error = false, log = '', go = null, close = 'Not now', page = false, busy = false } = {}) {
  const dlg = $('#update-dialog');
  dlg.classList.toggle('is-error', error); dlg.classList.toggle('is-busy', busy);
  $$('#update-steps li').forEach((li) => { const name = li.dataset.step; li.classList.toggle('active', name === step); li.classList.toggle('done', done.includes(name)); });
  const bar = $('#update-dialog-bar');
  bar.classList.toggle('indeterminate', percent === null && busy && !error);
  $('#update-dialog-fill').style.width = percent === null ? (busy && !error ? '' : '0%') : `${Math.max(0, Math.min(100, percent))}%`;
  $('#update-dialog-status').textContent = status;
  $('#update-dialog-log').classList.toggle('hidden', !log); $('#update-dialog-log').textContent = log;
  const goBtn = $('#update-dialog-go'); goBtn.classList.toggle('hidden', !go); if (go) goBtn.textContent = go;
  $('#update-dialog-close').textContent = close; $('#update-dialog-close').classList.toggle('hidden', busy && step === 'install');
  $('#update-dialog-page').classList.toggle('hidden', !page);
}
async function openUpdateDialog() {
  try { const fresh = await api.getAppUpdateState(); if (fresh) state.appUpdateState = { ...(state.appUpdateState || {}), ...fresh }; } catch { /* use what we have */ }
  const info = state.appUpdate || {}; const st = state.appUpdateState || {};
  const version = st.readyVersion || info.latestVersion || st.latestVersion || '';
  $('#update-dialog-title').textContent = version ? `Update to OpenCrate ${version}` : 'Update OpenCrate';
  state.updateDialogOpen = true;
  $('#update-dialog').classList.remove('hidden');
  if (st.lastIssue && st.lastIssue.version === version) {
    setUpdateDialog({ step: 'install', done: ['download', 'verify'], error: true, status: 'The last attempt to install this update did not finish. The installer log is below. You can try again, or download the installer from the release page.', log: st.lastIssue.log, go: 'Try again', close: 'Close', page: true });
  } else if (st.ready) {
    setUpdateDialog({ step: 'install', done: ['download', 'verify'], percent: 100, status: 'The update is downloaded and verified. OpenCrate will close, the installer shows its progress, and OpenCrate reopens when it is done.', go: 'Install now' });
  } else {
    setUpdateDialog({ step: 'download', status: `OpenCrate will download the installer from GitHub (${formatBytes(info.assetSize || 0)}), check its SHA-256 fingerprint, then close, update and reopen. Finish any running installs first.`, go: 'Update now' });
  }
}
function closeUpdateDialog() { state.updateDialogOpen = false; $('#update-dialog').classList.add('hidden'); }
// Live progress pushed from the main process while the dialog is open.
function updateDialogFromState(st) {
  if (!state.updateDialogOpen || !st) return;
  if (st.phase === 'downloading') {
    const pct = st.total ? Math.round((st.received / st.total) * 100) : null;
    setUpdateDialog({ step: 'download', percent: pct, busy: true, status: `Downloading — ${formatBytes(st.received || 0)} of ${formatBytes(st.total || 0)}${pct === null ? '' : ` (${pct}%)`}`, close: 'Hide' });
  } else if (st.phase === 'verifying') {
    setUpdateDialog({ step: 'verify', done: ['download'], percent: null, busy: true, status: 'Checking the installer against the SHA-256 fingerprint published on GitHub…', close: 'Hide' });
  } else if (st.phase === 'error' && st.message) {
    setUpdateDialog({ step: 'download', error: true, status: st.message, go: 'Try again', close: 'Close', page: true });
  }
}
async function runUpdateDialog() {
  const info = state.appUpdate || {};
  if (!state.appUpdateState?.ready || state.appUpdateState?.lastIssue) {
    if (!state.appUpdateState?.ready) {
      setUpdateDialog({ step: 'download', percent: 0, busy: true, status: 'Starting the download…', close: 'Hide' });
      const r = await api.downloadAppUpdate();
      if (!r?.ok) { setUpdateDialog({ step: 'download', error: true, status: r?.message || 'The update could not be downloaded.', go: 'Try again', close: 'Close', page: true }); return; }
    }
  }
  setUpdateDialog({ step: 'install', done: ['download', 'verify'], percent: null, busy: true, status: state.appUpdateState?.installKind === 'msi' ? 'Closing OpenCrate and opening the installer. Click Install, then Finish with “Run OpenCrate” ticked to reopen it.' : 'Closing OpenCrate and starting the installer, which shows its own progress. OpenCrate reopens automatically when it finishes.' });
  await new Promise((resolve) => window.setTimeout(resolve, 1200));
  const result = await api.installAppUpdate();
  if (!result?.ok) { setUpdateDialog({ step: 'install', done: ['download', 'verify'], error: true, status: result?.message || 'The update could not be started.', go: 'Try again', close: 'Close', page: true }); return; }
  // OpenCrate normally closes within a second. If it is somehow still open, never leave the user stuck.
  window.setTimeout(() => { if (state.updateDialogOpen) setUpdateDialog({ step: 'install', done: ['download', 'verify'], error: true, status: 'OpenCrate should have closed to let the installer run. Close OpenCrate yourself to continue, or try again.', go: 'Try again', close: 'Close', page: true }); }, 20000);
}
async function downloadAndInstallUpdate() {
  const info = state.appUpdate;
  if ($('#app-update-install').dataset.mode === 'page' && info?.releaseUrl) { openLink(info.releaseUrl); return; }
  openUpdateDialog();
}
async function startupAppUpdateCheck() {
  try {
    renderAppUpdateState(await api.getAppUpdateState());
    if (state.appUpdateState?.lastIssue) notify(`OpenCrate ${state.appUpdateState.lastIssue.version} was not installed. Open Settings → OpenCrate updates to see why and try again.`, 'warning');
    const mode = state.settings.appUpdates || 'notify';
    if (mode === 'off') return;
    const last = Date.parse(state.settings.lastAppUpdateCheckAt || '') || 0;
    if (Date.now() - last < 12 * 60 * 60 * 1000 && !state.appUpdateState?.ready) return;
    const result = await api.checkAppUpdate();
    state.appUpdate = result; renderAppUpdateButtons();
    if (!result?.ok || !result.updateAvailable) return;
    if (mode === 'auto' && result.canSelfUpdate && !result.ready) {
      const r = await api.downloadAppUpdate();
      if (r?.ok) notify(`OpenCrate ${result.latestVersion} is ready. Restart to update, or it installs when you close OpenCrate.`, 'success');
    } else notify(`OpenCrate ${result.latestVersion} is available. Use the update button at the top to install it.`, 'info');
  } catch { /* the update check is best-effort at startup */ }
}
// ---- Auto-update groups (1.5.6) ----
async function loadAutoGroups() {
  try { const r = await api.getAutoUpdateGroups(); if (r?.ok) { state.autoGroups = r.groups || []; state.autoGroupsRunning = Boolean(r.running); if (state.autoGroups.length && !state.autoGroupsTouched) state.autoGroupsOpen = true; renderAutoGroups(); } } catch { /* optional */ }
}
function relativeTime(iso) {
  const t = Date.parse(iso || ''); if (!t) return 'never';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now'; if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60); if (hours < 24) return `${hours} h ago`;
  return new Date(t).toLocaleDateString(state.settings?.appearance?.language || 'en');
}
function renderAutoGroups() {
  const section = $('#auto-groups'); if (!section) return;
  const groups = state.autoGroups || [];
  section.classList.toggle('hidden', !state.autoGroupsOpen);
  $('#auto-groups-toggle').setAttribute('aria-expanded', state.autoGroupsOpen ? 'true' : 'false');
  $('#auto-groups-toggle').classList.toggle('active', state.autoGroupsOpen);
  const enabled = groups.filter((g) => g.enabled).length;
  $('#auto-groups-count').textContent = groups.length ? String(enabled) : '';
  const host = $('#auto-groups-list');
  if (!groups.length) host.innerHTML = '<div class="empty-panel auto-groups-empty"><strong>No groups yet</strong><p>Create a group such as “Browsers” or “Gaming”, choose its apps and how often to update them.</p></div>';
  else host.innerHTML = groups.map((g) => {
    const running = state.autoGroupsRunning && state.autoGroupsCurrent?.group === g.name;
    // Values inserted into a sentence are translated on their own (the page translator handles the outer template).
    const tx = (text) => (window.OpenCrateI18n?.translate ? window.OpenCrateI18n.translate(text) : text);
    const last = g.lastRunAt ? `Last run ${tx(relativeTime(g.lastRunAt))}${g.lastResult?.message ? ` · ${tx(g.lastResult.message)}` : ''}` : 'Not run yet';
    const preview = g.packages.slice(0, 5).map((p) => escapeHtml(p.name)).join(', ') + (g.packages.length > 5 ? ` +${g.packages.length - 5}` : '');
    return `<article class="auto-group${g.enabled ? '' : ' is-paused'}${running ? ' is-running' : ''}" data-group-id="${escapeHtml(g.id)}">
      <label class="switch auto-group-switch" title="${g.enabled ? 'Pause this group' : 'Resume this group'}"><input type="checkbox" data-group-toggle ${g.enabled ? 'checked' : ''}><span class="switch-slider"></span></label>
      <div class="auto-group-copy"><strong>${escapeHtml(g.name)}</strong><span class="auto-group-meta">${escapeHtml(g.frequency === 'weekly' ? 'Every week' : 'Every day')} · ${g.packages.length} app(s)</span><small>${preview}</small><small class="auto-group-last">${running ? escapeHtml(`Updating ${state.autoGroupsCurrent.app}…`) : escapeHtml(last)}</small></div>
      <div class="auto-group-actions"><button class="button button-quiet" data-group-run ${state.autoGroupsRunning || !g.packages.length ? 'disabled' : ''}>Update now</button><button class="button button-quiet" data-group-edit>Edit</button><button class="button button-quiet auto-group-delete" data-group-delete aria-label="${escapeHtml(`Delete ${g.name}`)}">Delete</button></div></article>`;
  }).join('');
  $('#auto-groups-hint').textContent = state.settings?.closeAction === 'tray'
    ? 'OpenCrate keeps running in the hidden icons area after you close it, so groups update on schedule.'
    : 'Groups update while OpenCrate is open. To keep them updating after you close OpenCrate, choose “Keep running in the background” in Settings → Background.';
}
async function onAutoGroupAction(event) {
  const card = event.target.closest('[data-group-id]'); if (!card) return;
  const group = state.autoGroups.find((g) => g.id === card.dataset.groupId); if (!group) return;
  if (event.type === 'change' && event.target.matches('[data-group-toggle]')) {
    const r = await api.saveAutoUpdateGroup({ group: { ...group, enabled: event.target.checked } });
    if (r?.ok) { state.autoGroups = r.groups; renderAutoGroups(); notify(event.target.checked ? `“${group.name}” will update automatically.` : `“${group.name}” is paused.`, 'info'); }
    return;
  }
  if (event.type !== 'click') return;
  if (event.target.closest('[data-group-edit]')) openGroupEditor(group);
  else if (event.target.closest('[data-group-delete]')) {
    const ok = await askModal({ title: `Delete “${group.name}”?`, body: 'The apps stay installed; OpenCrate just stops updating them automatically as a group.', confirmText: 'Delete group', confirmDanger: true, icon: '🗑' });
    if (!ok) return;
    const r = await api.deleteAutoUpdateGroup({ id: group.id }); if (r?.ok) { state.autoGroups = r.groups; renderAutoGroups(); }
  } else if (event.target.closest('[data-group-run]')) {
    if (state.operationId) { notify('Wait for the current install or update to finish.', 'warning'); return; }
    state.autoGroupsRunning = true; state.autoGroupsCurrent = { group: group.name, app: '…' }; renderAutoGroups();
    try {
      const r = await api.runAutoUpdateGroup({ id: group.id });
      if (r?.groups) state.autoGroups = r.groups;
      if (r?.busy || r?.ok === false) notify(r.message || 'The group could not be updated right now.', 'warning');
      else notify(r.updated ? `${r.updated} app(s) in “${group.name}” were updated.` : (r.failed ? `${r.failed} update(s) in “${group.name}” could not be installed.` : `Everything in “${group.name}” is already up to date.`), r.failed ? 'warning' : 'success');
    } catch (error) { notify(error.message, 'error'); }
    finally { state.autoGroupsRunning = false; state.autoGroupsCurrent = null; renderAutoGroups(); }
  }
}
function groupEditorCandidates() {
  const valid = /^[A-Za-z0-9][A-Za-z0-9._+\-]{1,159}$/;
  const map = new Map();
  const add = (id, name, catalogId) => { if (!id || !valid.test(id)) return; const k = id.toLowerCase(); if (!map.has(k)) map.set(k, { id, name: name || id, catalogId: catalogId || null }); };
  for (const entry of state.installed || []) { const app = catalogAppForEntry(entry); add(entry.id, app?.name || entry.name, app?.id); }
  for (const u of state.updates || []) add(u.id, u.name, u.catalogId);
  for (const g of state.autoGroups || []) for (const p of g.packages) add(p.id, p.name, p.catalogId);
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function openGroupEditor(group) {
  const picked = new Map();
  if (group) for (const p of group.packages) picked.set(p.id.toLowerCase(), { ...p });
  else for (const u of state.updates || []) if (state.updateSelection.has(updateKey(u))) { const app = catalogAppForEntry(inventoryEntryForUpdate(u)); picked.set(String(u.id).toLowerCase(), { id: u.id, name: app?.name || u.name || u.id, catalogId: app?.id || u.catalogId || null }); }
  state.groupEditor = { id: group?.id || null, picked };
  $('#group-editor-title').textContent = group ? `Edit “${group.name}”` : 'New auto-update group';
  $('#group-name').value = group?.name || '';
  $('#group-frequency').value = group?.frequency || 'daily';
  $('#group-search').value = '';
  $('#group-picked-count').textContent = String(picked.size);
  renderGroupEditorApps();
  $('#group-editor-backdrop').classList.remove('hidden');
  window.setTimeout(() => $('#group-name').focus(), 40);
  if (!state.installedScanned && !state.scanning && state.systemStatus?.winget) scanInstalled().then(renderGroupEditorApps).catch(() => {});
}
function renderGroupEditorApps() {
  if (!state.groupEditor) return;
  const q = $('#group-search').value.trim().toLowerCase();
  const items = groupEditorCandidates().filter((c) => !q || `${c.name} ${c.id}`.toLowerCase().includes(q));
  const host = $('#group-app-list');
  if (!items.length) { host.innerHTML = `<div class="empty-panel">${state.scanning ? 'Scanning this PC for installed apps…' : (q ? 'No installed apps match your search.' : 'No WinGet-managed apps found yet. Scan your installed apps first.')}</div>`; return; }
  host.innerHTML = items.map((c) => { const app = c.catalogId ? appById(c.catalogId) : null; const checked = state.groupEditor.picked.has(c.id.toLowerCase());
    return `<label class="group-app${checked ? ' checked' : ''}"><input type="checkbox" data-group-pkg="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}" data-catalog="${escapeHtml(c.catalogId || '')}" ${checked ? 'checked' : ''}>${app ? appIconMarkup(app, true) : `<span class="app-mark app-mark-compact"><span class="app-mark-fallback">${escapeHtml(c.name.charAt(0).toUpperCase())}</span></span>`}<span><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml(c.id)}</small></span></label>`; }).join('');
  wireAppIcons(host);
}
function closeGroupEditor() { state.groupEditor = null; $('#group-editor-backdrop').classList.add('hidden'); }
async function saveGroupEditor() {
  const ed = state.groupEditor; if (!ed) return;
  const name = $('#group-name').value.trim();
  if (!name) { notify('Please give the group a name.', 'warning'); $('#group-name').focus(); return; }
  if (!ed.picked.size) { notify('Choose at least one app for the group.', 'warning'); return; }
  const existing = state.autoGroups.find((g) => g.id === ed.id);
  const r = await api.saveAutoUpdateGroup({ group: { ...(existing || {}), id: ed.id || undefined, name, frequency: $('#group-frequency').value, enabled: existing ? existing.enabled : true, packages: [...ed.picked.values()] } });
  if (!r?.ok) { notify(r?.message || 'The group could not be saved.', 'error'); return; }
  state.autoGroups = r.groups; state.autoGroupsOpen = true; state.autoGroupsTouched = true; closeGroupEditor(); renderAutoGroups();
  notify(`“${r.group.name}” saved — ${r.group.packages.length} app(s), ${r.group.frequency === 'weekly' ? 'every week' : 'every day'}.`, 'success');
}
// ---- Interface level (1.5.5) ----
function isSimpleMode() { return state.settings?.experienceLevel === 'basic'; }
function applyExperience(level) {
  document.documentElement.dataset.experience = level === 'basic' ? 'basic' : 'advanced';
  if (state.catalog) { renderCategories(); renderApps(); }
  if (state.debloat?.length) renderDebloat();
}
async function saveExperience(level, { quiet = false } = {}) {
  const previous = state.settings.experienceLevel;
  state.settings.experienceLevel = level; applyExperience(level);
  try {
    const r = await api.setDisplay({ experienceLevel: level });
    if (!r?.ok) throw new Error('Could not save the interface mode.');
    $('#experience-select').value = level;
    if (!quiet) notify(level === 'basic' ? 'Simple mode is on.' : 'Advanced mode is on — every detail is shown.', 'success');
  } catch (error) { state.settings.experienceLevel = previous; applyExperience(previous); $('#experience-select').value = previous || 'advanced'; notify(error.message, 'error'); }
}
function chooseExperienceLevel() {
  return new Promise((resolve) => {
    state.experienceResolve = resolve;
    $('#experience-backdrop').classList.remove('hidden');
    window.setTimeout(() => $('#experience-backdrop [data-experience="basic"]')?.focus(), 60);
  });
}
// ---- Download counts (1.5.5) ----
function formatCount(n) {
  try { return new Intl.NumberFormat(state.settings?.appearance?.language || 'en', { notation: 'compact', maximumFractionDigits: 1 }).format(n); } catch { return String(n); }
}
function downloadBadge(item) {
  if (state.settings?.showDownloadCounts === false) return '';
  const entry = state.downloadCounts?.[item.id]; if (!entry || !entry.count) return '';
  const full = Number(entry.count).toLocaleString(state.settings?.appearance?.language || 'en');
  return `<span class="download-count" title="${escapeHtml(`${full} downloads of the “${entry.packageId}” package on the Chocolatey community repository (all versions). Not the app’s total downloads.`)}">⬇ ${escapeHtml(formatCount(entry.count))}</span>`;
}
async function loadDownloadCounts() {
  if (state.settings?.showDownloadCounts === false) return;
  try {
    const cached = await api.getDownloadStats();
    if (cached?.enabled) { state.downloadCounts = cached.counts || {}; renderApps(); }
    if (cached?.stale !== false) {
      const fresh = await api.getDownloadStats({ refresh: true });
      if (fresh?.enabled && fresh.refreshed) { state.downloadCounts = fresh.counts || {}; renderApps(); }
    }
  } catch { /* counts are optional */ }
}
async function leaveSettingsWithoutSaving() {
  const target = state.pendingView;
  state.pendingView = null;
  resetAppearanceDraft();
  $('#settings-unsaved-backdrop').classList.add('hidden');
  if (target) commitView(target);
}
function stayInSettings() {
  state.pendingView = null;
  state.pendingWelcomeGuideStart = false;
  $('#settings-unsaved-backdrop').classList.add('hidden');
}

function filterSettings(value) {
  state.settingsSearch = String(value || '');
  const q = state.settingsSearch.trim().toLowerCase();
  const cards = $$('#view-settings .settings-card');
  let shown = 0;
  cards.forEach((card) => {
    const match = !q || card.textContent.toLowerCase().includes(q);
    card.classList.toggle('search-hidden', !match);
    if (match) shown++;
  });
  $$('#view-settings .settings-section-title').forEach((heading) => {
    let node = heading.nextElementSibling, hasVisible = false;
    while (node && !node.classList.contains('settings-section-title')) {
      if (node.classList.contains('settings-card') && !node.classList.contains('search-hidden')) hasVisible = true;
      node = node.nextElementSibling;
    }
    heading.classList.toggle('search-hidden', !!q && !hasVisible);
  });
  $('#settings-search-empty').classList.toggle('hidden', !q || shown > 0);
}

// Health check results sit below the card in a panel that can be collapsed, so a long list of
// passing checks doesn't push the rest of Settings down. All-pass runs start collapsed; runs
// with problems open with the failing checks listed first.
function setRepairExpanded(expanded) {
  const list = $('#repair-results'); const toggle = $('#repair-toggle'); if (!list || !toggle) return;
  list.classList.toggle('hidden', !expanded);
  toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  const n = Number(toggle.dataset.count || 0);
  toggle.textContent = expanded ? 'Hide details' : (n ? `Show details (${n})` : 'Show details');
}
async function runOpenCrateRepair() {
  const status = $('#repair-status'); const panel = $('#repair-panel'); const list = $('#repair-results');
  status.textContent = 'Checking program files, catalog, runtime and local data…'; status.classList.remove('hidden');
  $('#repair-opencrate').disabled = true;
  try {
    const result = await api.repairOpenCrate();
    const checks = [...(result.checks || [])].sort((a, b) => Number(Boolean(a.ok)) - Number(Boolean(b.ok)));
    status.classList.add('hidden');
    const summary = $('#repair-summary'); summary.textContent = result.summary || 'Health check finished.'; summary.className = `repair-summary ${result.ok ? 'good' : 'warn'}`;
    list.innerHTML = checks.map((c) => `<div class="repair-check"><b class="${c.ok ? 'check-good' : 'check-bad'}">${c.ok ? '✓' : '!'}</b><span><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml(c.detail || '')}</small></span></div>`).join('');
    $('#repair-toggle').dataset.count = String(checks.length);
    panel.classList.remove('hidden');
    setRepairExpanded(!result.ok);
    notify(result.summary || 'Health check finished.', result.ok ? 'success' : 'warning');
  } catch (error) { status.textContent = `Health check failed: ${error.message}`; status.classList.remove('hidden'); notify(error.message, 'error'); }
  finally { $('#repair-opencrate').disabled = false; }
}
async function launchDependencyRepair() {
  const accepted = await askModal({ title: 'Repair OpenCrate dependencies?', body: 'This opens the bundled repair script. It runs npm install and reinstalls the official Electron runtime. It does not alter your personal settings or remove your data. A working internet connection is required.', confirmText: 'Run repair script', icon: '⚙' });
  if (!accepted) return;
  const result = await api.repairDependencies();
  notify(result.message || (result.ok ? 'Repair script opened.' : 'Could not open the repair script.'), result.ok ? 'success' : 'error');
}
async function uninstallOpenCrate() {
  $('#uninstall-backdrop').classList.remove('hidden');
}
async function confirmUninstallOpenCrate() {
  const keepSettings = $('#uninstall-keep-settings').checked;
  const removeProgramFiles = $('#uninstall-remove-program').checked;
  const accepted = await askModal({ title: 'Final confirmation', body: `OpenCrate will ${keepSettings ? 'preserve only your user preferences' : 'remove all local settings and history'}${removeProgramFiles ? ' and delete its program folder' : ' while leaving the program folder in place'}. Third-party applications installed through OpenCrate will remain installed. This action cannot be undone.`, confirmText: 'Proceed with uninstall', icon: '!' });
  if (!accepted) return;
  $('#uninstall-backdrop').classList.add('hidden');
  const confirmButton = $('#uninstall-confirm'); confirmButton.disabled = true;
  notify('Starting the OpenCrate uninstaller…', 'info');
  let result;
  try { result = await api.uninstallOpenCrate({ keepSettings, removeProgramFiles }); }
  catch (error) { result = { ok: false, message: error.message || 'Uninstall could not be started.' }; }
  finally { confirmButton.disabled = false; }
  if (result.ok) { notify(result.message || 'OpenCrate is closing and removing its selected files…', 'success'); return; }
  if (result.offerWindowsSettings) {
    const open = await askModal({ title: 'OpenCrate could not start its uninstaller', body: `${result.message || 'The uninstaller could not be started.'}\n\nOpen Windows Settings > Apps to uninstall OpenCrate there?`, confirmText: 'Open Windows Settings', icon: '!' });
    if (open) { try { await api.openAppsSettings(); } catch { /* Settings may be unavailable */ } }
  } else notify(result.message || 'Uninstall could not be started.', 'error');
}
async function openCommunityInvite() {
  const result = await api.openCommunityInvite();
  if (!result.ok) notify(result.message || 'Could not open the community invite.', result.copied ? 'warning' : 'error');
  else notify(result.message || 'Opening community invite.', 'success');
}
async function copyCommunityInvite() {
  const result = await api.copyCommunityInvite();
  notify(result.message || 'Discord invite copied.', result.ok ? 'success' : 'error');
}

async function startupCheckIfNeeded() {
  const settings = await api.getSettings();
  const startupLaunch = await api.isStartupLaunch();
  if (!startupLaunch || !settings.startupUpdateCheckEnabled) return;
  setView('installed');
  await scanInstalled();
  const r = await api.scanUpdates();
  state.updates = r.ok ? r.items || [] : [];
  if (!r.ok) { notify(`Startup update check failed: ${r.message}`, 'error'); return; }
  renderInstalled();
  if (!state.updates.length) { notify('Startup check complete: no WinGet updates found.'); return; }
  const targets = [...state.updates];
  const consented = Boolean(settings.acceptUpdateRestartRisk);
  const accepted = await askModal({
    title: `${targets.length} update(s) available`,
    body: consented
      ? `OpenCrate checked WinGet at Windows sign-in. Your saved restart-risk consent is enabled, so after this approval it will update the selected apps without per-app prompts.\n\n${RESTART_NOTICE}`
      : `OpenCrate checked WinGet at Windows sign-in. It will ask separately before each app update. Enable saved restart-risk consent in Settings to skip those prompts.\n\n${RESTART_NOTICE}`,
    confirmText: consented ? 'Start updates' : 'Review updates', icon: '↻'
  });
  if (accepted) await runUpdateQueue(targets);
}

const ALL_WELCOME_TOUR_STEPS = [
  { view: 'apps', category: 'all', selector: '#category-filters .filter-chip:not(.chip-installed)', icon: '▦', kicker: 'EXPLORE TOOLS', title: 'Find tools by category', body: 'Browse software by what you want to do. One search box under the categories searches everything shown here.' },
  { view: 'apps', category: 'all', selector: '.explore-search', icon: '⌕', kicker: 'SEARCH', title: 'Search everything', body: () => `Search apps, publishers, tags, companion picks and your history. Press ${comboLabel(shortcutFor('search'))} from anywhere to jump straight here.` },
  { advanced: true, view: 'apps', category: 'all', selector: '#apps-grid .companion-panel', icon: '✦', kicker: 'PERSONALIZE YOUR SETUP', title: 'Explore companion picks', body: 'Open this highlighted section on an app card to discover related tools, add-ons, browser extensions and integrations. Tick only the options you want.' },
  { view: 'apps', category: 'all', openPlan: true, selector: '#plan-panel', icon: '＋', kicker: 'YOUR SETUP', title: 'Your installation plan', body: 'Apps you add are collected here. Remove one with its ×, clear the whole list with Remove all, then choose install options when you are ready.' },
  { view: 'apps', category: 'installed', selector: '#category-filters .chip-installed', icon: '▣', kicker: 'YOUR SOFTWARE', title: 'Installed apps', body: 'The highlighted Installed category shows the software detected on this PC. Its tabs show your apps, available updates (pick which ones to install), companion picks for your apps and your installation history.' },
  { view: 'debloat', tuneupTab: 'tweaks', selector: '#tuneup-tabs', icon: '🛠', kicker: 'WINDOWS TUNE-UP', title: 'Three tune-up sections', body: 'Clean up & free space, Optional settings & apps, and Customize preferences each have their own tab. Changes that need admin rights ask Windows for approval once per batch, and reversible tweaks can be undone.' },
  { view: 'settings', selector: '#view-settings .appearance-settings', icon: '⚙', kicker: 'MAKE IT YOURS', title: 'Appearance', body: 'Set your theme, layout, scale, text size, spacing and language. Appearance changes stay pending until you save them.' },
  { view: 'settings', selector: '#experience-card', simple: true, icon: '☺', kicker: 'INTERFACE', title: 'Simple or Advanced', body: 'OpenCrate is in Simple mode. Switch to Advanced here whenever you want every detail, tweak and setting.' },
  { advanced: true, view: 'settings', selector: '#shortcuts-card', icon: '⌨', kicker: 'INTERFACE', title: 'Shortcuts and pop-ups', body: 'Change any keyboard shortcut here, and turn the small pop-up messages in the corner on or off.' },
  { view: 'about', selector: '#about-guide', icon: '◉', kicker: 'HELP & COMMUNITY', title: 'Come back any time', body: 'Replay this guide from About OpenCrate. You will also find the GitHub repository and the Discord community there for questions and tool suggestions.' },
];
function welcomeTourZoom() {
  // Chromium may expose CSS zoom as either "1.1" or "110%" depending on
  // version. Normalize both forms to a multiplier before converting screen
  // coordinates back to the document's zoomed CSS coordinate space.
  const computed = String(getComputedStyle(document.body).zoom || '').trim();
  const inline = String(document.body.style.zoom || '').trim();
  const raw = computed && computed !== 'normal' ? computed : (inline || '1');
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  if (raw.endsWith('%') || parsed > 4) return parsed / 100;
  return parsed;
}
function placeWelcomeTour() {
  if (!state.welcomeGuideActive) return;
  const step = WELCOME_TOUR_STEPS[state.welcomeGuideIndex];
  const target = step ? document.querySelector(step.selector) : null;
  const spotlight = $('#welcome-tour-spotlight');
  const dialog = $('#welcome-tour-dialog');
  if (!spotlight || !dialog) return;

  const zoom = welcomeTourZoom();
  const viewportWidth = Math.max(240, document.documentElement.clientWidth || window.innerWidth);
  const viewportHeight = Math.max(220, document.documentElement.clientHeight || window.innerHeight);
  const margin = Math.min(22, Math.max(10, viewportWidth * 0.025));
  const gap = 18;
  const popupVisualWidth = Math.max(200, Math.min(370, viewportWidth - margin * 2));

  dialog.style.position = 'fixed';
  dialog.style.width = `${popupVisualWidth / zoom}px`;
  dialog.style.maxWidth = `${popupVisualWidth / zoom}px`;
  dialog.style.maxHeight = `${Math.max(160, viewportHeight - margin * 2) / zoom}px`;
  dialog.style.boxSizing = 'border-box';
  dialog.style.transform = 'none';
  dialog.style.right = 'auto';
  dialog.style.bottom = 'auto';

  const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));
  const setDialogPosition = (left, top) => {
    const popupHeight = dialog.getBoundingClientRect().height;
    const maxLeft = viewportWidth - popupVisualWidth - margin;
    const maxTop = viewportHeight - popupHeight - margin;
    dialog.style.left = `${clamp(left, margin, maxLeft) / zoom}px`;
    dialog.style.top = `${clamp(top, margin, maxTop) / zoom}px`;
  };

  if (!target || !target.getClientRects().length) {
    spotlight.classList.add('hidden');
    const popupHeight = dialog.getBoundingClientRect().height;
    setDialogPosition((viewportWidth - popupVisualWidth) / 2, (viewportHeight - popupHeight) / 2);
    return;
  }

  const rect = target.getBoundingClientRect();
  const pad = 7;
  const spotLeft = clamp(rect.left - pad, 6, viewportWidth - 6);
  const spotTop = clamp(rect.top - pad, 6, viewportHeight - 6);
  const spotRight = clamp(rect.right + pad, 6, viewportWidth - 6);
  const spotBottom = clamp(rect.bottom + pad, 6, viewportHeight - 6);
  spotlight.classList.remove('hidden');
  spotlight.style.left = `${spotLeft / zoom}px`;
  spotlight.style.top = `${spotTop / zoom}px`;
  spotlight.style.width = `${Math.max(0, spotRight - spotLeft) / zoom}px`;
  spotlight.style.height = `${Math.max(0, spotBottom - spotTop) / zoom}px`;

  // After sizing, getBoundingClientRect reports the popup's actual on-screen
  // height, so the remaining calculations are all in viewport pixels.
  const popupHeight = dialog.getBoundingClientRect().height;
  const rightSpace = viewportWidth - rect.right - margin;
  const leftSpace = rect.left - margin;
  let left;
  let top;

  if (rect.width >= popupVisualWidth * 1.25) {
    // Broad rows should not push the guide beyond the right edge. Anchor the
    // dialog centrally and place it in whichever vertical gap fits best.
    left = (viewportWidth - popupVisualWidth) / 2;
    const below = viewportHeight - rect.bottom - margin;
    const above = rect.top - margin;
    if (below >= popupHeight + gap) top = rect.bottom + gap;
    else if (above >= popupHeight + gap) top = rect.top - popupHeight - gap;
    // Neither gap fits: use the roomier side so the dialog covers as little of the target as possible.
    else top = below >= above ? viewportHeight - popupHeight - margin : margin;
  } else if (rightSpace >= popupVisualWidth + gap) {
    left = rect.right + gap;
    top = rect.top;
  } else if (leftSpace >= popupVisualWidth + gap) {
    left = rect.left - popupVisualWidth - gap;
    top = rect.top;
  } else {
    left = (viewportWidth - popupVisualWidth) / 2;
    const below = viewportHeight - rect.bottom - margin;
    const above = rect.top - margin;
    if (below >= popupHeight + gap) top = rect.bottom + gap;
    else if (above >= popupHeight + gap) top = rect.top - popupHeight - gap;
    // Neither gap fits: use the roomier side so the dialog covers as little of the target as possible.
    else top = below >= above ? viewportHeight - popupHeight - margin : margin;
  }
  setDialogPosition(left, top);
}
function scrollTourTargetIntoView(target) {
  const view = target.closest('.view.active');
  if (!view) { target.scrollIntoView({ block: 'center', inline: 'nearest' }); return; }
  const zoom = welcomeTourZoom();
  const targetRect = target.getBoundingClientRect();
  const viewRect = view.getBoundingClientRect();
  const targetTopInView = (targetRect.top - viewRect.top) / zoom;
  const targetHeight = targetRect.height / zoom;
  const visibleHeight = view.clientHeight;
  // Tall targets go near the top so the tour dialog still fits beneath them; small ones are centred.
  const nextTop = view.scrollTop + targetTopInView - (targetHeight > visibleHeight * 0.3 ? 24 : (visibleHeight - targetHeight) / 2);
  view.scrollTop = Math.max(0, Math.min(nextTop, view.scrollHeight - visibleHeight));
}
function showWelcomeTourStep() {
  const step = WELCOME_TOUR_STEPS[state.welcomeGuideIndex];
  if (!step) return finishWelcomeTour();
  commitView(step.view);
  if (step.category && state.category !== step.category) selectCategory(step.category);
  if (step.tuneupTab) setTuneupTab(step.tuneupTab);
  if (step.openPlan && state.planClosed) setPlanClosed(false);
  $('#welcome-tour-count').textContent = `QUICK TOUR · ${state.welcomeGuideIndex + 1} OF ${WELCOME_TOUR_STEPS.length}`;
  $('#welcome-tour-progress-fill').style.width = `${((state.welcomeGuideIndex + 1) / WELCOME_TOUR_STEPS.length) * 100}%`;
  $('#welcome-tour-icon').textContent = step.icon;
  $('#welcome-tour-kicker').textContent = step.kicker;
  $('#welcome-tour-title').textContent = step.title;
  $('#welcome-tour-body').textContent = typeof step.body === 'function' ? step.body() : step.body;
  $('#welcome-tour-next').textContent = state.welcomeGuideIndex === WELCOME_TOUR_STEPS.length - 1 ? 'Finish ✓' : 'Next →';
  $('#welcome-tour-back').classList.toggle('hidden', state.welcomeGuideIndex === 0);
  $('#welcome-tour-back').disabled = state.welcomeGuideIndex === 0;
  const target = document.querySelector(step.selector);
  if (target) scrollTourTargetIntoView(target);
  window.requestAnimationFrame(() => { placeWelcomeTour(); $('#welcome-tour-next').focus(); });
}
let WELCOME_TOUR_STEPS = ALL_WELCOME_TOUR_STEPS;
function startWelcomeTour() {
  const simple = isSimpleMode();
  WELCOME_TOUR_STEPS = ALL_WELCOME_TOUR_STEPS.filter((step) => (simple ? !step.advanced : !step.simple));
  if (state.view === 'settings' && appearanceIsDirty()) {
    state.pendingWelcomeGuideStart = true;
    setView('apps');
    return;
  }
  state.welcomeGuideIndex = 0;
  state.welcomeGuideActive = true;
  $('#welcome-tour-backdrop').classList.remove('hidden');
  showWelcomeTourStep();
}
async function finishWelcomeTour() {
  state.welcomeGuideActive = false;
  $('#welcome-tour-backdrop').classList.add('hidden');
  $('#welcome-tour-spotlight').classList.add('hidden');
  commitView('apps');
  $('#view-apps').scrollTop = 0;
  try {
    const result = await api.completeWelcomeGuide();
    if (result?.ok) state.settings.welcomeGuideCompleted = true;
    else notify(result?.message || 'Could not save the guide completion status.', 'warning');
  } catch (error) { notify(`Could not save guide completion: ${error.message}`, 'warning'); }
}
function skipWelcomeTour() { finishWelcomeTour(); }
function advanceWelcomeTour(direction) {
  if (!state.welcomeGuideActive) return;
  const next = state.welcomeGuideIndex + direction;
  if (next < 0) return;
  if (next >= WELCOME_TOUR_STEPS.length) { finishWelcomeTour(); return; }
  state.welcomeGuideIndex = next;
  showWelcomeTourStep();
}

function attachEvents() {
  $$('.nav-item,[data-view]').forEach((button) => button.addEventListener('click', () => { if (!button.dataset.view) return; if (button.dataset.view === 'apps' && state.view === 'apps' && state.category === 'installed') { selectCategory('all'); return; } setView(button.dataset.view); }));
  $('#category-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-category]'); if (!b) return;
    toggleCategory(b.dataset.category);
  });
  let searchRenderTimer = 0;
  $('#search-input').addEventListener('input', (e) => { state.search = e.target.value; window.clearTimeout(searchRenderTimer); searchRenderTimer = window.setTimeout(renderApps, 120); });
  $('#resource-search').addEventListener('input', (e) => { state.resourceSearch = e.target.value; renderResources(); });
  $('#debloat-search').addEventListener('input', (e) => { state.debloatSearch = e.target.value; renderDebloat(); });
  $('#guide-search').addEventListener('input', (e) => { state.guideSearch = e.target.value; renderGuides(); });
  $('#settings-search').addEventListener('input', (e) => filterSettings(e.target.value));
  $('#apps-grid').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-companion-check]'); if (!cb) return;
    const picks = getCompanionSelection(cb.dataset.companionCheck);
    if (cb.checked && !picks.includes(cb.value)) picks.push(cb.value);
    if (!cb.checked) state.companionSelections[cb.dataset.companionCheck] = picks.filter((id) => id !== cb.value);
    updateCompanionActions(cb.dataset.companionCheck, e.currentTarget);
  });
  const hasSelectedText = () => Boolean(window.getSelection && window.getSelection().toString().trim());
  const clickIsControl = (target) => Boolean(target.closest('button, a, input, select, textarea, label, summary, details, [contenteditable="true"]'));
  $('#apps-grid').addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]'); const site = e.target.closest('[data-open-site]'); const extension = e.target.closest('[data-open-extension]');
    const addPicks = e.target.closest('[data-add-companions]'); const openPicks = e.target.closest('[data-open-companions]');
    if (handleInventoryButton(e)) return;
    const cardAction = e.target.closest('[data-card-action]');
    if (cardAction) { runInstalledCardAction(cardAction.closest('[data-card-app]')?.dataset.cardApp, cardAction.dataset.cardAction); return; }
    if (addPicks) { addSelectedCompanionApps(addPicks.dataset.addCompanions); return; }
    if (openPicks) { openSelectedCompanionLinks(openPicks.dataset.openCompanions); return; }
    if (extension) { const item = (state.catalog.browserExtensions || []).find((entry) => entry.id === extension.dataset.openExtension); if (item?.website) openLink(item.website); return; }
    if (add) { state.plan.includes(add.dataset.add) ? removeFromPlan(add.dataset.add) : addToPlan(add.dataset.add); return; }
    if (site) { openCatalogSite(site.dataset.openSite); return; }
    if (hasSelectedText() || clickIsControl(e.target) || e.target.closest('.companion-panel')) return;
    const card = e.target.closest('[data-card-app], [data-card-kind="browser-plugin"]');
    if (!card) return;
    if (card.dataset.cardKind === 'browser-plugin') {
      const item = (state.catalog.browserExtensions || []).find((entry) => entry.id === card.querySelector('[data-open-extension]')?.dataset.openExtension);
      if (item?.website) openLink(item.website);
      return;
    }
    const appId = card.dataset.cardApp;
    if (card.dataset.cardInstalled) return; // installed apps use their Repair / Update / Remove buttons
    if (appId) state.plan.includes(appId) ? removeFromPlan(appId) : addToPlan(appId);
  });
  $('#apps-grid').addEventListener('keydown', (e) => {
    if (!['Enter',' '].includes(e.key) || e.target !== e.target.closest('[data-card-app], [data-card-kind="browser-plugin"]')) return;
    if (clickIsControl(e.target) || hasSelectedText()) return;
    e.preventDefault(); e.target.click();
  });
  $('#plan-items').addEventListener('click', (e) => { const r = e.target.closest('[data-remove]'); const o = e.target.closest('[data-plan-open]'); if (r) removeFromPlan(r.dataset.remove); if (o) openCatalogSite(o.dataset.planOpen); });
  $('#profile-list').addEventListener('click', (e) => { const b = e.target.closest('[data-profile]'); if (!b) return; const p = state.catalog.profiles.find((x) => x.id === b.dataset.profile); if (!p) return; showModal({ title: `Add ${p.name}?`, body: `${p.description} This adds ${p.apps.length} suggested apps; remove any you don't need before installation.`, confirmText: 'Add profile', icon: '✳' }, () => applyProfile(p.id)); });
  $('#resource-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-resource-open]');
    if (b) { const item = state.catalog.resources.find((x) => x.id === b.dataset.resourceOpen); if (item?.url) openLink(item.url); return; }
    if (hasSelectedText() || clickIsControl(e.target)) return;
    const card = e.target.closest('[data-resource-card]');
    if (card) { const item = state.catalog.resources.find((x) => x.id === card.dataset.resourceCard); if (item?.url) openLink(item.url); }
  });
  $('#resource-grid').addEventListener('keydown', (e) => {
    if (!['Enter',' '].includes(e.key) || e.target !== e.target.closest('[data-resource-card]')) return;
    if (clickIsControl(e.target) || hasSelectedText()) return;
    e.preventDefault(); e.target.click();
  });
  $('#guide-list').addEventListener('click', (e) => { const b = e.target.closest('[data-guide]'); if (b) showGuide(b.dataset.guide); });
  $('#guide-detail').addEventListener('click', async (e) => { const b = e.target.closest('[data-copy-guide]'); if (!b) return; const g = state.catalog.guides.find((x) => x.id === b.dataset.copyGuide); try { await navigator.clipboard.writeText(`${g.title}\n\n${g.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}`); notify('Guide copied.', 'success'); } catch { notify('Clipboard unavailable.', 'error'); } });
  $('#install-selected').addEventListener('click', openInstallConfig);
  $('#install-config-close').addEventListener('click', () => $('#install-config-backdrop').classList.add('hidden'));
  $('#install-config-cancel').addEventListener('click', () => $('#install-config-backdrop').classList.add('hidden'));
  $('#install-config-start').addEventListener('click', startInstallQueue);
  $$('input[name="path-mode"]').forEach((r) => r.addEventListener('change', () => { $('#grouped-assignments').classList.toggle('hidden', r.value !== 'grouped' || !r.checked); $('#individual-path-list').classList.toggle('hidden', r.value !== 'individual' || !r.checked); if (r.checked && r.value === 'grouped') renderInstallFolderGroups(); else $('#config-app-count').textContent = `${state.plan.length} selected app(s)`; }));
  $('#add-install-folder').addEventListener('click', addInstallFolderGroup);
  $('#install-folder-groups').addEventListener('input', (e) => { const field = e.target.closest('[data-folder-name]'); if (!field) return; const group = state.installFolderGroups.find((entry) => entry.id === field.dataset.folderName); if (group) { group.name = field.value; group.autoName = false; group.error = ''; } });
  $('#install-folder-groups').addEventListener('change', (e) => {
    const checkbox = e.target.closest('[data-group-app]'); if (!checkbox) return;
    const group = state.installFolderGroups.find((entry) => entry.id === checkbox.dataset.groupApp); if (!group) return;
    const appId = checkbox.value;
    for (const entry of state.installFolderGroups) entry.appIds = (entry.appIds || []).filter((id) => id !== appId);
    if (checkbox.checked) group.appIds.push(appId);
    renderInstallFolderGroups();
  });
  $('#install-folder-groups').addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick-folder-parent]');
    const create = e.target.closest('[data-create-folder]');
    const rename = e.target.closest('[data-rename-folder]');
    const remove = e.target.closest('[data-remove-folder-group]');
    if (pick) {
      const group = state.installFolderGroups.find((entry) => entry.id === pick.dataset.pickFolderParent); if (!group) return;
      const selected = await browseDirectory(`Choose parent location for ${group.name || 'this folder'}`, group.parentPath || undefined);
      if (selected) { group.parentPath = selected; group.error = ''; renderInstallFolderGroups(); }
      return;
    }
    if (create) {
      const group = state.installFolderGroups.find((entry) => entry.id === create.dataset.createFolder); if (!group) return;
      if (!group.parentPath) {
        const selected = await browseDirectory(`Choose parent location for ${group.name || 'this folder'}`);
        if (!selected) return;
        group.parentPath = selected;
      }
      create.disabled = true;
      const requestedAutoName = group.autoName;
      let result;
      try { result = await api.createInstallFolder({ parentPath: group.parentPath, folderName: group.name, autoIndex: requestedAutoName ? group.index : undefined }); }
      catch (error) { group.error = `The folder could not be created: ${error.message || 'Unknown error.'}`; renderInstallFolderGroups(); return; }
      if (!result?.ok) { group.error = result?.message || 'The folder could not be created.'; renderInstallFolderGroups(); return; }
      group.name = result.name; group.folderPath = result.path; group.parentPath = result.parentPath; group.autoName = false; group.error = '';
      if (requestedAutoName) state.installFolderNextIndex = Math.max(state.installFolderNextIndex, groupFolderNameIndex(result.name) + 1);
      renderInstallFolderGroups(); notify(`${result.name} created. Select the apps to place in it.`, 'success');
      return;
    }
    if (rename) {
      const group = state.installFolderGroups.find((entry) => entry.id === rename.dataset.renameFolder); if (!group?.folderPath) return;
      const field = $('#install-folder-groups').querySelector(`[data-folder-name="${CSS.escape(group.id)}"]`);
      let result;
      try { result = await api.renameInstallFolder({ folderPath: group.folderPath, folderName: field?.value || group.name }); }
      catch (error) { group.error = `The folder could not be renamed: ${error.message || 'Unknown error.'}`; renderInstallFolderGroups(); notify(group.error, 'error'); return; }
      if (!result?.ok) { group.error = result?.message || 'The folder could not be renamed.'; renderInstallFolderGroups(); notify(group.error, 'error'); return; }
      group.name = result.name; group.folderPath = result.path; group.parentPath = result.parentPath; group.error = '';
      const renamedDefaultIndex = groupFolderNameIndex(result.name);
      if (renamedDefaultIndex >= 0) state.installFolderNextIndex = Math.max(state.installFolderNextIndex, renamedDefaultIndex + 1);
      renderInstallFolderGroups(); notify(`Folder renamed to ${result.name}.`, 'success');
      return;
    }
    if (remove) {
      const group = state.installFolderGroups.find((entry) => entry.id === remove.dataset.removeFolderGroup); if (!group) return;
      state.installFolderGroups = state.installFolderGroups.filter((entry) => entry.id !== group.id);
      if (group.folderPath) notify(`Folder ${group.name} was left on disk; its app assignments were released.`, 'info');
      renderInstallFolderGroups();
    }
  });
  $('#individual-path-list').addEventListener('click', async (e) => { const b = e.target.closest('[data-pick-app]'); if (!b) return; const item = appById(b.dataset.pickApp); const p = await browseDirectory(`Choose destination for ${item.name}`); if (p) { state.individualPaths[item.id] = p; renderIndividualPaths(); } });
  $('#drawer-close').addEventListener('click', () => $('#install-drawer').classList.remove('drawer-visible'));
  $('#drawer-minimize').addEventListener('click', toggleConsoleMinimized);
  setupConsoleDragging();
  $('#console-enabled-toggle').addEventListener('change', async (e) => {
    const requested = e.target.checked; e.target.disabled = true;
    state.settings.consoleEnabled = requested; applyConsoleMode();
    try {
      const r = await api.setConsolePreferences({ enabled: requested });
      if (!r?.ok) throw new Error(r?.message || 'Could not save the console setting.');
      notify(requested ? 'The activity console will show live output.' : 'A compact progress bar will be shown instead of the console.', 'success');
    } catch (error) {
      state.settings.consoleEnabled = !requested; e.target.checked = !requested; applyConsoleMode();
      notify(error.message || 'Could not save the console setting.', 'error');
    } finally { e.target.disabled = false; }
  });
  $('#notify-complete-toggle').addEventListener('change', (e) => saveCompletionAlert('notify', e.target));
  $('#chime-complete-toggle').addEventListener('change', (e) => saveCompletionAlert('chime', e.target));
  $('#toasts-toggle').addEventListener('change', async (e) => {
    const box = e.target; const requested = box.checked; box.disabled = true; state.settings.toastsEnabled = requested;
    try { const r = await api.setCompletionAlerts({ toasts: requested }); if (!r?.ok) throw new Error(r?.message || 'Could not save this setting.'); if (requested) notify('Pop-up messages are on.', 'success'); }
    catch (error) { state.settings.toastsEnabled = !requested; box.checked = !requested; notify(error.message, 'error'); }
    finally { box.disabled = false; }
  });
  $('#shortcuts-reset').addEventListener('click', () => saveShortcuts({}));
  $('#experience-select').addEventListener('change', (e) => saveExperience(e.target.value));
  $('#download-counts-toggle').addEventListener('change', async (e) => {
    const box = e.target; const requested = box.checked; box.disabled = true;
    try { const r = await api.setDisplay({ showDownloadCounts: requested }); if (!r?.ok) throw new Error('Could not save this setting.'); state.settings.showDownloadCounts = requested; if (requested) loadDownloadCounts(); else { state.downloadCounts = {}; renderApps(); } }
    catch (error) { box.checked = !requested; notify(error.message, 'error'); }
    finally { box.disabled = false; }
  });
  $('#category-filters').addEventListener('click', (e) => { if (e.target.closest('#more-categories')) { e.stopPropagation(); state.showAllCategories = !state.showAllCategories; renderCategories(); } }, true);
  $('#app-update-install').addEventListener('click', downloadAndInstallUpdate);
  $('#update-dialog-go').addEventListener('click', () => { runUpdateDialog().catch((error) => setUpdateDialog({ error: true, status: error.message, close: 'Close', page: true })); });
  $('#update-dialog-close').addEventListener('click', closeUpdateDialog);
  $('#update-dialog-page').addEventListener('click', () => { if (state.appUpdate?.releaseUrl) openLink(state.appUpdate.releaseUrl); else openLink('https://github.com/Vasilakious/OpenCrate/releases'); });
  $('#app-update-notes').addEventListener('click', () => { if (state.appUpdate?.releaseUrl) openLink(state.appUpdate.releaseUrl); });
  $('#app-update-pill').addEventListener('click', () => { if (state.appUpdateState?.ready || (state.appUpdate?.updateAvailable && state.appUpdate?.canSelfUpdate)) downloadAndInstallUpdate(); else { setView('settings'); window.setTimeout(() => $('#app-update-card')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120); } });
  $('#app-update-mode').addEventListener('change', async (e) => { const r = await api.setAppUpdates({ mode: e.target.value }); if (r?.ok) { state.settings.appUpdates = r.mode; notify(r.mode === 'auto' ? 'OpenCrate will download and install its updates automatically.' : r.mode === 'notify' ? 'OpenCrate will tell you when an update is ready to install.' : 'OpenCrate only checks for updates when you ask.', 'success'); } });
  $('#app-update-beta').addEventListener('change', async (e) => { const r = await api.setAppUpdates({ includeBeta: e.target.checked }); if (r?.ok) state.settings.includeBetaUpdates = r.includeBeta; });
  $$('#experience-backdrop [data-experience]').forEach((b) => b.addEventListener('click', () => { const resolve = state.experienceResolve; state.experienceResolve = null; saveExperience(b.dataset.experience, { quiet: true }).finally(() => { $('#experience-backdrop').classList.add('hidden'); resolve?.(); }); }));
  api.onAppUpdateState?.((value) => renderAppUpdateState(value));
  $('#close-action-select').addEventListener('change', async (e) => {
    const value = e.target.value; const r = await api.setWindowBehavior({ closeAction: value });
    if (!r?.ok) { e.target.value = state.settings.closeAction || 'quit'; return; }
    state.settings.closeAction = r.closeAction;
    notify(r.closeAction === 'tray' ? 'Closing OpenCrate now keeps it running in the hidden icons area.' : 'Closing OpenCrate now quits it completely.', 'success');
    renderAutoGroups();
  });
  $('#start-hidden-toggle').addEventListener('change', async (e) => { const r = await api.setWindowBehavior({ startHiddenInTray: e.target.checked }); if (r?.ok) state.settings.startHiddenInTray = r.startHiddenInTray; });
  $('#auto-groups-toggle').addEventListener('click', () => { state.autoGroupsOpen = !state.autoGroupsOpen; state.autoGroupsTouched = true; renderAutoGroups(); });
  $('#auto-group-new').addEventListener('click', () => openGroupEditor(null));
  $('#auto-groups-list').addEventListener('click', onAutoGroupAction);
  $('#auto-groups-list').addEventListener('change', onAutoGroupAction);
  $('#group-editor-close').addEventListener('click', closeGroupEditor);
  $('#group-editor-cancel').addEventListener('click', closeGroupEditor);
  $('#group-editor-save').addEventListener('click', saveGroupEditor);
  $('#group-search').addEventListener('input', renderGroupEditorApps);
  $('#group-app-list').addEventListener('change', (e) => { const box = e.target.closest('[data-group-pkg]'); if (!box || !state.groupEditor) return; const id = box.dataset.groupPkg; if (box.checked) state.groupEditor.picked.set(id.toLowerCase(), { id, name: box.dataset.name, catalogId: box.dataset.catalog || null }); else state.groupEditor.picked.delete(id.toLowerCase()); $('#group-picked-count').textContent = String(state.groupEditor.picked.size); });
  api.onAutoUpdateStatus?.((value) => {
    const wasRunning = state.autoGroupsRunning;
    state.autoGroups = value?.groups || state.autoGroups; state.autoGroupsRunning = Boolean(value?.running);
    state.autoGroupsCurrent = value?.current || null;
    renderAutoGroups();
    if (wasRunning && !state.autoGroupsRunning) { loadHistory().catch(() => {}); if (state.updatesChecked) scanUpdates({ quiet: true }).catch(() => {}); }
  });
  loadAutoGroups();
  $('#shortcut-list').addEventListener('click', (e) => { const b = e.target.closest('[data-shortcut-action]'); if (b) beginShortcutCapture(b.dataset.shortcutAction); });
  $('#auto-cleanup-select').addEventListener('change', async (e) => {
    const value = e.target.value;
    try { const r = await api.setAutoCleanup({ value }); state.settings.autoCleanup = r.autoCleanup || value; notify(value === 'off' ? 'Automatic cleanup turned off.' : `Automatic cleanup set to ${value}.`, 'success'); }
    catch (error) { notify(`Could not save this setting: ${error.message}`, 'error'); e.target.value = state.settings.autoCleanup || 'off'; }
  });
  $('#profiles-toggle').addEventListener('click', (e) => { e.stopPropagation(); setProfilesOpen(!$('.sidebar').classList.contains('profiles-open')); });
  $('#profile-list').addEventListener('click', () => { if (document.documentElement.dataset.layout !== 'classic') setProfilesOpen(false); });
  $('#plan-basket-toggle').addEventListener('click', () => setBasketOpen(!$('.app-shell').classList.contains('basket-open')));
  document.addEventListener('click', (e) => {
    if ($('.sidebar').classList.contains('profiles-open') && !e.target.closest('#profile-list, #profiles-toggle')) setProfilesOpen(false);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setProfilesOpen(false); setBasketOpen(false); if (state.groupEditor) closeGroupEditor(); } });
  let fitTimer = 0; window.addEventListener('resize', () => { window.clearTimeout(fitTimer); fitTimer = window.setTimeout(fitDockNav, 120); });
  $$('input[name="layout-choice"]').forEach((input) => input.addEventListener('change', updateAppearanceSaveState));
  $('#cancel-operation').addEventListener('click', cancelCurrentOperation);
  $('#pause-operation').addEventListener('click', () => { if (!state.installing) return; setPaused(!state.paused); });
  $('#help-button').addEventListener('click', () => { if (setView('guides')) showGuide('first-install'); });
  $('#watch-welcome-guide').addEventListener('click', () => startWelcomeTour());
  $('#welcome-tour-next').addEventListener('click', () => advanceWelcomeTour(1));
  $('#welcome-tour-back').addEventListener('click', () => advanceWelcomeTour(-1));
  $('#welcome-tour-skip').addEventListener('click', skipWelcomeTour);
  $('#welcome-tour-close').addEventListener('click', skipWelcomeTour);
  window.addEventListener('resize', () => { if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour()); });
window.addEventListener('orientationchange', () => { if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour()); });
  window.visualViewport?.addEventListener('resize', () => { if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour()); });
  window.visualViewport?.addEventListener('scroll', () => { if (state.welcomeGuideActive) placeWelcomeTour(); });
  window.addEventListener('scroll', () => { if (state.welcomeGuideActive) placeWelcomeTour(); }, true);
  $('#plan-close').addEventListener('click', () => setPlanClosed(true));
  $('#plan-reopen').addEventListener('click', () => setPlanClosed(false));
  $('#clear-search').addEventListener('click', () => { state.search = ''; $('#search-input').value = ''; if (state.category === 'installed') renderApps(); else selectCategory('all'); });
  $('#modal-backdrop').addEventListener('click', (e) => { if (e.target.id === 'modal-backdrop') { if (state.modalCancelHandler) state.modalCancelHandler(); else $('#modal-backdrop').classList.add('hidden'); } });
  $('#install-config-backdrop').addEventListener('click', (e) => { if (e.target.id === 'install-config-backdrop') $('#install-config-backdrop').classList.add('hidden'); });
  $$('[data-open-guide]').forEach((b) => b.addEventListener('click', () => { if (setView('guides')) showGuide(b.dataset.openGuide); }));
  $('#scan-installed').addEventListener('click', scanInstalled); $('#scan-updates').addEventListener('click', scanUpdates); $('#update-all').addEventListener('click', () => setInstalledTab('updates'));
  $$('#installed-subtabs .installed-subtab').forEach((button) => button.addEventListener('click', () => setInstalledTab(button.dataset.installedTab)));
  $$('#tuneup-tabs [data-tuneup-tab]').forEach((button) => button.addEventListener('click', () => setTuneupTab(button.dataset.tuneupTab)));
  $('#tuneup-tabs').addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const i = TUNEUP_TABS.indexOf(state.tuneupTab); const n = TUNEUP_TABS.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : (i + (event.key === 'ArrowRight' ? 1 : -1) + n) % n;
    event.preventDefault(); setTuneupTab(TUNEUP_TABS[next]); $(`#tuneup-tabs [data-tuneup-tab="${TUNEUP_TABS[next]}"]`).focus();
  });
  $('#updates-check').addEventListener('click', () => scanUpdates());
  $('#updates-select-all').addEventListener('click', () => { visibleUpdates().forEach((item) => state.updateSelection.add(updateKey(item))); renderUpdates(); });
  $('#updates-select-none').addEventListener('click', () => { state.updateSelection.clear(); renderUpdates(); });
  $('#update-selected').addEventListener('click', updateSelected);
  $('#updates-list').addEventListener('change', (e) => {
    const box = e.target.closest('[data-update-select]'); if (!box) return;
    if (box.checked) state.updateSelection.add(box.dataset.updateSelect); else state.updateSelection.delete(box.dataset.updateSelect);
    renderUpdates();
  });
  $('#updates-list').addEventListener('click', (e) => {
    if (e.target.closest('button,input,a')) { handleInventoryButton(e); return; }
    // Clicking anywhere on a row toggles its checkbox.
    const row = e.target.closest('.update-row'); const box = row?.querySelector('[data-update-select]'); if (!box) return;
    box.checked = !box.checked; box.dispatchEvent(new Event('change', { bubbles: true }));
  });
  $('#installed-companions').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-companion-check]'); if (!cb) return;
    const picks = getCompanionSelection(cb.dataset.companionCheck);
    if (cb.checked && !picks.includes(cb.value)) picks.push(cb.value);
    if (!cb.checked) state.companionSelections[cb.dataset.companionCheck] = picks.filter((id) => id !== cb.value);
    updateCompanionActions(cb.dataset.companionCheck, e.currentTarget);
  });
  $('#installed-companions').addEventListener('click', (e) => {
    const addPicks = e.target.closest('[data-add-companions]'); const openPicks = e.target.closest('[data-open-companions]'); const scan = e.target.closest('#scan-installed-companions');
    if (addPicks) { addSelectedCompanionApps(addPicks.dataset.addCompanions); return; }
    if (openPicks) { openSelectedCompanionLinks(openPicks.dataset.openCompanions); return; }
    if (scan) scanInstalled();
  });
  $('#refresh-history').addEventListener('click', loadHistory);
  $('#move-local-data').addEventListener('click', async () => {
    const accepted = await askModal({ title: 'Move OpenCrate local data?', body: 'Choose a parent folder. OpenCrate will create an OpenCrate subfolder, copy and verify your preferences, installation history and persistent data, then use the new location after restart. The previous data folder is kept as a backup. Temporary caches are recreated. This does not move installed third-party applications.', confirmText: 'Choose destination', icon: '⇢' });
    if (!accepted) return;
    const button = $('#move-local-data'); button.disabled = true; $('#local-data-status').textContent = 'Choose a destination folder…';
    try { const result = await api.moveLocalData(); if (result.canceled) { $('#local-data-status').textContent = 'Move cancelled. Existing data remains unchanged.'; return; } if (!result.ok) { $('#local-data-status').textContent = result.message; notify(result.message, 'error'); return; } $('#local-data-path').textContent = result.path; $('#local-data-status').textContent = result.message; notify('Local data copied and verified. Restarting OpenCrate…', 'success'); window.setTimeout(() => api.restartApp(), 1200); }
    catch (error) { $('#local-data-status').textContent = error.message; notify(error.message, 'error'); }
    finally { button.disabled = false; }
  });
  $('#history-list').addEventListener('click', (e) => { const save = e.target.closest('[data-save-group]'); const up = e.target.closest('[data-group-update]'); const rep = e.target.closest('[data-group-repair]'); const un = e.target.closest('[data-group-uninstall]'); const del = e.target.closest('[data-delete-history-group]'); if (del) { deleteHistoryGroup(del.dataset.deleteHistoryGroup); return; } if (save) renameGroup(save.dataset.saveGroup); if (up) doGroupAction(up.dataset.groupUpdate, 'update'); if (rep) doGroupAction(rep.dataset.groupRepair, 'repair'); if (un) doGroupAction(un.dataset.groupUninstall, 'uninstall'); });
  $('#debloat-select-all').addEventListener('click', () => { state.debloatSelection = new Set(state.debloat.filter((x) => x.risk !== 'High' && !(x.applied && !x.action)).map((x) => x.id)); renderDebloat(); });
  $('#debloat-clear').addEventListener('click', () => { state.debloatSelection.clear(); renderDebloat(); });
  $('#debloat-grid').addEventListener('change', (e) => { const cb = e.target.closest('[data-debloat-check]'); if (!cb) return; if (cb.checked) state.debloatSelection.add(cb.dataset.debloatCheck); else state.debloatSelection.delete(cb.dataset.debloatCheck); $('#debloat-apply').disabled = !state.debloatSelection.size; });
  $('#debloat-apply').addEventListener('click', applyDebloatSelection);
  $$('[data-tweak-preset]').forEach((b) => b.addEventListener('click', () => selectTweakPreset(b.dataset.tweakPreset)));
  $('#prefs-grid').addEventListener('change', (e) => { const cb = e.target.closest('[data-pref]'); if (cb) togglePreference(cb.dataset.pref, cb.checked); });
  $('#prefs-refresh').addEventListener('click', () => { state.prefsLoaded = false; loadPreferences(); });
  $('#dns-apply').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setDns({ provider: $('#dns-select').value }), loadDns));
  $('#mpo-apply').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setMultiplaneOverlay({ mode: $('#mpo-select').value }), (r) => { if (r.mode) $('#mpo-select').value = r.mode; }));
  $('#power-plan-add').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setPowerPlan({ action: 'add' }), loadPowerPlan));
  $('#power-plan-remove').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setPowerPlan({ action: 'remove' }), loadPowerPlan));
  $('#cleanup-scan').addEventListener('click', scanCleanup);
  $('#cleanup-run').addEventListener('click', runCleanup);
  $('#cleanup-select-all').addEventListener('click', () => { state.cleanup.forEach((t) => state.cleanupSelection.add(t.id)); renderCleanup(); });
  $('#cleanup-clear').addEventListener('click', () => { state.cleanupSelection.clear(); renderCleanup(); });
  $('#cleanup-list').addEventListener('change', (e) => { const cb = e.target.closest('[data-cleanup-check]'); if (!cb) return; if (cb.checked) state.cleanupSelection.add(cb.dataset.cleanupCheck); else state.cleanupSelection.delete(cb.dataset.cleanupCheck); renderCleanup(); });
  $('#view-settings').addEventListener('click', (e) => {
    if (hasSelectedText() || e.target.closest('button, a, input, select, textarea, label.switch, [contenteditable="true"]')) return;
    const card = e.target.closest('.settings-card');
    const checkbox = card?.querySelector('.switch input[type="checkbox"]');
    if (checkbox && !checkbox.disabled) checkbox.click();
  });
  $('#debloat-grid').addEventListener('click', (e) => {
    const undo = e.target.closest('[data-undo-debloat]');
    if (undo) { e.preventDefault(); undoDebloat(undo.dataset.undoDebloat); return; }
    if (hasSelectedText()) { e.preventDefault(); return; }
    if (e.target.closest('label, input, button, a, [contenteditable="true"]')) return;
    const card = e.target.closest('.debloat-card');
    const checkbox = card?.querySelector('[data-debloat-check]');
    if (checkbox && !checkbox.disabled) checkbox.click();
  });
  $('#startup-updates-toggle').addEventListener('change', async (e) => { const r = await api.setStartupUpdateCheck(e.target.checked); if (!r.ok) { e.target.checked = !e.target.checked; notify(r.message, 'error'); } else { state.settings.startupUpdateCheckEnabled = r.enabled; notify(r.message, 'success'); } });
  $('#accept-update-restart-risk-toggle').addEventListener('change', async (e) => { const requested = e.target.checked; e.target.disabled = true; try { const r = await api.setUpdateRestartConsent(requested); if (!r.ok) { e.target.checked = !requested; notify(r.message || 'Could not save restart-risk consent.', 'error'); } else { state.settings.acceptUpdateRestartRisk = r.enabled; notify(r.message, 'success'); } } catch (error) { e.target.checked = !requested; notify(error.message || 'Could not save restart-risk consent.', 'error'); } finally { e.target.disabled = false; } });
  ['theme-select','ui-scale','text-size-select','density-select','language-select'].forEach((id) => $(`#${id}`).addEventListener('change', updateAppearanceSaveState));
  $('#ui-scale').addEventListener('input', (e) => { $('#ui-scale-value').textContent = `${e.target.value}%`; updateAppearanceSaveState(); });
  $('#save-appearance').addEventListener('click', () => saveAppearance());
  $('#discard-appearance').addEventListener('click', resetAppearanceDraft);
  $('#settings-save-leave').addEventListener('click', () => saveAppearance({ navigateAfter: true }));
  $('#settings-leave-discard').addEventListener('click', leaveSettingsWithoutSaving);
  $('#settings-stay').addEventListener('click', stayInSettings);
  $('#app-update-check').addEventListener('click', checkOpenCrateUpdate);
  $('#repair-opencrate').addEventListener('click', runOpenCrateRepair);
  $('#repair-dependencies').addEventListener('click', launchDependencyRepair);
  $('#uninstall-opencrate').addEventListener('click', uninstallOpenCrate);
  $('#uninstall-close').addEventListener('click', () => $('#uninstall-backdrop').classList.add('hidden'));
  $('#uninstall-cancel').addEventListener('click', () => $('#uninstall-backdrop').classList.add('hidden'));
  $('#uninstall-confirm').addEventListener('click', confirmUninstallOpenCrate);
  $('#community-copy-invite').addEventListener('click', copyCommunityInvite);
  $('#community-open-invite').addEventListener('click', openCommunityInvite);
  $('#community-discord').addEventListener('click', openCommunityInvite);
  $('#plan-clear-all').addEventListener('click', clearPlan);
  wirePlanScroller();
  $('#repair-toggle').addEventListener('click', () => setRepairExpanded($('#repair-toggle').getAttribute('aria-expanded') !== 'true'));
  $('#view-about').addEventListener('click', (e) => {
    const link = e.target.closest('a[data-external-link]');
    if (!link) return;
    e.preventDefault();
    openLink(link.href);
  });
  document.addEventListener('keydown', (e) => { if (state.welcomeGuideActive && e.key === 'Escape') { e.preventDefault(); skipWelcomeTour(); return; } if (handleShortcutKey(e)) return; if (e.key === 'Escape') { if (!$('#settings-unsaved-backdrop').classList.contains('hidden')) { stayInSettings(); return; } if (state.modalCancelHandler) state.modalCancelHandler(); else $('#modal-backdrop').classList.add('hidden'); $('#install-config-backdrop').classList.add('hidden'); $('#uninstall-backdrop').classList.add('hidden'); } });
  api.onInstallLog(({ appId, text }) => { appendOutput(text, { scroll: true }); const item = appById(appId); if (item) $('#drawer-status').textContent = state.paused ? `Pause requested · finishing ${item.name}…` : `Installing ${item.name}…`; });
  api.onPackageActionLog(({ packageId, action, text }) => { appendOutput(text, { scroll: true }); $('#drawer-status').textContent = `${action === 'repair' ? 'Repairing' : (action === 'uninstall' ? 'Uninstalling' : 'Updating')} ${packageId}…`; });
}

// Last-resort handler: a rejected request (for example a Windows-only feature
// or a locked data file) is shown to the user instead of failing silently.
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  const message = String(reason?.message || reason || 'Unknown error.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  console.error(reason);
  notify(`Action failed: ${message}`, 'error');
  event.preventDefault();
});

async function init() {
  try {
    state.catalog = await api.getCatalog();
    attachEvents(); renderProfiles(); renderCategories(); renderApps(); renderPlan(); renderResources(); renderGuides();
    // Load saved appearance before the potentially slow WinGet availability check.
    await loadSettings();
    state.systemStatus = await api.getSystemStatus(); setSystemStatus(state.systemStatus);
    if (!state.systemStatus.winget) notify(state.systemStatus.message, 'error');
    const startup = await api.isStartupLaunch();
    if (startup && state.settings.startupUpdateCheckEnabled) await startupCheckIfNeeded();
    // Initial inventory so catalog apps already on this PC show Repair / Update / Remove.
    else if (state.systemStatus.winget) scanInstalled().then(() => (state.installedScanned ? scanUpdates({ quiet: true }) : null)).catch(() => {});
    if (!state.settings.experienceLevel) window.setTimeout(async () => { await chooseExperienceLevel(); if (!state.settings.welcomeGuideCompleted && !state.welcomeGuideActive) startWelcomeTour(); }, 450);
    else if (!state.settings.welcomeGuideCompleted && !state.welcomeGuideActive) window.setTimeout(() => { if (!state.welcomeGuideActive) startWelcomeTour(); }, 650);
    window.setTimeout(() => { loadDownloadCounts(); startupAppUpdateCheck(); }, 1500);
  } catch (e) { console.error(e); notify(`OpenCrate failed to initialize: ${e.message}`, 'error'); }
}
init();
