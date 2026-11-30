'use strict';
// OpenCrate 1.6.3 — Gaming mode, alerts, the battery report (with the charge limit on Windows),
// shareable collections and the command-line setting.

// ---------------------------------------------------------------- Gaming mode
let gaming = { active: false, steps: [] };
function renderGaming() {
  const toggle = $('#gaming-toggle'); if (toggle) toggle.checked = gaming.active;
  $('#gaming-card')?.classList.toggle('active', gaming.active);
  $('#gaming-pill')?.classList.toggle('hidden', !gaming.active);
  const list = $('#gaming-steps');
  if (list) {
    list.classList.toggle('hidden', !gaming.active || !gaming.steps.length);
    list.innerHTML = gaming.steps.map((s) => `<li class="${s.ok ? 'ok' : 'off'}"><span aria-hidden="true">${s.ok ? '✓' : '–'}</span>${escapeHtml(s.label)}${s.app && appById(s.app) && !installedEntryFor(s.app) ? ` <button type="button" class="link-button" data-add="${escapeHtml(s.app)}">Add to plan</button>` : ''}</li>`).join('');
  }
}
async function setGaming(on) {
  const toggle = $('#gaming-toggle'); if (toggle) toggle.disabled = true;
  try {
    const r = await api.setGamingMode(on);
    gaming = { active: Boolean(r?.active), steps: r?.steps || [] };
    notify(gaming.active ? 'Gaming mode is on. Have fun!' : 'Gaming mode is off. Your usual settings are back.', 'success');
  } catch (error) { notify(`Gaming mode could not change: ${error.message}`, 'error'); }
  finally { if (toggle) toggle.disabled = false; renderGaming(); }
}

// ---------------------------------------------------------------- Alerts
async function loadAlerts() {
  const r = await api.getAlerts().catch(() => null); if (!r?.ok || !r.settings) return;
  $('#alerts-toggle').checked = r.settings.enabled;
  $('#alert-cpu').value = r.settings.cpuTemp; $('#alert-disk').value = r.settings.diskPct;
  ['#alert-cpu', '#alert-disk', '#alerts-check'].forEach((s) => { $(s).disabled = !r.settings.enabled && s !== '#alerts-check'; });
  const last = r.log?.[0];
  $('#alerts-last').textContent = last ? `Last alert: ${last.title} (${relativeTime(last.at)}).` : 'No alerts so far.';
}
async function saveAlerts() {
  const payload = { enabled: $('#alerts-toggle').checked, cpuTemp: $('#alert-cpu').value, diskPct: $('#alert-disk').value };
  const r = await api.setAlerts(payload).catch((e) => ({ ok: false, message: e.message }));
  if (!r?.ok) { notify(r?.message || 'Could not save the alert settings.', 'error'); return; }
  notify(r.settings.enabled ? `Alerts on: processor over ${r.settings.cpuTemp} °C, drives over ${r.settings.diskPct}% full.` : 'Alerts turned off.', 'success');
  loadAlerts();
}
async function checkAlertsNow() {
  const button = $('#alerts-check'); button.disabled = true;
  try {
    const r = await api.checkAlerts();
    const temp = Number.isFinite(r?.reading?.cpu) ? `Processor ${Math.round(r.reading.cpu)} °C` : 'Processor temperature not available';
    const disks = (r?.reading?.disks || []).map((d) => `${d.path} ${Math.round(d.usedPct)}% full`).join(', ');
    notify(r?.fired?.length ? `${r.fired.length} alert(s): ${r.fired.map((f) => f.title).join('; ')}.` : `All fine. ${temp}${disks ? ` · ${disks}` : ''}.`, r?.fired?.length ? 'warning' : 'success');
    loadAlerts();
  } finally { button.disabled = false; }
}
function openMonitorFromAlert(info) {
  if (String(info?.key || '').startsWith('disk')) { if (setView('debloat')) setTuneupTab('cleanup'); return; }
  if (setView('debloat')) setTuneupTab('monitor');
}

