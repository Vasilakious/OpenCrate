'use strict';
// Migrate to Linux / Migrate from Windows (1.6.3: its own section in the main menu).
// Step 1: on Windows, scan and save a Crate file; on Linux, open it, tick the matches and install
// them in one batch. Step 2: try distributions — in the browser (DistroSea), or on Linux in a
// Quickemu virtual machine. Step 3 (Windows): make a USB stick with Ventoy or Rufus.

const migration = { report: null, selected: new Set(), expanded: new Set(), chosen: new Map(), busy: false, distros: null, helpers: [], vm: null, vmBusy: null, loaded: false };
const MIGRATION_GROUPS = [
  ['same', 'The same app on Linux', 'Install the Linux version — your accounts and cloud data carry over as usual.'],
  ['alternative', 'Linux alternatives', 'These apps have no Linux version; these do the same job.'],
  ['none', 'No Linux version found', 'Use the web version, run the Windows version with Bottles, or keep a small Windows virtual machine.'],
  ['not-needed', 'Not needed on Linux', 'Runtimes, drivers and Windows add-ons that Linux handles itself.']
];
const MIGRATION_REASONS = {
  runtime: 'Windows runtime — Linux apps bring what they need', codecs: 'Codecs come with Linux media players', driver: 'Drivers are part of Linux or set up by your distribution',
  'built-in': 'Linux has this built in', 'windows-tweak': 'Changes Windows itself', 'package-manager': 'Your package manager removes apps cleanly', opencrate: 'OpenCrate covers this on Linux'
};

// Called when the Migrate view opens.
function openMigration() {
  renderMigration();
  if (!migration.loaded) { migration.loaded = true; loadMigrateTry(); renderUsbActions(); }
  if (!IS_LINUX && !migration.report && !migration.busy && state.systemStatus?.winget) runMigrationPreview();
}

async function runMigrationPreview() {
  migration.busy = true; renderMigration('Listing the apps on this PC… This takes about as long as an Installed scan.');
  const r = await api.migrationPreview().catch((error) => ({ ok: false, message: error.message }));
  migration.busy = false;
  if (!r?.ok) { migration.report = null; renderMigration(r?.message || 'The apps could not be listed.'); return; }
  migration.report = r; migration.expanded = new Set(); migration.chosen = new Map(); renderMigration();
}
async function openCrateFile() {
  const r = await api.migrationImport().catch((error) => ({ ok: false, message: error.message }));
  if (!r || r.canceled) return;
  if (!r.ok) { notify(r.message || 'The Crate file could not be opened.', 'error'); return; }
  migration.report = r; migration.expanded = new Set(); migration.chosen = new Map();
  // Pre-select the first installable match of every app that is not installed yet.
  migration.selected = new Set();
  for (const row of r.rows) {
    if (!['same', 'alternative', 'none'].includes(row.status)) continue;
    const preferred = row.preferred && [...row.candidates, ...(row.options || [])].find((c) => c.id === row.preferred);
    if (preferred) {
      if (!row.candidates.some((c) => c.id === preferred.id)) migration.chosen.set(r.rows.indexOf(row), preferred.id);
      if (preferred.installable && appById(preferred.id) && !installedEntryFor(preferred.id)) migration.selected.add(preferred.id);
      continue;
    }
    const pick = row.candidates.find((c) => c.installable && appById(c.id) && !installedEntryFor(c.id));
    if (pick) migration.selected.add(pick.id);
  }
  renderMigration();
}

