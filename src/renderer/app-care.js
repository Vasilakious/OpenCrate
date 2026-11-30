'use strict';
// OpenCrate 1.6.3 — looking after installed apps: pins (stay on a version), "What's new" before
// an update, apps that have not been opened for months, and uninstalling several apps at once
// with one leftover scan afterwards.

const care = { pins: {}, usage: null, usageLoading: false, filter: 'all', bulk: false, picked: new Set() };
const MONTH = 30 * 24 * 60 * 60 * 1000;

async function loadPins() {
  try { const r = await api.getPins(); care.pins = r?.pins || {}; } catch { care.pins = {}; }
}
function pinFor(id) {
  if (!id) return null;
  const key = Object.keys(care.pins).find((k) => k.toLowerCase() === String(id).toLowerCase());
  return key ? care.pins[key] : null;
}
async function togglePin(packageId) {
  const entry = state.installed.find((x) => (x.id || '').toLowerCase() === String(packageId).toLowerCase());
  const pinned = !pinFor(packageId);
  if (pinned) {
    const ok = await askModal({ title: `Keep ${entry?.name || packageId} on this version?`, body: `OpenCrate will stop offering updates for ${entry?.name || packageId}${entry?.version && entry.version !== 'Unknown' ? ` and keep version ${entry.version}` : ''}, and auto-update groups and “Update all” will skip it. ${L('WinGet keeps the pin too, so “winget upgrade --all” skips it as well.', 'Your package manager keeps the pin too where it can (Flatpak mask, apt-mark hold, dnf versionlock, snap refresh --hold).')}\n\nSecurity fixes are skipped as well while it is pinned, so unpin it again when you can.`, confirmText: 'Pin this version', icon: '📌' });
    if (!ok) return;
  }
  const r = await api.setPin({ packageId, pinned, version: entry?.version && entry.version !== 'Unknown' ? entry.version : '', name: entry?.name || packageId }).catch((e) => ({ ok: false, message: e.message }));
  if (r?.pins) care.pins = r.pins;
  notify(r?.message || (r?.ok ? 'Saved.' : 'Could not change the pin.'), r?.ok ? 'success' : 'error');
  if (pinned) state.updateSelection.delete(String(packageId).toLowerCase());
  renderInstalled(); if (state.category !== 'installed') renderApps();
}

async function showReleaseNotes(packageId, version, name) {
  showModal({ title: `What’s new in ${name || packageId}${version ? ` ${version}` : ''}`, body: 'Reading the release notes…', confirmText: 'Close', icon: '✦' }, null);
  $('#modal-cancel').classList.add('hidden');
  const restore = () => $('#modal-cancel').classList.remove('hidden');
  $('#modal-confirm').addEventListener('click', restore, { once: true }); $('#modal-close').addEventListener('click', restore, { once: true });
  const r = await api.getReleaseNotes(packageId, version).catch((e) => ({ ok: false, message: e.message }));
  if ($('#modal-backdrop').classList.contains('hidden')) return;
  const body = $('#modal-body');
  if (!r?.ok) { body.textContent = r?.message || 'The release notes could not be read.'; return; }
  body.textContent = r.notes || r.message || 'The publisher did not include release notes for this version.';
  if (r.url) {
    const link = document.createElement('a'); link.href = r.url; link.dataset.externalLink = ''; link.className = 'release-notes-link'; link.textContent = 'Full release notes ↗';
    link.addEventListener('click', (e) => { e.preventDefault(); openLink(r.url); });
    body.append(document.createElement('br'), document.createElement('br'), link);
  }
}