// ---------------------------------------------------------------- Battery report
let battery = { loaded: false, loading: false };
function syncBatterySection(specs) {
  const has = Boolean(specs?.batteries?.length);
  $('#monitor-battery')?.classList.toggle('hidden', !has);
}
function batteryTrendSvg(history) {
  const pts = (history || []).filter((h) => Number.isFinite(h.health));
  if (pts.length < 2) return '';
  const W = 520; const H = 120; const P = 22;
  const min = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.health)) / 10) * 10 - 5); const max = Math.min(110, Math.max(100, Math.ceil(Math.max(...pts.map((p) => p.health)))));
  const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = (v) => H - P - ((v - min) * (H - 2 * P)) / (max - min || 1);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.health).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${H - P} L${P},${H - P} Z`;
  const first = pts[0]; const last = pts[pts.length - 1];
  return `<svg class="battery-trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Battery capacity from ${escapeHtml(first.date)} to ${escapeHtml(last.date)}: ${first.health}% to ${last.health}%"><line x1="${P}" x2="${W - P}" y1="${y(100).toFixed(1)}" y2="${y(100).toFixed(1)}" class="battery-trend-ref"/><path d="${area}" class="battery-trend-area"/><path d="${line}" class="battery-trend-line"/><circle cx="${x(pts.length - 1).toFixed(1)}" cy="${y(last.health).toFixed(1)}" r="3.5" class="battery-trend-dot"/><text x="${P}" y="${H - 5}" class="battery-trend-label">${escapeHtml(first.date)}</text><text x="${W - P}" y="${H - 5}" text-anchor="end" class="battery-trend-label">${escapeHtml(last.date)}</text><text x="${W - P}" y="${Math.max(12, y(last.health) - 8).toFixed(1)}" text-anchor="end" class="battery-trend-value">${last.health}%</text></svg>`;
}
function healthWord(h) { return h >= 80 ? 'Good' : h >= 60 ? 'Worn' : 'Weak — consider a replacement'; }
async function loadBattery(force = false) {
  if (battery.loading || (battery.loaded && !force)) return;
  battery.loading = true;
  const host = $('#battery-body');
  try {
    const [r, limit] = await Promise.all([api.getBatteryReport(), IS_LINUX ? Promise.resolve(null) : api.getChargeLimit().catch(() => null)]);
    battery.loaded = true;
    if (!r?.ok) { host.innerHTML = `<div class="empty-panel">${escapeHtml(r?.message || 'The battery report could not be read.')}</div>`; return; }
    if (!r.present) { host.innerHTML = '<div class="empty-panel">No battery found.</div>'; return; }
    const cards = r.batteries.map((b) => `<div class="battery-card"><div class="battery-gauge" data-pct="${Number(b.health) || 0}"><i></i></div><div class="battery-copy"><strong>${Number.isFinite(b.health) ? `${b.health}% of its original capacity` : 'Capacity unknown'}</strong><span>${joinParts([b.name, b.chemistry, Number.isFinite(b.health) ? healthWord(b.health) : '', b.cycles ? `${b.cycles} charge cycles` : '', b.fullMWh && b.designMWh ? `${Math.round(b.fullMWh / 1000 * 10) / 10} of ${Math.round(b.designMWh / 1000 * 10) / 10} Wh` : ''])}</span></div></div>`).join('');
    const trend = batteryTrendSvg(r.history);
    const trendNote = trend ? '' : `<p class="fine-print">${escapeHtml(r.source === 'sysfs' ? 'The trend appears after a few days: Linux keeps no battery history, so OpenCrate records one reading a day while it runs.' : 'Windows has not recorded enough history yet.')}</p>`;
    host.innerHTML = `${cards}${trend ? `<h4 class="battery-trend-title">Capacity over time</h4>${trend}` : ''}${trendNote}${r.note && trend ? `<p class="fine-print">${escapeHtml(r.note)}</p>` : ''}${renderChargeLimit(limit)}`;
    $$('#battery-body .battery-gauge[data-pct] i').forEach((el) => { el.style.setProperty('width', `${Math.min(100, Number(el.parentElement.dataset.pct) || 0)}%`); });
  } catch (error) { host.innerHTML = `<div class="empty-panel">${escapeHtml(error.message)}</div>`; }
  finally { battery.loading = false; }
}
function renderChargeLimit(limit) {
  if (IS_LINUX) return '<div class="charge-limit"><div><strong>Charge limit</strong><p>To make the battery last more years, Linux tune-up → Optional settings can stop charging at 80% on laptops that support it.</p></div></div>';
  if (!limit?.battery) return '';
  if (limit.method === 'cctk') {
    const cur = limit.current || 100;
    return `<div class="charge-limit"><div><strong>Charge limit</strong><p>Stopping at 80% makes the battery last more years when the laptop is mostly plugged in. OpenCrate sets it with Dell Command | Configure (asks for administrator approval). Undo any time with 100%.</p></div><div class="charge-limit-actions"><select id="charge-limit-select" class="settings-select" aria-label="Charge limit"><option value="80"${cur === 80 ? ' selected' : ''}>Stop at 80%</option><option value="60"${cur === 60 ? ' selected' : ''}>Stop at 60%</option><option value="100"${cur === 100 ? ' selected' : ''}>Charge to 100%</option></select><button class="button button-quiet" id="charge-limit-apply">Apply</button></div></div>`;
  }
  return `<div class="charge-limit"><div><strong>Charge limit · ${escapeHtml(limit.vendor)}</strong><p>Stopping at about 80% makes the battery last more years when the laptop is mostly plugged in. Windows has no common switch for it, so it lives in your laptop maker’s app: ${escapeHtml(limit.how)}</p></div></div>`;
}
async function applyChargeLimit() {
  const button = $('#charge-limit-apply'); const stop = $('#charge-limit-select').value;
  button.disabled = true;
  const r = await api.setChargeLimit(stop).catch((e) => ({ ok: false, message: e.message }));
  button.disabled = false;
  notify(r?.message || (r?.ok ? 'Saved.' : 'The charge limit could not be changed.'), r?.ok ? 'success' : (r?.declined ? 'warning' : 'error'));
}

// ---------------------------------------------------------------- Collections
let collections = [];
let collectionDialog = null;
async function loadCollections() {
  const r = await api.getCollections().catch(() => null);
  collections = r?.items || [];
  renderCollectionsInProfiles();
}
function renderCollectionsInProfiles() {
  const host = $('#profile-list'); if (!host) return;
  host.querySelector('.collections-block')?.remove();
  const block = document.createElement('div'); block.className = 'collections-block';
  block.innerHTML = `<div class="collections-label">YOUR COLLECTIONS</div>${collections.map((c) => `<button class="profile-button collection-button" data-collection="${escapeHtml(c.id)}"><span class="profile-swatch">❖</span><span>${escapeHtml(c.name)}</span><span class="profile-arrow">${c.apps.length}</span></button>`).join('')}<button class="profile-button collection-import" data-collection-import><span class="profile-swatch">⇣</span><span>Open a collection…</span></button>`;
  host.append(block);
}
function collectionAppsHtml(ids) {
  const apps = ids.map(appById).filter(Boolean);
  return `<div class="collection-apps">${apps.map((a) => `<span class="collection-chip${installedEntryFor(a.id) ? ' is-installed' : ''}" title="${installedEntryFor(a.id) ? 'Already installed' : ''}">${escapeHtml(a.name)}</span>`).join('')}</div>`;
}
function openCollectionDialog(mode, data = {}) {
  collectionDialog = { mode, ...data };
  const body = $('#collection-body'); const actions = $('#collection-actions');
  const btn = (act, label, cls = 'button-quiet') => `<button class="button ${cls}" data-collection-act="${act}">${label}</button>`;
  if (mode === 'save') {
    $('#collection-title').textContent = data.collection ? 'Edit collection' : 'Save as a collection';
    body.innerHTML = `<p>Keep this set of apps to install again later, or share it — for example “Streamer setup” or “Student laptop”. A collection only lists apps; it never contains installers or personal data.</p><label class="group-field"><span>Name</span><input id="collection-name" maxlength="60" placeholder="For example: Student laptop" value="${escapeHtml(data.collection?.name || '')}"></label><label class="group-field"><span>Description (optional)</span><input id="collection-desc" maxlength="200" placeholder="What it is for" value="${escapeHtml(data.collection?.description || '')}"></label>${collectionAppsHtml(data.apps)}`;
    actions.innerHTML = `${btn('cancel', 'Cancel')}${btn('save', 'Save collection', 'button-primary')}`;
  } else if (mode === 'view' || mode === 'incoming') {
    const c = data.collection;
    $('#collection-title').textContent = c.name;
    const missing = data.unknown?.length ? `<p class="fine-print">${data.unknown.length} app(s) in it are not in the ${IS_LINUX ? 'Linux' : 'Windows'} catalogue and were left out.</p>` : '';
    body.innerHTML = `${mode === 'incoming' ? '<p class="collection-from">Someone shared this collection with you. Nothing is installed until you choose.</p>' : ''}${c.description ? `<p>${escapeHtml(c.description)}</p>` : ''}<p class="section-sub">${c.apps.length} app(s)</p>${collectionAppsHtml(c.apps)}${missing}`;
    actions.innerHTML = mode === 'incoming'
      ? `${btn('cancel', 'Close')}${btn('keep', 'Save to my collections')}${btn('plan', 'Add to plan', 'button-primary')}`
      : `${btn('delete', 'Delete', 'button-danger')}${btn('edit', 'Rename')}${btn('export', 'Save file…')}${btn('share', 'Copy link')}${btn('plan', 'Add to plan', 'button-primary')}`;
  } else if (mode === 'import') {
    $('#collection-title').textContent = 'Open a collection';
    body.innerHTML = `<p>Paste a collection link someone sent you (it starts with <code data-no-translate>opencrate://</code>), a web address of a Crate file, or open a Crate file from this PC.</p><label class="group-field"><span>Link</span><input id="collection-link" placeholder="opencrate://collection?d=…" autocomplete="off"></label>`;
    actions.innerHTML = `${btn('file', 'Open file…')}${btn('link', 'Open link', 'button-primary')}`;
  }
  $('#collection-backdrop').classList.remove('hidden');
  window.setTimeout(() => ($('#collection-name') || $('#collection-link'))?.focus(), 30);
}
function closeCollectionDialog() { collectionDialog = null; $('#collection-backdrop').classList.add('hidden'); }
function addCollectionToPlan(c) {
  if (isPlanLocked()) { notify('Finish the current package operation before changing the installation plan.', 'warning'); return; }
  const fresh = c.apps.filter((id) => appById(id) && !installedEntryFor(id) && !isWebsiteOnly(appById(id)));
  const already = c.apps.length - fresh.length;
  state.plan = [...new Set([...state.plan, ...fresh])];
  renderPlan(); renderApps();
  notify(`${c.name}: ${fresh.length} app(s) added to your plan${already ? ` · ${already} already installed or website-only` : ''}.`, 'success');
}
async function onCollectionAction(act) {
  const d = collectionDialog; if (!d) return;
  if (act === 'cancel') { closeCollectionDialog(); return; }
  if (act === 'save') {
    const name = $('#collection-name').value.trim();
    if (!name) { $('#collection-name').focus(); notify('Give the collection a name.', 'warning'); return; }
    const r = await api.saveCollection({ id: d.collection?.id, name, description: $('#collection-desc').value, apps: d.apps });
    if (!r?.ok) { notify(r?.message || 'Could not save the collection.', 'error'); return; }
    collections = r.items; renderCollectionsInProfiles(); closeCollectionDialog();
    notify(`Saved “${r.collection.name}”. Find it under Quick profiles.`, 'success'); return;
  }
  const c = d.collection;
  if (act === 'plan') { addCollectionToPlan(c); closeCollectionDialog(); return; }
  if (act === 'keep') { const r = await api.saveCollection({ name: c.name, description: c.description, apps: c.apps }); if (r?.ok) { collections = r.items; renderCollectionsInProfiles(); notify(`Saved “${c.name}” to your collections.`, 'success'); closeCollectionDialog(); } else notify(r?.message || 'Could not save it.', 'error'); return; }
  if (act === 'edit') { openCollectionDialog('save', { collection: c, apps: c.apps }); return; }
  if (act === 'share') { const r = await api.shareCollection(c.id); notify(r?.ok ? 'Link copied. Anyone with OpenCrate can open it to see the apps.' : (r?.message || 'Could not make a link.'), r?.ok ? 'success' : 'error'); return; }
  if (act === 'export') { const r = await api.exportCollection(c.id); if (r?.ok) notify(`Saved ${r.file}.`, 'success'); else if (!r?.canceled) notify(r?.message || 'Could not save the file.', 'error'); return; }
  if (act === 'delete') {
    const ok = await askModal({ title: `Delete “${c.name}”?`, body: 'This only removes the collection from OpenCrate. Apps you installed stay installed, and links you shared keep working.', confirmText: 'Delete', confirmDanger: true, icon: '−' });
    if (!ok) return;
    const r = await api.deleteCollection(c.id); collections = r?.items || collections.filter((x) => x.id !== c.id); renderCollectionsInProfiles(); closeCollectionDialog(); return;
  }
  if (act === 'file' || act === 'link') {
    const link = act === 'link' ? $('#collection-link').value.trim() : '';
    if (act === 'link' && !link) { $('#collection-link').focus(); return; }
    const r = await api.importCollection(link);
    if (r?.canceled) return;
    if (!r?.ok) { notify(r?.message || 'This collection could not be opened.', 'error'); return; }
    openCollectionDialog('incoming', { collection: r.collection, unknown: r.unknown });
  }
}
function showIncomingCollection(r) {
  if (!r || r.none) return;
  if (!r.ok) { notify(r.message || 'The collection link could not be opened.', 'error'); return; }
  openCollectionDialog('incoming', { collection: r.collection, unknown: r.unknown });
}