// The suggested app's name opens “Other options” (1.6.4) when the row has any.
function migrationNameButton(c, rowIndex, row) {
  if (!row?.options?.length) return escapeHtml(c.name);
  const open = migration.expanded.has(rowIndex);
  return `<button type="button" class="mig-name" data-mig-more="${rowIndex}" aria-expanded="${open}" title="${escapeHtml('Show other Linux apps that do the same job')}">${escapeHtml(c.name)} <span class="mig-chevron" aria-hidden="true">▾</span></button>`;
}
function migrationCandidate(c, rowIndex, row, pickAttr = 'data-mig-pick') {
  const known = appById(c.id); const installed = known && installedEntryFor(c.id);
  const name = migrationNameButton(c, rowIndex, row);
  if (!IS_LINUX) return `<span class="mig-cand${row && migration.chosen.has(rowIndex) ? ' mig-replaced' : ''}">${name}</span>`;
  if (installed) return `<span class="mig-cand installed">${name} <small>${escapeHtml('installed')}</small></span>`;
  if (!c.installable || !known) return `<span class="mig-cand manual">${name} <button class="text-button" data-mig-site="${escapeHtml(c.id)}">${escapeHtml('Website ↗')}</button></span>`;
  return `<span class="mig-cand"><input type="checkbox" ${pickAttr}="${escapeHtml(c.id)}" data-mig-row="${rowIndex}" aria-label="${escapeHtml(`Install ${c.name}`)}" ${migration.selected.has(c.id) ? 'checked' : ''}> ${name} <small>${escapeHtml(c.source === 'native' ? 'package' : 'Flatpak')}</small></span>`;
}
// One entry in the expanded “Other options” list: the whole tile is a button that makes it the
// row's choice (click again to go back to the suggestion). On Windows the choice is saved in the
// Crate file; on Linux it replaces the suggestion in the install selection.
function migrationOption(c, rowIndex) {
  const known = appById(c.id); const installed = IS_LINUX && known && installedEntryFor(c.id);
  const chosen = migration.chosen.get(rowIndex) === c.id;
  const note = installed ? `<em>${escapeHtml('installed')}</em>` : IS_LINUX && (!c.installable || !known) ? `<em class="mig-manual">${escapeHtml('from its website')}</em>` : `<small class="mig-src">${escapeHtml(c.source === 'native' ? 'package' : 'Flatpak')}</small>`;
  const site = IS_LINUX && !installed && (!c.installable || !known) ? `<button type="button" class="text-button" data-mig-site="${escapeHtml(c.id)}">${escapeHtml('Website ↗')}</button>` : '';
  return `<li class="mig-option${chosen ? ' chosen' : ''}"><button type="button" class="mig-option-pick" data-mig-choose="${escapeHtml(c.id)}" data-mig-row="${rowIndex}" aria-pressed="${chosen}" title="${escapeHtml(chosen ? 'Go back to the suggestion' : 'Use this instead')}"><span class="mig-tick" aria-hidden="true">${chosen ? '✓' : ''}</span><strong>${escapeHtml(c.name)}</strong>${c.kind ? `<small>${escapeHtml(c.kind)}</small>` : ''}${note}</button>${site}</li>`;
}
function migrationOptionsPanel(row, rowIndex) {
  if (!row.options?.length || !migration.expanded.has(rowIndex)) return '';
  const intro = !IS_LINUX ? 'Not your thing? Pick another Linux app that does the same job. Your choice is saved in the Crate file and picked for you on Linux.'
    : row.candidates.length ? 'Not your thing? Pick another app that does the same job — it replaces the suggestion.' : 'Linux apps that do a similar job — pick one to install it:';
  return `<div class="mig-options"><p>${escapeHtml(intro)}</p><ul>${row.options.map((c) => migrationOption(c, rowIndex)).join('')}</ul></div>`;
}
// The row's own pick when someone chose one of the other options.
function migrationChosenExtra(row, rowIndex) {
  const id = migration.chosen.get(rowIndex);
  const c = id && row.options?.find((o) => o.id === id);
  if (!c || row.candidates.some((x) => x.id === id)) return '';
  if (!IS_LINUX) return `<span class="mig-cand mig-chosen">✓ ${escapeHtml(c.name)} <small>${escapeHtml('your choice')}</small></span>`;
  return migrationCandidate({ ...c }, rowIndex, null, 'data-mig-alt').replace('class="mig-cand', 'class="mig-cand mig-chosen');
}
function migrationRowIds(row) { return [...row.candidates, ...(row.options || [])].map((c) => c.id); }
// Ticking another option replaces the row's other picks; the original stays one tick away.
function pickMigrationOption(rowIndex, id, on) {
  const row = migration.report?.rows?.[rowIndex]; if (!row) return;
  if (!IS_LINUX) {
    if (on && !row.candidates.some((c) => c.id === id)) migration.chosen.set(rowIndex, id); else migration.chosen.delete(rowIndex);
    renderMigration(); return;
  }
  if (on) {
    for (const other of migrationRowIds(row)) if (other !== id && !installedEntryFor(other)) migration.selected.delete(other);
    migration.selected.add(id);
    if (row.candidates.some((c) => c.id === id)) migration.chosen.delete(rowIndex); else migration.chosen.set(rowIndex, id);
  } else {
    migration.selected.delete(id);
    if (migration.chosen.get(rowIndex) === id) {
      migration.chosen.delete(rowIndex);
      // Back to the suggestion.
      const pick = row.candidates.find((c) => c.installable && appById(c.id) && !installedEntryFor(c.id));
      if (pick) migration.selected.add(pick.id);
    }
  }
  renderMigration();
}
function migrationSuggestion(s) {
  if (s.type === 'web') return `<button class="text-button" data-mig-url="${escapeHtml(s.url)}">${escapeHtml('Web version ↗')}</button>`;
  if (s.type === 'app') {
    if (!IS_LINUX || !appById(s.id)) return `<span>${escapeHtml(`Try with ${s.name}`)}</span>`;
    if (installedEntryFor(s.id)) return `<span class="mig-added">${escapeHtml(`${s.name} is installed — try it there`)}</span>`;
    return migration.selected.has(s.id) ? `<span class="mig-added">${escapeHtml(`✓ ${s.name} will be installed`)}</span>` : `<button class="text-button" data-mig-add="${escapeHtml(s.id)}">${escapeHtml(`Try with ${s.name}`)}</button>`;
  }
  if (s.type === 'vm') return `<button class="text-button" data-mig-url="${escapeHtml(s.url)}">${escapeHtml('Windows in a virtual machine ↗')}</button>`;
  return `<button class="text-button" data-mig-url="${escapeHtml(s.url)}">${escapeHtml('Search Flathub ↗')}</button>`;
}

