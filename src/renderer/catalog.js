'use strict';
// Appearance controls, navigation, categories, sorting and filters, app cards, companion picks, the installation plan, guides and dialogs.
// Dock is the default layout from 1.5.8; Classic stays available.
const LAYOUTS = ['dock', 'classic', 'rail', 'gallery'];
const DEFAULT_APPEARANCE = { theme: 'dark', uiScale: 110, textSize: 'normal', density: 'comfortable', language: 'en', layout: 'dock' };
const selectedLayoutChoice = () => document.querySelector('input[name="layout-choice"]:checked')?.value || 'dock';
function setLayoutChoice(layout) { const input = document.querySelector(`input[name="layout-choice"][value="${LAYOUTS.includes(layout) ? layout : 'dock'}"]`); if (input) input.checked = true; }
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
  const labels = { apps: state.category === 'installed' ? 'EXPLORE TOOLS · INSTALLED' : 'EXPLORE TOOLS', migrate: L('MIGRATING TO LINUX', 'MIGRATING FROM WINDOWS'), debloat: L('WINDOWS TUNE-UP', 'LINUX TUNE-UP'), resources: 'FREE & OPEN LIBRARY', guides: 'GUIDES & LEARN', settings: 'SETTINGS', about: 'ABOUT OPENCRATE' };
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
  if (view === 'debloat') setTuneupTab(state.tuneupTab); else stopMonitor();
  if (view === 'settings') loadSettings();
  if (view === 'migrate') openMigration();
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

// Small line icons for the preset profiles (stroke follows the text colour, so every theme and layout works).
const PROFILE_ICON_PATHS = {
  starter: '<path d="M4 11.5 12 5l8 6.5"/><path d="M6 10.5V19h12v-8.5"/><path d="M10 19v-5h4v5"/>',
  media: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="m10.5 9.5 4 2.5-4 2.5z"/>',
  privacy: '<path d="M12 4 5 6.8v5.2c0 4 2.8 6.6 7 8 4.2-1.4 7-4 7-8V6.8z"/><path d="m9.2 12.2 2.1 2.1 3.7-4"/>',
  creator: '<path d="M5 19l1-4L16.5 4.5a2 2 0 0 1 3 3L9 18z"/><path d="m14.5 6.5 3 3"/>',
  'p2p-legal': '<path d="M8 5v12"/><path d="m4.5 13.5 3.5 3.5 3.5-3.5"/><path d="M16 19V7"/><path d="m12.5 10.5 3.5-3.5 3.5 3.5"/>',
  developer: '<path d="m8.5 8-4 4 4 4"/><path d="m15.5 8 4 4-4 4"/><path d="m13.2 6-2.4 12"/>',
  'gaming-modder': '<rect x="3.5" y="8" width="17" height="9" rx="4.5"/><path d="M8 10.5v4M6 12.5h4"/><circle cx="15.5" cy="11.5" r=".9"/><circle cx="17.5" cy="13.5" r=".9"/>',
  'media-streaming': '<circle cx="12" cy="12" r="1.6"/><path d="M8.6 8.6a4.8 4.8 0 0 0 0 6.8M15.4 8.6a4.8 4.8 0 0 1 0 6.8M5.8 5.8a8.8 8.8 0 0 0 0 12.4M18.2 5.8a8.8 8.8 0 0 1 0 12.4"/>',
  'music-studio': '<path d="M9 17.5V6.5l10-2v11"/><circle cx="6.8" cy="17.5" r="2.2"/><circle cx="16.8" cy="15.5" r="2.2"/>',
  'windows-switcher': '<path d="M5 8h13"/><path d="m14.5 4.5 3.5 3.5-3.5 3.5"/><path d="M19 16H6"/><path d="m9.5 12.5-3.5 3.5 3.5 3.5"/>'
};
PROFILE_ICON_PATHS.gaming = PROFILE_ICON_PATHS['gaming-modder'];
function profileIcon(id) {
  const d = PROFILE_ICON_PATHS[id] || '<path d="M12 4.5 14 10l5.5 2-5.5 2-2 5.5L10 14l-5.5-2L10 10z"/>';
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
}