// ---------------------------------------------------------------- Command line
async function loadCliStatus() {
  const r = await api.getCliStatus().catch(() => null); const status = $('#cli-status'); const toggle = $('#cli-toggle');
  if (!status || !toggle) return;
  if (!r?.ok) { status.textContent = 'Could not check the command.'; toggle.disabled = true; return; }
  toggle.checked = Boolean(r.inPath); toggle.disabled = !r.available || Boolean(r.managed);
  status.textContent = r.managed ? 'The opencrate command is installed with the package and ready in any terminal.'
    : r.kind === 'source' ? r.message
      : !r.available ? (r.kind === 'appimage' ? 'Available when OpenCrate runs as an AppImage or from the .deb / .rpm package.' : 'The command file is missing; reinstall OpenCrate to restore it.')
        : r.inPath ? `Ready: open a new terminal and type “opencrate help”.${r.link ? ` (${r.link})` : ''}` : (r.kind === 'windows' ? 'Turn on to add OpenCrate’s folder to your PATH (your account only).' : 'Turn on to add an opencrate link in ~/.local/bin.');
}
async function setCli(on) {
  const r = await api.setCliOnPath(on).catch((e) => ({ ok: false, message: e.message }));
  notify(r?.message || (r?.ok ? 'Saved.' : 'Could not change it.'), r?.ok ? 'success' : 'error');
  loadCliStatus();
}