function renderMigration(message = '') {
  const r = migration.report; const list = $('#migration-list'); const summary = $('#migration-summary');
  if (!list) return;
  $('#migration-report').disabled = !r; $('#migration-export').disabled = !r || IS_LINUX || migration.busy;
  $('#migration-scan-top').disabled = migration.busy;
  updateMigrationInstallButton();
  if (!r) {
    summary.innerHTML = '';
    const idle = IS_LINUX ? 'Open the Crate file you saved on your Windows PC.' : state.systemStatus?.winget === false ? 'WinGet is needed to list the apps on this PC.' : 'Scan this PC to begin.';
    list.innerHTML = message ? `<div class="empty-panel">${migration.busy ? '<span class="chip-scanning" aria-hidden="true"></span> ' : ''}${escapeHtml(message)}</div>`
      : `<div class="empty-panel migration-start">${escapeHtml(idle)}</div>`;
    return;
  }
  const c = r.counts;
  summary.innerHTML = MIGRATION_GROUPS.map(([key, label]) => `<span class="mig-count mig-${key}"><b>${c[key] || 0}</b> ${escapeHtml(label)}</span>`).join('')
    + (r.file ? `<span class="mig-file">${joinParts([r.file, r.createdAt ? `saved ${new Date(r.createdAt).toLocaleDateString(state.settings?.appearance?.language || 'en')}` : ''])}</span>` : '');
  list.innerHTML = MIGRATION_GROUPS.map(([key, label, sub]) => {
    const rows = r.rows.filter((x) => x.status === key); if (!rows.length) return '';
    const open = key !== 'not-needed';
    return `<details class="mig-group mig-${key}" ${open ? 'open' : ''}><summary><strong>${escapeHtml(label)}</strong> <b>${rows.length}</b><span>${escapeHtml(sub)}</span></summary><ul>${rows.map((row) => { const i = r.rows.indexOf(row); return `<li><div class="mig-from"><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(joinPlainParts([row.publisher, row.version]))}</small></div><div class="mig-to">${row.status === 'not-needed' ? `<span class="mig-reason">${escapeHtml(MIGRATION_REASONS[row.reason] || 'Not needed')}</span>` : ''}${row.candidates.map((c) => migrationCandidate(c, i, row)).join('')}${migrationChosenExtra(row, i)}${!row.candidates.length && row.options?.length ? `<button type="button" class="mig-name mig-similar" data-mig-more="${i}" aria-expanded="${migration.expanded.has(i)}">${escapeHtml(`Similar Linux apps (${row.options.length})`)} <span class="mig-chevron" aria-hidden="true">▾</span></button>` : ''}${row.status !== 'same' && row.suggestions.length ? `<span class="mig-tips">${row.suggestions.map(migrationSuggestion).join('')}</span>` : ''}</div>${migrationOptionsPanel(row, i)}</li>`; }).join('')}</ul></details>`;
  }).join('');
}
function migrationChoices() {
  const out = {}; const rows = migration.report?.rows || [];
  for (const [i, id] of migration.chosen) { const row = rows[i]; if (row) out[row.catalogId || String(row.name || '').toLowerCase()] = id; }
  return out;
}
function joinPlainParts(parts) { return parts.filter(Boolean).join(' · '); }
function updateMigrationInstallButton() {
  const button = $('#migration-install'); if (!button) return;
  const n = [...migration.selected].filter((id) => appById(id) && !installedEntryFor(id)).length;
  button.disabled = !n; button.textContent = n ? `Install selected (${n})` : 'Install selected';
}
function installMigrationSelection() {
  if (isPlanLocked()) { notify('Finish the current package operation first.', 'warning'); return; }
  const ids = [...migration.selected].filter((id) => appById(id) && !installedEntryFor(id) && !state.plan.includes(id));
  if (!ids.length) { notify('Everything you picked is already installed or in your plan.', 'info'); return; }
  state.plan.push(...ids);
  renderPlan(); renderApps();
  notify(`${ids.length} app(s) from your Windows PC were added to the installation plan.`, 'success');
  openInstallConfig();
}