// A drawn plus, so it is always exactly centred in its box (a text plus sits off-centre in most fonts).
function planPlusIcon() { return '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>'; }
function renderProfiles() {
  $('#profile-list').innerHTML = state.catalog.profiles.map((p) => `<button class="profile-button" data-profile="${escapeHtml(p.id)}"><span class="profile-swatch">${profileIcon(p.id)}</span><span>${escapeHtml(p.name)}</span><span class="profile-arrow">↗</span></button>`).join('');
  if (typeof renderCollectionsInProfiles === 'function') renderCollectionsInProfiles();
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
const SIMPLE_CATEGORIES = new Set(['all', 'distributions', 'essentials', 'communication', 'media', 'privacy', 'creative', 'music', 'gaming', 'browser-extensions']);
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
  }).filter(passesListFilters).sort(listComparator());
}
// ---- Sorting and filters (1.5.9) ----
// popularity: OpenCrate's own estimate (0–100) of how widely each app is used worldwide, researched
// per app, so well-known apps without Chocolatey stats (Chrome, Steam…) still rank correctly.
const SORT_KEYS = ['popular', 'downloads', 'name', 'publisher', 'category'];
const TEXT_SORTS = new Set(['name', 'publisher', 'category']);
const FILTER_GROUPS = ['license', 'install', 'flag'];
function defaultSortDir(key) { return TEXT_SORTS.has(key) ? 'asc' : 'desc'; }
function loadListPrefs() {
  let saved = null;
  try { saved = JSON.parse(window.localStorage.getItem('opencrate.listPrefs') || 'null'); } catch { saved = null; }
  const key = SORT_KEYS.includes(saved?.sort) ? saved.sort : 'popular';
  state.sort = { key, dir: saved?.dir === 'asc' || saved?.dir === 'desc' ? saved.dir : defaultSortDir(key) };
  state.filters = Object.fromEntries(FILTER_GROUPS.map((g) => [g, new Set(Array.isArray(saved?.filters?.[g]) ? saved.filters[g].filter((v) => typeof v === 'string').slice(0, 8) : [])]));
}
function saveListPrefs() {
  try { window.localStorage.setItem('opencrate.listPrefs', JSON.stringify({ sort: state.sort.key, dir: state.sort.dir, filters: Object.fromEntries(FILTER_GROUPS.map((g) => [g, [...state.filters[g]]])) })); } catch { /* storage unavailable: keep the choice for this session */ }
}
function activeFilterCount() { return FILTER_GROUPS.reduce((n, g) => n + (state.filters?.[g]?.size || 0), 0); }
function installMethod(item) { return item.isBrowserExtension ? 'browser' : (item.installId || (IS_LINUX && item.packages && !item.manual) ? 'auto' : 'manual'); }
function passesListFilters(item) {
  const f = state.filters; if (!f) return true;
  if (f.license.size && !f.license.has(item.license || 'free')) return false;
  if (f.install.size && !f.install.has(installMethod(item))) return false;
  if (f.flag.has('no-account') && item.needsAccount) return false;
  if (f.flag.has('not-installed') && !item.isBrowserExtension && installedEntryFor(item.id)) return false;
  if (f.flag.has('no-notice') && item.notice) return false;
  return true;
}
function chocolateyCount(item) { const n = Number(state.downloadCounts?.[item.id]?.count); return Number.isFinite(n) && n > 0 ? n : null; }
function listComparator() {
  const { key, dir } = state.sort || { key: 'popular', dir: 'desc' };
  const sign = dir === 'asc' ? 1 : -1;
  const collator = new Intl.Collator(state.settings?.appearance?.language || 'en', { sensitivity: 'base', numeric: true });
  const categoryOrder = new Map((state.catalog?.categories || []).map((c, i) => [c.id, i]));
  const categoryLabel = (item) => { const c = (state.catalog?.categories || []).find((x) => x.id === item.category); const label = c?.label || item.category || ''; return window.OpenCrateI18n?.translate ? window.OpenCrateI18n.translate(label) : label; };
  const pop = (item) => Number(item.popularity) || 0;
  const tie = (a, b) => (pop(b) - pop(a)) || ((chocolateyCount(b) || 0) - (chocolateyCount(a) || 0)) || collator.compare(a.name, b.name);
  return (a, b) => {
    let r = 0;
    if (key === 'popular') r = sign * (pop(a) - pop(b));
    else if (key === 'downloads') {
      const ca = chocolateyCount(a); const cb = chocolateyCount(b);
      if (ca === null || cb === null) { if (ca !== cb) return ca === null ? 1 : -1; } // no Chocolatey package: always last
      else r = sign * (ca - cb);
    } else if (key === 'name') r = sign * collator.compare(a.name, b.name);
    else if (key === 'publisher') r = sign * collator.compare(a.publisher || '', b.publisher || '');
    else if (key === 'category') r = sign * (collator.compare(categoryLabel(a), categoryLabel(b)) || ((categoryOrder.get(a.category) ?? 99) - (categoryOrder.get(b.category) ?? 99)));
    return r || tie(a, b);
  };
}
function sortDirectionLabel() {
  const { key, dir } = state.sort;
  if (TEXT_SORTS.has(key)) return dir === 'asc' ? 'A → Z' : 'Z → A';
  return dir === 'desc' ? 'High → low' : 'Low → high';
}
function downloadsSortAvailable() { return state.settings?.showDownloadCounts !== false; }
function renderListControls() {
  if (!state.sort) loadListPrefs();
  if (state.sort.key === 'downloads' && !downloadsSortAvailable()) state.sort = { key: 'popular', dir: 'desc' };
  const select = $('#sort-select'); if (!select) return;
  select.value = state.sort.key;
  const dl = select.querySelector('option[value="downloads"]');
  if (dl) { dl.disabled = !downloadsSortAvailable(); dl.textContent = downloadsSortAvailable() ? L('Chocolatey downloads', 'Flathub installs') : L('Chocolatey downloads (turn on in Settings)', 'Flathub installs (turn on in Settings)'); }
  $('#sort-direction-label').textContent = sortDirectionLabel();
  $('#sort-direction').dataset.dir = state.sort.dir;
  const n = activeFilterCount(); const badge = $('#filters-count');
  badge.textContent = String(n); badge.classList.toggle('hidden', !n);
  $('#filters-toggle').classList.toggle('has-filters', n > 0);
  $$('#filters-pop input[data-filter]').forEach((box) => { box.checked = Boolean(state.filters[box.dataset.filter]?.has(box.value)); });
  // In the Installed view these controls do not apply (it has its own list).
  $('#sort-controls').closest('.explore-search-row')?.classList.toggle('list-controls-off', state.category === 'installed');
}
function setFiltersOpen(open) {
  const pop = $('#filters-pop');
  pop.classList.toggle('hidden', !open);
  if (open) {
    // Open towards whichever side has room (the button can wrap to the start of the row).
    pop.classList.remove('align-left');
    if (pop.getBoundingClientRect().left < 8) pop.classList.add('align-left');
  }
  $('#filters-toggle').setAttribute('aria-expanded', String(open));
}
function resetListFilters() { for (const g of FILTER_GROUPS) state.filters[g].clear(); saveListPrefs(); renderListControls(); renderApps(); }
function wireListControls() {
  loadListPrefs();
  $('#sort-select').addEventListener('change', (e) => {
    const key = SORT_KEYS.includes(e.target.value) ? e.target.value : 'popular';
    state.sort = { key, dir: defaultSortDir(key) }; saveListPrefs(); renderListControls(); renderApps();
    if (key === 'downloads' && !Object.keys(state.downloadCounts || {}).length) loadDownloadCounts().catch(() => {});
  });
  $('#sort-direction').addEventListener('click', () => { state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc'; saveListPrefs(); renderListControls(); renderApps(); });
  $('#filters-toggle').addEventListener('click', (e) => { e.stopPropagation(); setFiltersOpen($('#filters-pop').classList.contains('hidden')); });
  $('#filters-pop').addEventListener('click', (e) => e.stopPropagation());
  $('#filters-pop').addEventListener('change', (e) => {
    const box = e.target.closest('input[data-filter]'); if (!box || !state.filters[box.dataset.filter]) return;
    if (box.checked) state.filters[box.dataset.filter].add(box.value); else state.filters[box.dataset.filter].delete(box.value);
    saveListPrefs(); renderListControls(); renderApps();
  });
  $('#filters-reset').addEventListener('click', resetListFilters);
  $('#filters-done').addEventListener('click', () => setFiltersOpen(false));
  document.addEventListener('click', (e) => { if (!e.target.closest('.filters-wrap')) setFiltersOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#filters-pop').classList.contains('hidden')) { setFiltersOpen(false); $('#filters-toggle').focus(); } });
  renderListControls();
}
function browserStoreId(appId) {
  return ({ firefox: 'firefox', chrome: 'chrome', brave: 'brave', vivaldi: 'vivaldi', opera: 'opera', 'microsoft-edge': 'edge' })[appId] || null;
}
function getCompanionSelection(appId) {
  if (!state.companionSelections[appId]) state.companionSelections[appId] = [];
  return state.companionSelections[appId];
}
const CHROMIUM_BROWSER_APPS = new Set(['chrome', 'brave', 'vivaldi', 'microsoft-edge']);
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
    // Chromium browsers can be offered the plugin directly (the browser still asks before enabling it).
    const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const ext = CHROMIUM_BROWSER_APPS.has(app.id) && pick.type === 'extension' ? (state.catalog.browserExtensions || []).find((e) => e.chromeWebStoreId && norm(e.name) === norm(displayName)) : null;
    const addExt = ext ? `<button type="button" class="mini-action companion-ext-add" data-add-extension="${escapeHtml(ext.id)}" title="Queue ${escapeHtml(ext.name)} in your browser">${(state.extensionAdds?.[ext.id] || []).length ? 'Queued ✓' : 'Add to browser'}</button>` : '';
    return `<label class="companion-option${ext ? ' has-ext-add' : ''}"><input type="checkbox" data-companion-check="${escapeHtml(app.id)}" value="${escapeHtml(pick.id)}" ${checked ? 'checked' : ''}><span class="companion-copy"><span class="companion-title-line"><strong>${escapeHtml(displayName)}</strong><em>${escapeHtml(pick.badge || (pick.type === 'app' ? 'APP' : 'LINK'))}</em></span><small>${escapeHtml(detail)}</small></span>${addExt}</label>`;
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
// ---- Installed-app action buttons (1.5.8): icons instead of words ----
const EYE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const ACTION_ICONS = {
  update: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5M5 21h14"/></svg>',
  repair: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.2 5.2l-5.8 5.8a1.8 1.8 0 0 0 2.5 2.5l5.8-5.8a4 4 0 0 0 5.2-5.2l-2.5 2.5-2.3-.4-.4-2.3 2.7-2.3z"/></svg>',
  remove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/></svg>',
  run: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  why: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 8v4l3 2"/></svg>'
};
function iconAction(icon, label, attrs, extra = '') {
  return `<button type="button" class="mini-action icon-action ${extra}" ${attrs} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${ACTION_ICONS[icon]}</button>`;
}
function runAction(entry, attrs = '') {
  return entry?.launchKey ? `<button type="button" class="mini-action run-action" data-launch-app="${escapeHtml(entry.launchKey)}" ${attrs} title="Start ${escapeHtml(entry.launchName || entry.name || 'the app')}">${ACTION_ICONS.run}<span>Run</span></button>` : '';
}
function revertAction(entry) {
  const id = entry?.id || '';
  const revert = id && entry.rollbackVersion && !entry.broken ? `<button class="mini-action revert-action" data-revert-package="${escapeHtml(id)}" title="Restore recorded version ${escapeHtml(entry.rollbackVersion)}">Revert to ${escapeHtml(entry.rollbackVersion)}</button>` : '';
  return `${revert}${typeof versionAction === 'function' ? versionAction(entry) : ''}`;
}
function brokenNotice(entry) {
  if (entry?.broken) return `<div class="card-notice card-notice-broken" title="${escapeHtml(entry.brokenReason || '')}">Broken entry · its uninstaller is gone. Remove clears it. <button type="button" class="link-button" data-broken-ignore="${escapeHtml(entry.registryPath || '')}">Not broken?</button></div>`;
  if (entry?.brokenIgnored) return `<div class="card-notice card-notice-ignored">Marked as not broken. <button type="button" class="link-button" data-broken-unignore="${escapeHtml(entry.registryPath || '')}">Undo</button></div>`;
  if (entry?.reappeared) return `<div class="card-notice card-notice-back">Came back after you removed it. <button type="button" class="link-button" data-why-back="${escapeHtml(entry.registryPath || entry.name)}">What puts it back?</button></div>`;
  return '';
}
function renderInstalledCardFoot(item, entry) {
  const version = entry.version && entry.version !== 'Unknown' ? ` · ${escapeHtml(entry.version)}` : '';
  const id = entry.id || '';
  const update = id ? state.updates.find((u) => (u.id || '').toLowerCase() === id.toLowerCase()) : null;
  let actions;
  if (isStoreEntry(entry)) {
    actions = storeAppActions(entry, 'data-card-action="settings"');
  } else if (id && !entry.broken) {
    actions = `${runAction(entry)}${flatpakPermsAction(entry)}${pinAction(entry)}${update && !pinFor(id) ? iconAction('update', `Update to ${update.available || 'the latest version'}`, 'data-card-action="update"', 'has-update') : iconAction('update', pinFor(id) ? 'Pinned: updates paused' : 'Up to date', 'data-card-action="update" disabled')}${iconAction('repair', 'Repair', 'data-card-action="repair"')}${iconAction('remove', 'Remove', 'data-card-action="remove"', 'mini-action-danger')}`;
  } else if (entry.startMenuOnly) {
    actions = `<span class="card-hint" title="Found through its Start-menu shortcut. It has no uninstall entry, so it is probably a portable copy: delete its folder to remove it.">Portable · found in Start menu</span>${runAction(entry)}`;
  } else if (entry.registryPath && (entry.canUninstall || entry.broken)) {
    actions = `<span class="card-actions-fill" aria-hidden="true"></span>${runAction(entry)}${iconAction('remove', entry.broken ? 'Remove broken entry' : 'Remove', 'data-card-action="remove"', 'mini-action-danger')}`;
  } else {
    actions = `<span class="card-actions-fill" aria-hidden="true"></span>${runAction(entry)}${IS_LINUX ? '' : '<button class="mini-action" data-card-action="settings">Windows Settings</button>'}`;
  }
  return `${brokenNotice(entry)}${bulkPick(entry)}<div class="card-foot"><span class="installed-meta"><span class="installed-badge">INSTALLED${version}</span>${careBadges(entry)}${revertAction(entry)}</span><div class="card-actions">${actions}</div></div>`;
}
function renderApps() {
  const installedView = state.category === 'installed';
  // One Explore section: the Installed category only adds its toolbar and history around the same card grid.
  syncInstalledPanels();
  $('#tool-count').textContent = state.catalog.apps.length + (state.catalog.browserExtensions || []).length;
  updateScanIndicators();
  renderListControls();
  if (installedView) { renderInstalled(); return; }
  $('#apps-empty-title').textContent = 'No tools found';
  $('#apps-empty-text').textContent = 'Try another search term or category.';
  const apps = getFilteredApps();
  const picked = activeCatalogCategories();
  const labelFor = (id) => state.catalog.categories.find((c) => c.id === id)?.label || id;
  const categoryLabel = picked.length > 1 ? `${picked.length} categories` : labelFor(picked[0] || state.category);
  const filterCount = activeFilterCount();
  $('#results-summary').textContent = state.category === 'all' ? `${apps.length} tools · all categories`
    : (picked.length === 1 && picked[0] === 'browser-extensions') ? `${apps.length} browser plugins · ${categoryLabel}` : `${apps.length} tools · ${categoryLabel}`;
  if (filterCount) { const note = document.createElement('span'); note.className = 'results-filter-note'; note.textContent = filterCount === 1 ? '· 1 filter on' : `· ${filterCount} filters on`; $('#results-summary').append(' ', note); }
  if (filterCount && !apps.length) { $('#apps-empty-title').textContent = 'No tools match these filters'; $('#apps-empty-text').textContent = 'Turn off a filter, pick more categories, or clear the search.'; }
  $('#apps-empty').classList.toggle('hidden', apps.length !== 0);
  $('#apps-grid').innerHTML = apps.map((item) => renderAppCard(item)).join('');
  wireAppIcons($('#apps-grid'));
  if (state.focus?.kind === 'app') renderFocus();
}
function renderAppCard(item, focus = false) {
    const tags = (item.tags || []).slice(0, 3).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('');
    if (item.isBrowserExtension) {
      const browsers = (item.browsers || []).map((browser) => browser.toUpperCase()).join(' · ');
      return `<article class="app-card browser-plugin-card" tabindex="0" data-card-kind="browser-plugin" data-plugin-id="${escapeHtml(item.id)}" aria-label="Open ${escapeHtml(item.name)} project page"><div class="card-head">${appIconMarkup(item)}<span class="app-kind">BROWSER PLUGIN</span><button class="more-button" data-open-extension="${escapeHtml(item.id)}" title="Official project page">↗</button></div><h3>${escapeHtml(item.name)}</h3><div class="publisher">BY ${escapeHtml((item.publisher || '').toUpperCase())}</div><p class="app-description">${escapeHtml(item.description)}</p><div class="tag-row">${tags}</div><div class="card-spacer"></div><div class="browser-support"><span>SUPPORTED BROWSERS</span><small>${escapeHtml(browsers)}</small></div><div class="card-foot">${item.chromeWebStoreId ? `<span class="source-label"><i></i>${(state.extensionAdds?.[item.id] || []).length ? 'QUEUED IN YOUR BROWSER' : 'OFFICIAL STORE'}</span><button class="button button-quiet ext-add-button" data-add-extension="${escapeHtml(item.id)}">${(state.extensionAdds?.[item.id] || []).length ? 'Queued ✓' : 'Add to browser…'}</button>` : `<span class="source-label"><i></i>REVIEW & INSTALL YOURSELF</span><span class="plan-state">Opens project page ↗</span>`}</div></article>`;
    }
    const installed = installedEntryFor(item.id);
    const added = !installed && state.plan.includes(item.id);
    const label = installed ? `${escapeHtml(item.name)} is installed` : (added ? `Remove ${escapeHtml(item.name)} from the installation plan` : `Add ${escapeHtml(item.name)} to the installation plan`);
    const foot = installed
      ? renderInstalledCardFoot(item, installed)
      : isWebsiteOnly(item)
        ? `<div class="card-foot"><span class="source-label"><i></i>${item.kind === 'Website' ? 'GUIDE WEBSITE' : 'OFFICIAL WEBSITE'}</span>${IS_LINUX && vmCapable(item.id) ? `<button class="button button-quiet try-vm-button" type="button" data-vm-try="${escapeHtml(item.id)}" ${migration.vmBusy ? 'disabled' : ''}>${escapeHtml(migration.vmBusy === item.id ? 'Downloading…' : 'Try in a VM')}</button>` : ''}<span class="plan-state">Open website ↗</span></div>`
        : `<div class="card-foot"><span class="source-label"><i></i>${IS_LINUX ? (item.installId && !item.manual ? 'FLATPAK · FLATHUB' : item.packages && !item.manual ? 'DISTRIBUTION PACKAGE' : 'PUBLISHER LINK') : (item.installId && !item.manual ? 'WINGET PACKAGE' : 'PUBLISHER LINK')}</span><span class="plan-state">${added ? '✓ In your plan' : 'Click to add'}</span></div>`;
    const detailsOpen = focus === true;
    return `<article class="app-card${added ? ' in-plan' : ''}${installed ? ' is-installed' : ''}${detailsOpen ? ' details-open' : ''}" tabindex="0" data-card-app="${escapeHtml(item.id)}"${installed ? ' data-card-installed="1"' : ''} aria-label="${label}"${installed ? '' : ` aria-pressed="${added}"`}><div class="card-head">${appIconMarkup(item)}<span class="app-kind">${escapeHtml(item.kind)}</span><button class="eye-button card-eye" data-card-details="${escapeHtml(item.id)}" aria-expanded="${detailsOpen}" title="${detailsOpen ? 'Hide details' : 'More details'}" aria-label="${detailsOpen ? 'Hide details' : 'More details'}">${EYE_ICON}</button><button class="more-button" data-open-site="${escapeHtml(item.id)}" title="Publisher website">↗</button></div><h3>${escapeHtml(item.name)}</h3><div class="publisher">BY ${escapeHtml((item.publisher || '').toUpperCase())}${downloadBadge(item)}</div><p class="app-description">${escapeHtml(item.description)}</p>${item.strength ? `<div class="strength-note"><strong>Strength:</strong> ${escapeHtml(item.strength)}</div>` : ''}<div class="tag-row">${tags}</div>${item.notice ? `<div class="card-notice">ⓘ ${escapeHtml(item.notice)}</div>` : ''}${detailsOpen ? cardDetailsBlock(item) : ''}<div class="card-spacer"></div>${renderCompanionPanel(item)}${foot}</article>`;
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
  const saveCollection = $('#plan-save-collection'); if (saveCollection) saveCollection.disabled = !items.length;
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
  $('#plan-items').innerHTML = items.length ? items.map((item) => `<div class="plan-item"><button type="button" class="plan-focus" data-plan-focus="${escapeHtml(item.id)}" title="Show details" aria-label="Show details for ${escapeHtml(item.name)}">${appIconMarkup(item, true)}</button><div class="plan-item-copy"><strong>${escapeHtml(item.name)}</strong><small>${item.installId && !item.manual ? 'Ready for WinGet' : 'Publisher download'}</small></div><button class="plan-open" data-plan-open="${escapeHtml(item.id)}" aria-label="Open publisher page">↗</button><button class="remove-plan" data-remove="${escapeHtml(item.id)}" aria-label="Remove">×</button></div>`).join('') : `<div class="plan-empty"><div class="plan-plus">${planPlusIcon()}</div><strong>Your list is empty</strong><p>Add tools from the catalog to create a setup plan.</p></div>`;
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
function isWebsiteOnly(item) { return item?.category === 'distributions' && (item.manual || (!item.installId && !item.packages)); }
function addToPlan(id) { if (isWebsiteOnly(appById(id))) { openLink(appById(id).website); return; } if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; } if (installedEntryFor(id)) { notify(`${appById(id)?.name || 'This app'} is already installed. Use Repair, Update or Remove on its card.`, 'info'); return; } if (!state.plan.includes(id)) state.plan.push(id); renderPlan(); renderApps(); refreshOpenInstallConfig(); const item = appById(id); if (item) notify(`${item.name} added to your plan.`); }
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
// renderGuides() and showGuide() live in guides.js (1.7.0: topics, step progress and shortcuts into OpenCrate).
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