// ---- Install another version (WinGet --version) ----
function versionAction(entry) {
  if (IS_LINUX || !entry?.id || entry.broken) return '';
  return `<button class="mini-action version-action" data-choose-version="${escapeHtml(entry.id)}" title="Install an older or a specific version">Versions…</button>`;
}
async function chooseVersion(packageId) {
  const entry = state.installed.find((x) => (x.id || '').toLowerCase() === String(packageId).toLowerCase());
  if (!entry) return;
  openSheet({ title: `${entry.name}: choose a version`, icon: '↶', body: '<div class="empty-panel">Asking WinGet which versions it has…</div>', actions: '<button class="button button-quiet" data-sheet-act="close">Cancel</button>' }, null);
  const r = await api.getAvailableVersions(entry.id).catch((e) => ({ ok: false, message: e.message }));
  if (!sheet) return;
  if (!r?.ok) { $('#sheet-body').innerHTML = `<div class="empty-panel">${escapeHtml(r?.message || 'WinGet did not answer.')}</div>`; return; }
  const current = String(entry.version || '');
  $('#sheet-body').innerHTML = `<p>Installed: <b>${escapeHtml(current || 'unknown')}</b>. Choose the version to install instead — useful when an update broke something. Pin it afterwards so it is not updated again straight away.</p><label class="group-field"><span>Version</span><select id="version-pick" class="settings-select">${r.versions.map((v) => `<option value="${escapeHtml(v)}"${v === current ? ' disabled' : ''}>${escapeHtml(v)}${v === current ? ' (installed)' : ''}</option>`).join('')}</select></label><label class="swap-remove"><input type="checkbox" id="version-pin" checked> Pin this version afterwards</label>`;
  const pick = $('#version-pick'); const firstFree = [...pick.options].find((o) => !o.disabled); if (firstFree) pick.value = firstFree.value;
  $('#sheet-actions').innerHTML = '<button class="button button-quiet" data-sheet-act="close">Cancel</button><button class="button button-primary" data-sheet-act="install">Install this version</button>';
  sheet.onAction = async (act) => {
    if (act !== 'install') return;
    const version = $('#version-pick').value; const pinAfter = $('#version-pin').checked;
    closeSheet();
    await rollbackPackage(entry.id, version, { confirmed: true });
    if (pinAfter) {
      const after = state.installed.find((x) => (x.id || '').toLowerCase() === entry.id.toLowerCase());
      if (after) { const p = await api.setPin({ packageId: entry.id, pinned: true, version: after.version || version, name: entry.name }).catch(() => null); if (p?.pins) care.pins = p.pins; renderInstalled(); }
    }
  };
}

// ---- Unused apps ----
async function loadUsage(force = false) {
  if (care.usageLoading || (care.usage && !force)) return care.usage;
  care.usageLoading = true;
  try { care.usage = await api.getAppUsage(); } catch { care.usage = { ok: false, supported: false, items: [] }; }
  finally { care.usageLoading = false; }
  return care.usage;
}
/** When the entry was last opened, if OpenCrate can tell; null when unknown. */
function lastOpened(entry) {
  const u = care.usage; if (!u?.supported || !entry) return null;
  let best = null;
  if (IS_LINUX) {
    const ids = [entry.flatpakId && `${entry.flatpakId}.desktop`, entry.desktopId, entry.id?.startsWith('snap:') && `${entry.id.slice(5)}_${entry.id.slice(5)}.desktop`].filter(Boolean);
    for (const it of u.items) if (ids.includes(it.desktopId) && it.lastRun) best = Math.max(best || 0, it.lastRun);
  } else {
    const dir = String(entry.installLocation || '').toLowerCase().replace(/[\\/]+$/, '');
    if (dir.length < 6) return null;
    for (const it of u.items) if (it.lastRun && it.path.toLowerCase().startsWith(`${dir}\\`)) best = Math.max(best || 0, it.lastRun);
  }
  return best;
}
function isUnused(entry) {
  const last = lastOpened(entry);
  return Boolean(last && Date.now() - last > (care.usage?.unusedDays || 180) * 24 * 60 * 60 * 1000);
}
function unusedCount() { return state.installed.filter((e) => isUnused(e)).length; }
async function toggleUnusedFilter() {
  if (care.filter === 'unused') { care.filter = 'all'; syncCareToolbar(); renderInstalled(); return; }
  const btn = $('#unused-filter'); if (btn) btn.disabled = true;
  const u = await loadUsage();
  if (btn) btn.disabled = false;
  if (!u?.supported) { notify(u?.message || L('Windows did not share app usage on this PC.', 'App usage is recorded by GNOME; other desktops do not keep it.'), 'info'); return; }
  care.filter = 'unused'; syncCareToolbar(); renderInstalled();
  const n = unusedCount();
  notify(n ? `${n} app(s) have not been opened for six months or more.` : 'Every app OpenCrate can track was opened in the last six months.', 'info');
}

