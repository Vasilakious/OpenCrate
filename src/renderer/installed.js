'use strict';
// Installed apps and updates: inventory, package actions, registry uninstall, broken entries, rollback and history.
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
    state.installed = result.items || []; state.installedScanned = true; state.updates = state.installed.filter((item) => item.available); state.updatesChecked = true; onInventoryChanged(); renderInstalled(); if (IS_LINUX) refreshSnapSwaps(); $('#inventory-summary').textContent = result.message || `${state.installed.length} installed application(s) found.`;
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
    state.updates = result.items || []; state.updatesChecked = true; if (state.view === 'apps') renderApps(); else renderInstalled(); $('#inventory-summary').textContent = (IS_LINUX ? `${state.updates.length} update(s) currently available.` : `${state.updates.length} update(s) currently available according to WinGet.`);
    if (!quiet) notify(state.updates.length ? `${state.updates.length} update(s) found.` : L('No WinGet updates found.', 'Everything is up to date.'), state.updates.length ? 'success' : 'info');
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
  if (isStoreEntry(entry)) {
    actions = storeAppActions(entry, 'data-open-app-settings');
  } else if (id && !entry.broken) {
    actions = `${runAction(entry)}${flatpakPermsAction(entry)}${pinAction(entry)}${update && !pinFor(id) ? iconAction('update', `Update to ${update.available || 'the latest version'}`, `data-update-package="${escapeHtml(id)}"`, 'has-update') : iconAction('update', pinFor(id) ? 'Pinned: updates paused' : 'Up to date', `data-update-package="${escapeHtml(id)}" disabled`)}${iconAction('repair', 'Repair', `data-repair-package="${escapeHtml(id)}"`)}${iconAction('remove', 'Remove', `data-uninstall-package="${escapeHtml(id)}"`, 'mini-action-danger')}`;
  } else if (entry.startMenuOnly) {
    actions = `<span class="card-hint" title="Found through its Start-menu shortcut. It has no uninstall entry, so it is probably a portable copy: delete its folder to remove it.">Portable · found in Start menu</span>${runAction(entry)}`;
  } else if (entry.registryPath && (entry.canUninstall || entry.broken)) {
    actions = `<span class="card-actions-fill" aria-hidden="true"></span>${runAction(entry)}${iconAction('remove', entry.broken ? 'Remove broken entry' : 'Remove', `data-uninstall-registry="${escapeHtml(entry.registryPath)}"`, 'mini-action-danger')}`;
  } else {
    actions = `<span class="card-actions-fill" aria-hidden="true"></span>${runAction(entry)}${IS_LINUX ? '' : '<button class="mini-action" data-open-app-settings>Windows Settings</button>'}`;
  }
  const mark = escapeHtml(String(entry.name || '?').trim().charAt(0).toUpperCase() || '?');
  const notices = `${brokenNotice(entry)}${entry.installationPathMissing && !entry.broken ? '<div class="card-notice">Recorded install folder missing · try Repair</div>' : ''}${entry.usesQuietUninstaller ? '<div class="card-notice">Quiet uninstaller: the app may be removed without its usual wizard.</div>' : ''}`;
  return `<article class="app-card is-installed inventory-card${entry.broken ? ' is-broken' : ''}${care.picked.has(bulkKey(entry)) ? ' bulk-picked' : ''}">${bulkPick(entry)}<div class="card-head"><span class="app-mark"><span class="app-mark-fallback">${mark}</span></span><span class="app-kind">${entry.broken ? 'BROKEN ENTRY' : isStoreEntry(entry) ? 'MICROSOFT STORE' : entry.startMenuOnly ? 'PORTABLE' : (IS_LINUX ? String(entry.source || 'Linux app').toUpperCase() : (id ? 'WINGET PACKAGE' : 'WINDOWS PROGRAM'))}</span></div><h3>${escapeHtml(entry.name)}</h3><div class="publisher">${entry.publisher ? `BY ${escapeHtml(String(entry.publisher).toUpperCase())}` : '&nbsp;'}</div><p class="app-description">${id ? escapeHtml(id) : L('Listed in Windows installed programs.', 'A launcher in your app menu.')}</p>${notices}<div class="card-spacer"></div><div class="card-foot"><span class="installed-meta"><span class="installed-badge">INSTALLED${version}</span>${careBadges(entry)}${revertAction(entry)}</span><div class="card-actions">${actions}</div></div></article>`;
}
function renderInstalled() {
  updateBrokenButton();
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
    if (care.filter === 'unused' && !isUnused(entry)) continue;
    const app = appForEntry.has(entry) ? appById(appForEntry.get(entry)) : null;
    const text = [entry.name, entry.id, entry.publisher, entry.version, app?.name, app?.description, ...(app?.tags || [])].join(' ').toLowerCase();
    if (query && !text.includes(query)) continue;
    if (app) { if (!shownApps.has(app.id)) { shownApps.add(app.id); cards.push(renderAppCard(app)); } }
    else cards.push(renderInventoryCard(entry));
  }
  grid.innerHTML = cards.join('');
  wireAppIcons(grid);
  syncCareToolbar();
  const empty = !cards.length;
  $('#apps-empty').classList.toggle('hidden', !empty);
  if (empty) {
    $('#apps-empty-title').textContent = care.filter === 'unused' && state.installedScanned ? 'No unused apps found' : state.installedScanned ? 'No installed apps match' : (state.scanning ? 'Scanning this PC…' : 'No scan yet');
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
  $('#updates-summary').textContent = state.updateScanning ? L('Checking WinGet for newer versions…', 'Checking Flatpak and your system for newer versions…')
    : !state.updatesChecked && !state.updates.length ? 'Check for updates to see which apps have a newer version.'
    : state.updates.length ? `${state.updates.length} app(s) have an update available. Choose which ones to update.` : L('All WinGet-managed apps are up to date.', 'Everything is up to date.');
  const updateSelected = $('#update-selected');
  updateSelected.disabled = !selectedCount || busy;
  updateSelected.textContent = selectedCount ? `Update selected (${selectedCount})` : 'Update selected';
  $('#updates-select-all').disabled = !shown.length || shown.every((item) => pinFor(item.id) || state.updateSelection.has(updateKey(item)));
  $('#updates-select-none').disabled = !selectedCount;
  $('#updates-check').disabled = Boolean(state.updateScanning);
  if (!state.updates.length) {
    host.innerHTML = `<div class="empty-panel">${state.updateScanning ? 'Checking for updates…' : (state.updatesChecked ? L('No updates available. Everything WinGet manages is up to date.', 'No updates available. Your apps and system are up to date.') : 'No update check yet. Use Check for updates.')}</div>`;
    return;
  }
  if (!shown.length) { host.innerHTML = '<div class="empty-panel">No updates match your search.</div>'; return; }
  host.innerHTML = shown.map((item) => {
    const key = updateKey(item); const entry = inventoryEntryForUpdate(item); const app = catalogAppForEntry(entry);
    const current = item.version || entry?.version || 'Unknown';
    const pinned = Boolean(pinFor(item.id));
    const checked = !pinned && state.updateSelection.has(key);
    const name = app?.name || item.name || entry?.name || item.id;
    const mark = escapeHtml(String(name).trim().charAt(0).toUpperCase() || '?');
    return `<div class="update-row${checked ? ' selected' : ''}${pinned ? ' is-pinned' : ''}"><label class="update-pick"><input type="checkbox" data-update-select="${escapeHtml(key)}" ${checked ? 'checked' : ''} ${pinned ? 'disabled title="Pinned: unpin to update"' : ''} aria-label="Select ${escapeHtml(name)}"></label>${app ? appIconMarkup(app, true) : `<span class="app-mark"><span class="app-mark-fallback">${mark}</span></span>`}<div class="update-info"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(item.id)}${item.source ? ` · ${escapeHtml(item.source)}` : ''}</small></div><div class="update-versions"><span>${escapeHtml(current)}</span><i>→</i><b>${escapeHtml(item.available || 'Newer version')}</b></div><div class="update-row-actions">${updateRowExtras(item)}<button class="mini-action" data-update-package="${escapeHtml(item.id)}" ${busy || pinned ? 'disabled' : ''}>Update</button></div></div>`;
  }).join('');
  wireAppIcons(host);
}
async function updateSelected() {
  const targets = state.updates.filter((item) => state.updateSelection.has(updateKey(item)) && !pinFor(item.id));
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
// Microsoft Store apps: found through their Start-menu package, or listed by WinGet as MSIX\\… — Windows Settings removes them.
function isStoreEntry(entry) { return Boolean(entry && !IS_LINUX && (entry.storeApp || /^MSIX\\/i.test(String(entry.id || '')))); }
function storeAppActions(entry, settingsAttr) {
  return `<span class="card-hint" title="Installed from the Microsoft Store. The Store keeps it up to date; remove it from Windows Settings → Apps.">Microsoft Store</span>${runAction(entry)}<button class="mini-action" ${settingsAttr}>Windows Settings</button>`;
}
function findInstalledCatalogEntry(app) {
  const normalized = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const packageId = String(app.installId || '').toLowerCase();
  const appName = normalized(app.name);
  const otherNames = (Array.isArray(app.matchNames) ? app.matchNames : []).map(normalized).filter(Boolean);
  return state.installed.find((entry) => {
    const installedName = normalized(entry.name);
    return Boolean(
      entry.catalogId === app.id
      || (packageId && String(entry.id || '').toLowerCase() === packageId)
      || installedName === appName
      || otherNames.includes(installedName)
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
  if (verb === 'uninstall' && packageRow?.broken && packageRow.registryPath) { doRegistryUninstall(packageRow.registryPath); return; }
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
  if (IS_LINUX) {
    const name = packageRow?.name || packageId;
    const isFlatpak = String(packageId).startsWith('flatpak:'); const isSystem = packageId === 'system:upgrade';
    body = isSystem ? 'OpenCrate will refresh package lists and install every available system update with your package manager. Your password is needed once. Restart afterwards if the kernel or graphics driver was updated.'
      : verb === 'repair' ? `OpenCrate will reinstall ${name}${isFlatpak ? ' from Flathub' : ' with your package manager (asks for your password)'}. Your settings are kept.`
        : verb === 'uninstall' ? `OpenCrate will remove ${name}${isFlatpak ? ' with Flatpak' : ' with your package manager (asks for your password). If other packages depend on it, OpenCrate stops instead of removing them too'}. Your personal settings stay; OpenCrate can look for leftovers afterwards.`
          : `OpenCrate will update ${name}${isFlatpak ? ' from Flathub' : ' with your package manager (asks for your password)'}.`;
  } else if (verb === 'repair') {
    body = `OpenCrate will first ask WinGet to run the publisher's repair operation${chosenVersion ? ` for version ${chosenVersion}` : ''}. If that fails, OpenCrate will verify that the exact same version is still available, then attempt a forced reinstall that re-downloads the installer and can restore missing program files and the registered uninstaller. It will not silently switch to the latest version. Some packages do not support repair or may not publish the selected version anymore.${packageRow?.installationPathMissing ? '\n\nThe recorded installation folder is missing. Repair may restore it; if the publisher installer uses a different default location, it may not restore the original custom folder.' : ''}${folderMappingAmbiguous ? '\n\nSeveral installed versions are present, so OpenCrate will not guess which saved folder belongs to the selected version. If recovery is needed, the publisher installer will choose its own destination.' : ''}`;
  } else if (verb === 'uninstall') {
    body = allVersions
      ? `WinGet will attempt to uninstall ALL installed versions of ${packageRow?.name || packageId}. OpenCrate will rescan afterwards and attempt exact-version cleanup if WinGet leaves side-by-side entries behind. Any versions still detected will remain visible and will not be marked as uninstalled. Application data, preferences and shared components may remain.`
      : `WinGet will launch the registered uninstaller for ${packageRow?.name || packageId}${chosenVersion ? ` version ${chosenVersion}` : ''} in interactive mode. Review the publisher's uninstaller before confirming. Application data, preferences or shared components may remain, depending on the package.`;
  } else {
    body = `WinGet will start the publisher's update in interactive mode.\n\n${RESTART_NOTICE}`;
  }
  const accepted = verb === 'update' && (state.settings.acceptUpdateRestartRisk || (IS_LINUX && String(packageId).startsWith('flatpak:')))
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
      displayName: packageRow?.name || sourceApp?.name || packageId,
      publisher: packageRow?.publisher || sourceApp?.publisher || '',
      registryPath: packageRow?.registryPath || null,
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
    if (verb === 'uninstall' && !result.ok && !result.cancelled && packageRow?.registryPath && state.installed.some((x) => x.registryPath === packageRow.registryPath)) state.offerForceFor = { item: packageRow, result };
    if (verb === 'uninstall' && result.ok) state.offerLeftoversFor = { packageId, name: packageRow?.name || sourceApp?.name || packageId, publisher: packageRow?.publisher || sourceApp?.publisher || '', catalogId: sourceApp?.id || catalogId || null, installLocation: packageRow?.installLocation || null };
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); } }
  if (state.offerLeftoversFor) { const info = state.offerLeftoversFor; state.offerLeftoversFor = null; offerLeftovers(info); }
  if (state.offerForceFor) { const f = state.offerForceFor; state.offerForceFor = null; offerForceRemove(f.item, f.result); }
}

// Repair / Update / Remove buttons on cards of apps that are already installed.
function runInstalledCardAction(appId, action) {
  const entry = installedEntryFor(appId);
  if (!entry) { notify('This app is no longer detected. Scan installed apps again.', 'warning'); return; }
  if (action === 'settings') { api.openAppsSettings().then((r) => { if (!r?.ok) notify(r?.message || 'Could not open Windows Apps settings.', 'error'); }); return; }
  if (action === 'remove' && entry.broken && entry.registryPath) { doRegistryUninstall(entry.registryPath); return; }
  if (entry.id && ['update', 'repair', 'remove'].includes(action)) { doPackageAction(action === 'remove' ? 'uninstall' : action, entry.id, appId); return; }
  if (action === 'remove' && entry.registryPath && entry.canUninstall) { doRegistryUninstall(entry.registryPath); return; }
  notify(L('Use Windows Settings to change or remove this app.', 'This app is not managed by a package manager OpenCrate knows.'), 'info');
}
// Buttons on installed-program cards (and Revert on catalog cards).
function handleInventoryButton(e) {
  const u = e.target.closest('[data-update-package]'); const r = e.target.closest('[data-repair-package]'); const x = e.target.closest('[data-uninstall-package]'); const v = e.target.closest('[data-revert-package]'); const registryUninstall = e.target.closest('[data-uninstall-registry]'); const openSettings = e.target.closest('[data-open-app-settings]');
  if (handleCareButton(e)) return true;
  const launch = e.target.closest('[data-launch-app]'); const whyBack = e.target.closest('[data-why-back]');
  if (launch) { launchInstalledApp(launch.dataset.launchApp); return true; }
  const ign = e.target.closest('[data-broken-ignore], [data-broken-unignore]');
  if (ign) { setBrokenIgnored(ign.dataset.brokenIgnore || ign.dataset.brokenUnignore, Boolean(ign.dataset.brokenIgnore)); return true; }
  if (whyBack) { const key = whyBack.dataset.whyBack; showReinstallers(state.installed.find((en) => en.registryPath === key || en.name === key)); return true; }
  if (!(u || r || x || v || registryUninstall || openSettings)) return false;
  if (registryUninstall) doRegistryUninstall(registryUninstall.dataset.uninstallRegistry);
  else if (openSettings) api.openAppsSettings().then((result) => { if (!result?.ok) notify(result?.message || 'Could not open Windows Apps settings.', 'error'); });
  else if (u) doPackageAction('update', u.dataset.updatePackage);
  else if (r) doPackageAction('repair', r.dataset.repairPackage);
  else if (x) doPackageAction('uninstall', x.dataset.uninstallPackage);
  else if (v) rollbackPackage(v.dataset.revertPackage, v.dataset.revertVersion || null);
  return true;
}
function safeUiVersion(value) {
  const version = String(value || '').trim();
  return Boolean(version && version.toLowerCase() !== 'unknown' && !/[\s\r\n]/.test(version) && version.length <= 80);
}

async function doRegistryUninstall(registryPath) {
  if (state.operationId) { notify('Another package operation is already running. Wait for it to finish first.', 'warning'); return; }
  const item = state.installed.find((entry) => entry.registryPath === registryPath);
  if (!item) { notify('This app is no longer detected. Scan installed apps again.', 'warning'); return; }
  if (item.broken) { removeBrokenEntries([item]); return; }
  if (!item.canUninstall) { notify('A safe registered uninstaller is no longer available. Use Windows Settings instead.', 'warning'); return; }
  const extra = item.usesQuietUninstaller ? '\n\nOnly a quiet uninstaller is registered, so the publisher may remove the app without showing its normal wizard.' : '';
  const accepted = await askModal({
    title: `Uninstall ${item.name}?`,
    body: `OpenCrate will launch the registered uninstaller for ${item.name}. It may open behind OpenCrate — follow it to finish. If the app is still listed afterwards, OpenCrate offers to clear the leftover entry.${extra}`,
    confirmText: 'Launch uninstaller',
    icon: '−'
  });
  if (!accepted) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
  openInstallDrawer(`Uninstalling ${item.name}`, { kicker: 'UNINSTALL OUTPUT', status: 'Starting the uninstaller…' }); setBusy(true); updateQueueProgress(0, 1);
  let result;
  try {
    try { result = await api.uninstallRegistryApp({ registryPath, operationId: state.operationId }); }
    catch (error) { result = { ok: false, message: `Could not launch the registered uninstaller: ${error.message || 'Unknown error.'}` }; }
    appendOutput(result.output || result.message || '');
    updateQueueProgress(1, 1);
    $('#drawer-status').textContent = result.message || (result.ok ? 'Uninstall completed.' : 'Uninstall failed.');
    notify(result.message || (result.ok ? `${item.name} removed.` : `Could not uninstall ${item.name}.`), result.ok ? 'success' : (result.cancelled || result.stillListed ? 'warning' : 'error'));
    await refreshAfterChange();
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); } }
  if (result.cancelled) return;
  if (result.ok) { offerLeftovers({ packageId: item.name, name: item.name, publisher: item.publisher || '', installLocation: item.installLocation || null }); return; }
  if (result.quirkBlocked) {
    const show = await askModal({ title: `${item.name} is protected by its publisher`, body: result.message, confirmText: 'What puts it back?', cancelText: 'Close', icon: 'ⓘ' });
    if (show) showReinstallers(item);
    return;
  }
  if (result.broken || result.stillListed) { offerForceRemove(item, result); return; }
  const openSettings = await askModal({ title: `Could not uninstall ${item.name}`, body: `${result.message || 'The registered uninstaller did not complete.'}\n\nYou can open Windows Installed Apps and try the publisher's uninstall option there.`, confirmText: 'Open Windows Settings', icon: '⚠' });
  if (openSettings) await api.openAppsSettings();
}