// ---------------------------------------------------------------- try distributions
async function loadMigrateTry() {
  try {
    const d = await api.getLinuxDistros();
    migration.distros = d?.distros || []; migration.helpers = d?.helpers || [];
  } catch { migration.distros = []; }
  try { migration.vm = await api.getVmStatus(); } catch { migration.vm = null; }
  renderMigrateTry();
}
async function refreshVmStatus() { try { migration.vm = await api.getVmStatus(); } catch { /* keep */ } renderMigrateTry(); renderApps(); }
const vmCapable = (id) => Boolean(migration.vm?.supported && migration.vm.distros?.includes(id));
function distroSeaUrl() { return migration.helpers.find((h) => h.id === 'distrosea')?.website || 'https://distrosea.com/'; }

function renderMigrateTry() {
  const v = migration.vm; const status = $('#vm-status'); if (!status) return;
  if (!IS_LINUX || !v?.supported) {
    status.innerHTML = `<div class="vm-banner"><div><strong>${escapeHtml('Try in your browser')}</strong><p>${escapeHtml('DistroSea runs distributions live in a browser tab — nothing to download or install. Virtual machines with Quickemu are part of OpenCrate on Linux.')}</p></div><button class="button button-quiet" data-mig-url="${escapeHtml(distroSeaUrl())}">${escapeHtml('Open DistroSea ↗')}</button></div>`;
  } else if (!v.installed) {
    const canInstall = v.packaged && appById('quickemu');
    status.innerHTML = `<div class="vm-banner warn"><div><strong>${escapeHtml('Quickemu is not installed')}</strong><p>${escapeHtml(canInstall ? 'It is an optional extra: install it once and every distribution below gets a working “Try in a VM” button.' : v.howTo || 'See the Quickemu installation guide.')}</p></div>${canInstall ? '<button class="button button-primary" id="vm-install-quickemu">Install Quickemu</button>' : `<button class="button button-quiet" data-mig-url="${escapeHtml(v.url || 'https://github.com/quickemu-project/quickemu')}">${escapeHtml('How to install ↗')}</button>`}<button class="button button-quiet" data-mig-url="${escapeHtml(distroSeaUrl())}">${escapeHtml('Try in the browser instead ↗')}</button></div>`;
  } else {
    status.innerHTML = `<div class="vm-banner ok"><div><strong>${escapeHtml('Quickemu is ready')}</strong><p>${escapeHtml(v.kvm ? `VMs are kept in ${v.folder}. A download is usually 2–6 GB.` : 'Virtualization (KVM) is not available, so VMs will be very slow. Turn on virtualization (VT-x / AMD-V / SVM) in your firmware settings.')}</p></div><button class="button button-quiet" data-mig-url="${escapeHtml(distroSeaUrl())}">${escapeHtml('DistroSea ↗')}</button></div>`;
  }
  const distros = (migration.distros || []).slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  $('#distro-try-grid').innerHTML = distros.map((d) => {
    const vmOk = IS_LINUX && vmCapable(d.id);
    const busy = migration.vmBusy === d.id;
    return `<article class="distro-try"><div class="distro-try-head">${appIconMarkup(d, true)}<div><strong>${escapeHtml(d.name)}</strong><small>${escapeHtml(d.publisher || '')}</small></div></div><p>${escapeHtml(d.description || '')}</p><div class="distro-try-actions">${vmOk ? `<button class="button ${v.installed ? 'button-primary' : 'button-quiet'}" data-vm-create="${escapeHtml(d.id)}" ${busy || migration.vmBusy ? 'disabled' : ''}>${escapeHtml(busy ? 'Downloading…' : 'Try in a VM')}</button>` : ''}<button class="text-button" data-mig-url="${escapeHtml(d.website)}">${escapeHtml('Website ↗')}</button></div></article>`;
  }).join('') || '<div class="empty-panel">Loading distributions…</div>';
  wireAppIcons($('#distro-try-grid'));
  const vms = v?.vms || [];
  $('#vm-list').innerHTML = IS_LINUX && v?.supported && vms.length ? `<h3>${escapeHtml('Your virtual machines')}</h3><ul>${vms.map((m) => `<li><span class="vm-name">${escapeHtml(m.name)}</span><small>${escapeHtml(joinPlainParts([m.size ? formatBytes(m.size) : '', m.created ? new Date(m.created).toLocaleDateString(state.settings?.appearance?.language || 'en') : '']))}</small><button class="button button-quiet" data-vm-start="${escapeHtml(m.id)}">${escapeHtml('Start')}</button><button class="text-button danger" data-vm-remove="${escapeHtml(m.id)}">${escapeHtml('Move to Trash')}</button></li>`).join('')}</ul>` : '';
}