// ---- Card and row additions ----
function careBadges(entry) {
  if (!entry) return '';
  const pin = pinFor(entry.id);
  const last = care.usage?.supported ? lastOpened(entry) : null;
  const months = last ? Math.floor((Date.now() - last) / MONTH) : 0;
  return `${pin ? `<span class="pin-badge" title="Updates are paused for this app">📌 Pinned${pin.version ? ` · ${escapeHtml(pin.version)}` : ''}</span>` : ''}${last && isUnused(entry) ? `<span class="unused-badge" title="Last opened ${escapeHtml(new Date(last).toLocaleDateString())}">Not opened for ${months} months</span>` : ''}`;
}
function pinAction(entry) {
  if (!entry?.id || entry.broken || entry.id === 'system:upgrade') return '';
  const pinned = Boolean(pinFor(entry.id));
  return `<button type="button" class="mini-action icon-action pin-action${pinned ? ' is-pinned' : ''}" data-pin-package="${escapeHtml(entry.id)}" title="${pinned ? 'Unpin: offer updates again' : 'Pin: stay on this version'}" aria-label="${pinned ? 'Unpin' : 'Pin to this version'}" aria-pressed="${pinned}">📌</button>`;
}
function bulkCanPick(entry) { return Boolean(entry && ((entry.id && !entry.broken && entry.id !== 'system:upgrade') || (entry.registryPath && entry.canUninstall))); }
function bulkKey(entry) { return entry.id ? `id:${entry.id}` : `reg:${entry.registryPath}`; }
function bulkPick(entry) {
  if (!care.bulk || state.category !== 'installed' || !bulkCanPick(entry)) return '';
  const key = bulkKey(entry); const on = care.picked.has(key);
  return `<label class="bulk-pick" title="Select for uninstalling"><input type="checkbox" data-bulk-pick="${escapeHtml(key)}" ${on ? 'checked' : ''} aria-label="Select ${escapeHtml(entry.name || '')}"></label>`;
}
function updateRowExtras(item) {
  const pin = pinFor(item.id);
  return `<button class="mini-action" data-release-notes="${escapeHtml(item.id)}" data-release-version="${escapeHtml(item.available || '')}" data-release-name="${escapeHtml(item.name || item.id)}">What’s new</button>${pin ? '<span class="pin-badge">📌 Pinned</span>' : ''}${pinAction({ id: item.id })}`;
}

function syncCareToolbar() {
  const unused = $('#unused-filter');
  if (unused) { unused.classList.toggle('active', care.filter === 'unused'); unused.setAttribute('aria-pressed', String(care.filter === 'unused')); unused.textContent = care.filter === 'unused' ? 'Show all apps' : 'Unused apps'; }
  const toggle = $('#bulk-toggle');
  if (toggle) { toggle.textContent = care.bulk ? 'Done selecting' : 'Select several…'; toggle.setAttribute('aria-pressed', String(care.bulk)); }
  const run = $('#bulk-uninstall');
  if (run) { run.classList.toggle('hidden', !care.bulk); run.disabled = !care.picked.size || Boolean(state.operationId); run.textContent = care.picked.size ? `Uninstall selected (${care.picked.size})` : 'Uninstall selected'; }
  $('#apps-grid')?.classList.toggle('bulk-mode', care.bulk && state.category === 'installed');
}
function setBulkMode(on) { care.bulk = Boolean(on); if (!care.bulk) care.picked.clear(); syncCareToolbar(); renderInstalled(); }

function handleCareButton(e) {
  const ver = e.target.closest('[data-choose-version]');
  if (ver) { chooseVersion(ver.dataset.chooseVersion); return true; }
  const pin = e.target.closest('[data-pin-package]');
  if (pin) { togglePin(pin.dataset.pinPackage); return true; }
  const notes = e.target.closest('[data-release-notes]');
  if (notes) { showReleaseNotes(notes.dataset.releaseNotes, notes.dataset.releaseVersion, notes.dataset.releaseName); return true; }
  const pick = e.target.closest('[data-bulk-pick]');
  if (pick) {
    if (pick.checked) care.picked.add(pick.dataset.bulkPick); else care.picked.delete(pick.dataset.bulkPick);
    pick.closest('.app-card')?.classList.toggle('bulk-picked', pick.checked);
    syncCareToolbar(); return true;
  }
  if (e.target.closest('.bulk-pick')) return true;
  return false;
}