// ---- Broken "installed" entries (1.5.8) ----
async function offerForceRemove(item, result = {}) {
  const fresh = state.installed.find((x) => x.registryPath === item.registryPath);
  if (!fresh) return; // gone after all
  const ok = await askModal({
    title: `${item.name} is still listed`,
    body: `${result.message || 'The uninstaller did not remove it.'}\n\nIf you cancelled the uninstaller on purpose, choose Keep.\n\nOtherwise OpenCrate can remove the leftover entry from the installed-apps list (and, for Windows Installer programs, Windows Installer's record of it). Every key is saved to a .reg backup first. Afterwards you can look for leftover files.`,
    confirmText: 'Remove the entry', cancelText: 'Keep', confirmDanger: true, icon: '🧹'
  });
  if (ok) removeBrokenEntries([fresh], { confirmed: true });
}
async function removeBrokenEntries(items, { confirmed = false } = {}) {
  items = items.filter((x) => x?.registryPath);
  if (!items.length) return;
  if (!confirmed) {
    const single = items.length === 1 ? items[0] : null;
    const ok = await askModal({
      title: single ? `Remove broken entry: ${single.name}?` : `Remove ${items.length} broken entries?`,
      body: `${single ? `${single.brokenReason || 'Its uninstaller is gone.'}\n\n` : `${items.slice(0, 8).map((x) => `• ${x.name}`).join('\n')}${items.length > 8 ? '\n…' : ''}\n\nThese programs are listed by Windows, but their uninstallers are gone, so Windows cannot remove them.\n\n`}OpenCrate will remove ${single ? 'the entry' : 'these entries'} from the installed-apps list, plus any matching Windows Installer record. Every registry key is saved to a .reg backup first. Program files are not touched — you can look for leftover files afterwards.${items.some((x) => /^HKEY_LOCAL_MACHINE|HKLM/i.test(x.registryPath.replace(/^.*?::/, ''))) ? '\n\nWindows will ask once for administrator approval.' : ''}`,
      confirmText: single ? 'Remove entry' : `Remove ${items.length} entries`, confirmDanger: true, icon: '🧹'
    });
    if (!ok) return;
  }
  let r;
  try { r = await api.forceRemoveInstalled({ registryPaths: items.map((x) => x.registryPath) }); }
  catch (error) { r = { ok: false, message: error.message }; }
  notify(r?.message || 'Done.', r?.ok ? (r.failed ? 'warning' : 'success') : 'error');
  if (r?.ok) {
    await scanInstalled({ force: true }).catch(() => {});
    const done = (r.results || []).filter((x) => x.ok);
    if (done.length === 1) { const it = items.find((x) => x.registryPath === done[0].registryPath); if (it) offerLeftovers({ packageId: it.name, name: it.name, publisher: it.publisher || '', installLocation: it.installLocation || null }); }
  }
}
function updateBrokenButton() {
  const btn = $('#fix-broken'); if (!btn) return;
  const n = (state.installed || []).filter((x) => x.broken && x.registryPath).length;
  const ignored = (state.installed || []).filter((x) => x.brokenIgnored && x.registryPath).length;
  btn.classList.toggle('hidden', !n && !ignored);
  btn.textContent = `Fix broken entries (${n})`;
  if (!$('#broken-dialog').classList.contains('hidden')) renderBrokenDialog();
}
// Choose which broken entries to clear; mark false positives as "not broken" (and undo that).
function openBrokenDialog() {
  state.brokenPick = new Set((state.installed || []).filter((x) => x.broken && x.registryPath).map((x) => x.registryPath));
  $('#broken-dialog').classList.remove('hidden');
  renderBrokenDialog();
}
function renderBrokenDialog() {
  const broken = (state.installed || []).filter((x) => x.broken && x.registryPath);
  const ignored = (state.installed || []).filter((x) => x.brokenIgnored && x.registryPath);
  const pick = state.brokenPick || new Set();
  for (const p of [...pick]) if (!broken.some((x) => x.registryPath === p)) pick.delete(p);
  $('#broken-lead').textContent = broken.length
    ? `${broken.length} program(s) are listed by Windows, but their uninstallers are gone. Untick anything you want to keep, or mark it as not broken if OpenCrate got it wrong.`
    : 'No broken entries right now.';
  const row = (x, ign) => `<div class="leftover-row broken-row${!ign && pick.has(x.registryPath) ? ' selected' : ''}${ign ? ' is-ignored' : ''}">${ign ? '<span></span>' : `<input type="checkbox" data-broken-pick="${escapeHtml(x.registryPath)}" ${pick.has(x.registryPath) ? 'checked' : ''} aria-label="${escapeHtml(x.name)}">`}<span class="leftover-kind">${ign ? '✓' : '🧩'}</span><span class="leftover-copy"><strong>${escapeHtml(x.name)}</strong><small>${escapeHtml([x.version && x.version !== 'Unknown' ? x.version : '', x.publisher || '', x.brokenReason || ''].filter(Boolean).join(' · '))}</small></span>${ign ? `<button type="button" class="mini-action" data-broken-unignore="${escapeHtml(x.registryPath)}">Undo</button>` : `<button type="button" class="mini-action" data-broken-ignore="${escapeHtml(x.registryPath)}" title="OpenCrate got this one wrong — keep it and stop flagging it">Not broken</button>`}</div>`;
  $('#broken-list').innerHTML = broken.map((x) => row(x, false)).join('') || '<div class="broken-empty">Nothing to fix.</div>';
  $('#broken-ignored-wrap').classList.toggle('hidden', !ignored.length);
  $('#broken-ignored-title').textContent = `Marked as not broken (${ignored.length})`;
  $('#broken-ignored-list').innerHTML = ignored.map((x) => row(x, true)).join('');
  const n = pick.size;
  $('#broken-remove').disabled = !n;
  $('#broken-remove').textContent = n ? `Remove selected (${n})` : 'Remove selected';
}
async function setBrokenIgnored(registryPath, ignored) {
  if (!registryPath) return;
  let r;
  try { r = await api.setBrokenIgnored({ registryPath, ignored }); } catch (error) { r = { ok: false, message: error.message }; }
  if (!r?.ok) { notify(r?.message || 'Could not update this entry.', 'error'); return; }
  for (const x of state.installed || []) if (x.registryPath === registryPath) { x.broken = r.broken; x.brokenIgnored = r.brokenIgnored; }
  if (state.brokenPick) { if (r.broken) state.brokenPick.add(registryPath); else state.brokenPick.delete(registryPath); }
  notify(r.message, 'success');
  indexInstalledCatalog(); renderApps(); updateBrokenButton();
}
async function launchInstalledApp(launchKey) {
  try { const r = await api.launchInstalled({ launchKey }); notify(r?.message || (r?.ok ? 'Starting…' : 'Could not start the app.'), r?.ok ? 'success' : 'error'); }
  catch (error) { notify(error.message, 'error'); }
}
async function showReinstallers(entry) {
  if (!entry) return;
  $('#reinstall-dialog').classList.remove('hidden');
  $('#reinstall-title').textContent = `What puts ${entry.name} back?`;
  $('#reinstall-lead').textContent = 'Looking at services, scheduled tasks and start-up entries that mention this app or its publisher…';
  $('#reinstall-list').innerHTML = '<div class="leftovers-scanning"><span class="spinner"></span></div>';
  let r;
  try { r = await api.findReinstallers({ registryPath: entry.registryPath || null, name: entry.name, publisher: entry.publisher || '', installLocation: entry.installLocation || '' }); }
  catch (error) { r = { ok: false, message: error.message }; }
  const items = r?.items || [];
  const autodesk = /autodesk/i.test(`${entry.name} ${entry.publisher || ''}`);
  $('#reinstall-lead').textContent = !r?.ok ? (r?.message || 'The check could not run.')
    : items.length ? `${items.length} item(s) mention this app or its publisher. One of these usually reinstalls or re-registers it after a restart. Check them before disabling anything — turning off a service another program needs can break that program.${autodesk ? ' For Autodesk, Genuine Service and the licensing service come back as long as any Autodesk product is installed; remove those products first (Autodesk recommends their Uninstall Tool), then remove Genuine Service.' : ''}`
    : `Nothing on this PC mentions this app or its publisher. If it comes back, another program from a different publisher may bundle it.${autodesk ? ' For Autodesk, Genuine Service comes back as long as any Autodesk product is installed.' : ''}`;
  const icon = { service: '⚙', task: '⏱', startup: '🚀', other: '•' };
  const kind = { service: 'Service', task: 'Scheduled task', startup: 'Starts with Windows', other: '' };
  $('#reinstall-list').innerHTML = items.map((x) => `<div class="leftover-row"><span></span><span class="leftover-kind">${icon[x.kind]}</span><span class="leftover-copy"><strong>${escapeHtml(x.name)}</strong><small>${escapeHtml(kind[x.kind])}${x.state ? ` · ${escapeHtml(x.state)}` : ''}${x.detail ? ` · ${escapeHtml(x.detail)}` : ''}</small></span></div>`).join('');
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
async function rollbackPackage(packageId, version = null, { confirmed = false } = {}) {
  if (state.operationId) { notify('Another package operation is already running.', 'warning'); return; }
  const item = state.installed.find((x) => x.id?.toLowerCase() === packageId.toLowerCase());
  const target = version || item?.rollbackVersion;
  if (!item || !target) return;
  const accepted = confirmed || await askModal({
    title: `${version ? 'Install' : 'Revert'} ${item.name || packageId} ${target}?`,
    body: `${version ? `OpenCrate will install version ${target} in place of ${item.version || 'the current version'}.` : `OpenCrate recorded ${target} as a previously installed version.`} It will verify that WinGet still has that version, then attempt to reinstall it. Downgrades are not supported by every package; app data or settings may not be compatible with older releases. Save your work first.`,
    confirmText: `Install ${target}`, icon: '↶'
  });
  if (!accepted) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan(); openInstallDrawer(`Reverting ${item.name || packageId}`); setBusy(true);
  updateQueueProgress(0, 1);
  try {
    let result;
    try { result = await api.rollbackPackage({ packageId, version: version || undefined, operationId: state.operationId }); }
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