async function createVm(distroId) {
  const v = migration.vm;
  if (!v?.installed) { notify('Install Quickemu first (step 2 in Migrate).', 'warning'); setView('migrate'); return; }
  const d = (migration.distros || []).find((x) => x.id === distroId) || appById(distroId);
  const go = await askModal({ title: `Try ${d?.name || distroId} in a VM?`, body: `Quickemu downloads the installer image (usually 2–6 GB) into ${v.folder} and starts it in a window. You can try it live and close the window when you are done; nothing on this PC is changed. Progress appears in the activity console.`, confirmText: 'Download and start', icon: '⇄' });
  if (!go) return;
  migration.vmBusy = distroId; renderMigrateTry(); renderApps();
  const operationId = newOperationId(); state.operationId = operationId; state.cancelRequested = false;
  openInstallDrawer(`Preparing ${d?.name || distroId}`, { kicker: 'VIRTUAL MACHINE' }); setBusy(true);
  const r = await api.createVm(distroId, operationId).catch((error) => ({ ok: false, message: error.message }));
  state.operationId = null; migration.vmBusy = null;
  setBusy(false);
  notify(r.message || (r.ok ? 'The VM is starting.' : 'The VM could not be created.'), r.ok ? 'success' : (r.cancelled ? 'info' : 'error'));
  await refreshVmStatus();
}