// ---------------------------------------------------------------- Wiring
function wireExtras() {
  $('#gaming-toggle')?.addEventListener('change', (e) => setGaming(e.target.checked));
  $('#gaming-pill')?.addEventListener('click', () => setGaming(false));
  $('#gaming-steps')?.addEventListener('click', (e) => { const add = e.target.closest('[data-add]'); if (add) { addToPlan(add.dataset.add); renderGaming(); } });
  api.onGamingMode?.((st) => { gaming = { active: Boolean(st?.active), steps: st?.steps || [] }; renderGaming(); });
  api.getGamingMode?.().then((st) => { gaming = { active: Boolean(st?.active), steps: st?.steps || [] }; renderGaming(); }).catch(() => {});

  $('#alerts-toggle')?.addEventListener('change', saveAlerts);
  ['#alert-cpu', '#alert-disk'].forEach((s) => $(s)?.addEventListener('change', saveAlerts));
  $('#alerts-check')?.addEventListener('click', checkAlertsNow);
  api.onAlertOpen?.(openMonitorFromAlert);
  loadAlerts();

  $('#monitor-battery')?.addEventListener('toggle', (e) => { if (e.currentTarget.open) loadBattery(); });
  $('#battery-body')?.addEventListener('click', (e) => { if (e.target.closest('#charge-limit-apply')) applyChargeLimit(); });

  $('#plan-save-collection')?.addEventListener('click', () => { if (state.plan.length) openCollectionDialog('save', { apps: [...state.plan] }); });
  $('#profile-list')?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-collection]');
    if (c) { const item = collections.find((x) => x.id === c.dataset.collection); if (item) openCollectionDialog('view', { collection: item }); return; }
    if (e.target.closest('[data-collection-import]')) openCollectionDialog('import');
  });
  $('#collection-actions')?.addEventListener('click', (e) => { const b = e.target.closest('[data-collection-act]'); if (b) onCollectionAction(b.dataset.collectionAct); });
  $('#collection-close')?.addEventListener('click', closeCollectionDialog);
  $('#collection-backdrop')?.addEventListener('click', (e) => { if (e.target.id === 'collection-backdrop') closeCollectionDialog(); });
  $('#collection-backdrop')?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeCollectionDialog(); }
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); onCollectionAction(collectionDialog?.mode === 'import' ? 'link' : 'save'); }
  });
  api.onCollectionIncoming?.(showIncomingCollection);
  loadCollections().then(() => api.pendingCollection?.()).then(showIncomingCollection).catch(() => {});

  $('#cli-toggle')?.addEventListener('change', (e) => setCli(e.target.checked));
  $('#cli-copy')?.addEventListener('click', () => { navigator.clipboard?.writeText('opencrate install vlc\nopencrate apply mysetup.crate\nopencrate update --all\nopencrate help').then(() => notify('Examples copied.', 'success')).catch(() => {}); });
  loadCliStatus();
}