async function uninstallPicked() {
  if (state.operationId) { notify('Another package operation is already running.', 'warning'); return; }
  const entries = [...care.picked].map((key) => state.installed.find((x) => bulkKey(x) === key)).filter(Boolean);
  if (!entries.length) return;
  const list = entries.map((x) => `• ${x.name}${x.version && x.version !== 'Unknown' ? ` ${x.version}` : ''}`).join('\n');
  const ok = await askModal({
    title: `Uninstall ${entries.length} app(s)?`,
    body: `${list}\n\n${L('Each publisher’s uninstaller runs in turn; some show their own window and ask to confirm. ', 'Your password is asked once for system packages. ')}When they are done, OpenCrate looks for leftovers of all of them in one scan, and you choose what to remove.`,
    confirmText: `Uninstall ${entries.length} app(s)`, confirmDanger: true, icon: '−'
  });
  if (!ok) return;
  state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan(); syncCareToolbar();
  openInstallDrawer(`Uninstalling ${entries.length} app(s)`, { unit: 'apps processed' }); setBusy(true);
  const removed = []; let failed = 0; let done = 0;
  updateQueueProgress(0, entries.length);
  try {
    for (const entry of entries) {
      if (state.cancelRequested) break;
      $('#drawer-status').textContent = `Uninstalling ${entry.name}…`;
      appendOutput(`\n▶ ${entry.name}\n`);
      let r;
      try {
        r = entry.id
          ? await api.packageAction({ action: 'uninstall', packageId: entry.id, catalogId: entry.catalogId || null, source: entry.source || null, version: safeUiVersion(entry.version) ? entry.version : null, installLocation: entry.installLocation || null, useRecordedInstallPath: true, allVersions: false, displayName: entry.name, publisher: entry.publisher || '', registryPath: entry.registryPath || null, operationId: state.operationId })
          : await api.uninstallRegistryApp({ registryPath: entry.registryPath, operationId: state.operationId });
      } catch (error) { r = { ok: false, message: error.message }; }
      appendOutput(`${r?.output || r?.message || ''}\n`);
      if (r?.ok) removed.push({ packageId: entry.id || entry.registryPath, name: entry.name, publisher: entry.publisher || '', catalogId: entry.catalogId || null, installLocation: entry.installLocation || null });
      else failed++;
      done++; updateQueueProgress(done, entries.length);
    }
    $('#drawer-status').textContent = `${removed.length} removed · ${failed} failed${state.cancelRequested ? ' · cancelled' : ''}`;
    care.picked.clear(); care.bulk = false;
    await refreshAfterChange();
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); syncCareToolbar(); } }
  notify(`${removed.length} app(s) removed${failed ? ` · ${failed} failed` : ''}.`, failed ? 'warning' : 'success');
  if (removed.length) scanLeftoversForMany(removed);
}

async function scanLeftoversForMany(apps) {
  const names = apps.map((a) => a.name);
  state.leftovers = { info: { name: names.join(', ') }, items: [], selected: new Set(), token: null, busy: true };
  $('#leftovers-dialog').classList.remove('hidden'); $('#leftovers-pick').classList.add('hidden');
  $('#leftovers-title').textContent = apps.length === 1 ? `Leftovers of ${names[0]}` : `Leftovers of ${apps.length} removed apps`;
  $('#leftovers-lead').textContent = L('Looking in AppData, ProgramData, Program Files and the registry…', 'Looking in your home folder…');
  $('#leftovers-list').innerHTML = '<div class="leftovers-scanning"><span class="spinner"></span></div>'; $('#leftovers-remove').disabled = true;
  try {
    const r = await api.scanLeftoversMany(apps);
    if (!r?.ok) { $('#leftovers-lead').textContent = r?.message || 'The scan could not run.'; $('#leftovers-list').innerHTML = ''; return; }
    state.leftovers.items = r.items; state.leftovers.token = r.token;
    state.leftovers.selected = new Set(r.items.filter((x) => !x.admin).map((x) => x.id));
    $('#leftovers-lead').textContent = r.items.length ? `${r.items.length} item(s) found for ${apps.length} app(s). Review them, untick anything you want to keep, then remove.` : 'Nothing was left behind. 🎉';
  } catch (error) { $('#leftovers-lead').textContent = error.message; }
  finally { if (state.leftovers) state.leftovers.busy = false; renderLeftovers(); }
}

function wireAppCare() {
  $('#unused-filter')?.addEventListener('click', toggleUnusedFilter);
  $('#bulk-toggle')?.addEventListener('click', () => setBulkMode(!care.bulk));
  $('#bulk-uninstall')?.addEventListener('click', uninstallPicked);
  $('#apps-grid').addEventListener('change', (e) => { if (e.target.closest('[data-bulk-pick]')) handleCareButton(e); });
  loadPins().then(() => { if (state.category === 'installed') renderInstalled(); });
}