function renderUsbActions() {
  const host = $('#migrate-usb-actions'); if (!host || IS_LINUX) return;
  host.innerHTML = ['ventoy', 'rufus'].filter((id) => appById(id)).map((id) => `<button class="button button-quiet" data-mig-plan="${id}">${escapeHtml(`Add ${appById(id).name} to the plan`)}</button>`).join('');
}

function wireMigration() {
  const view = $('#view-migrate'); if (!view) return;
  view.addEventListener('click', async (e) => {
    if (e.target.closest('#migration-scan, #migration-scan-top')) { migration.report = null; runMigrationPreview(); return; }
    if (e.target.closest('#migration-open-file, #migration-open-file-2')) { openCrateFile(); return; }
    if (e.target.closest('#migration-install')) { installMigrationSelection(); return; }
    if (e.target.closest('#migration-export')) {
      const r = await api.migrationExport({ choices: migrationChoices() }).catch((error) => ({ ok: false, message: error.message }));
      if (r.ok) notify(`Crate file saved with ${r.count} app(s). Open it in OpenCrate on your Linux PC.`, 'success'); else if (!r.canceled) notify(r.message, 'error');
      return;
    }
    if (e.target.closest('#migration-report')) {
      const r = await api.migrationSaveReport({ choices: migrationChoices() }).catch((error) => ({ ok: false, message: error.message }));
      if (r.ok) notify('Report saved.', 'success'); else if (!r.canceled) notify(r.message, 'error');
      return;
    }
    if (e.target.closest('#vm-install-quickemu')) { if (!installedEntryFor('quickemu')) { addToPlan('quickemu'); openInstallConfig(); } return; }
    const url = e.target.closest('[data-mig-url]'); if (url) { openLink(url.dataset.migUrl); return; }
    const choose = e.target.closest('[data-mig-choose]'); if (choose) { const i = Number(choose.dataset.migRow); pickMigrationOption(i, choose.dataset.migChoose, migration.chosen.get(i) !== choose.dataset.migChoose); return; }
    const more = e.target.closest('[data-mig-more]'); if (more) { const i = Number(more.dataset.migMore); if (migration.expanded.has(i)) migration.expanded.delete(i); else migration.expanded.add(i); renderMigration(); view.querySelector(`[data-mig-more="${i}"]`)?.focus(); return; }
    const site = e.target.closest('[data-mig-site]'); if (site) { openLink(appById(site.dataset.migSite)?.website); return; }
    const add = e.target.closest('[data-mig-add]'); if (add) { migration.selected.add(add.dataset.migAdd); renderMigration(); return; }
    const plan = e.target.closest('[data-mig-plan]'); if (plan) { addToPlan(plan.dataset.migPlan); return; }
    const create = e.target.closest('[data-vm-create]'); if (create) { createVm(create.dataset.vmCreate); return; }
    const start = e.target.closest('[data-vm-start]'); if (start) { const r = await api.startVm(start.dataset.vmStart); notify(r.message, r.ok ? 'success' : 'error'); return; }
    const remove = e.target.closest('[data-vm-remove]');
    if (remove) {
      const yes = await askModal({ title: `Move ${remove.dataset.vmRemove} to the Trash?`, body: 'The VM configuration and its disk image go to the Trash. Empty the Trash to free the space.', confirmText: 'Move to Trash', icon: '🗑', confirmDanger: true });
      if (!yes) return;
      const r = await api.removeVm(remove.dataset.vmRemove); notify(r.message, r.ok ? 'success' : 'error');
      if (r.ok && migration.vm) { migration.vm.vms = r.vms; renderMigrateTry(); }
    }
  });
  view.addEventListener('change', (e) => {
    const alt = e.target.closest('[data-mig-alt]'); if (alt) { pickMigrationOption(Number(alt.dataset.migRow), alt.dataset.migAlt, alt.checked); return; }
    const pick = e.target.closest('[data-mig-pick]'); if (!pick) return;
    if (pick.checked && migration.chosen.has(Number(pick.dataset.migRow))) { pickMigrationOption(Number(pick.dataset.migRow), pick.dataset.migPick, true); return; }
    if (pick.checked) migration.selected.add(pick.dataset.migPick); else migration.selected.delete(pick.dataset.migPick);
    updateMigrationInstallButton();
  });
}
