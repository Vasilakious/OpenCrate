'use strict';
// OpenCrate 1.6.3 — Linux only: Flatpak permissions (like Flatseal), software sources / PPAs,
// and swapping Snap apps for their Flatpak versions.

let sheet = null;
function openSheet({ title, icon = '⚙', body = '', actions = '' }, onAction) {
  sheet = { onAction };
  $('#sheet-title').textContent = title; $('#sheet-icon').textContent = icon;
  $('#sheet-body').innerHTML = body; $('#sheet-actions').innerHTML = actions;
  $('#sheet-backdrop').classList.remove('hidden');
}
function closeSheet() { sheet = null; $('#sheet-backdrop').classList.add('hidden'); }

// ---------------------------------------------------------------- Flatpak permissions
function flatpakPermsAction(entry) {
  if (!IS_LINUX || !entry?.flatpakId) return '';
  return `<button type="button" class="mini-action perms-action" data-flatpak-perms="${escapeHtml(entry.flatpakId)}" data-perms-name="${escapeHtml(entry.name || entry.flatpakId)}" title="What this app may reach: files, network, devices">Permissions</button>`;
}
async function openFlatpakPermissions(appId, name) {
  openSheet({ title: `${name}: permissions`, icon: '🛡', body: '<div class="empty-panel">Reading permissions…</div>', actions: '<button class="button button-quiet" data-sheet-act="close">Close</button>' }, null);
  const r = await api.getFlatpakPermissions(appId).catch((e) => ({ ok: false, message: e.message }));
  if (!sheet) return;
  if (!r?.ok) { $('#sheet-body').innerHTML = `<div class="empty-panel">${escapeHtml(r?.message || 'Could not read the permissions.')}</div>`; return; }
  const groups = [...new Set(r.permissions.map((p) => p.group))];
  $('#sheet-body').innerHTML = `<p>Turn off what ${escapeHtml(name)} does not need. Changes apply the next time the app starts. Turning something off can stop a feature from working — Reset brings back what the app asks for.</p>${groups.map((g) => `<h4 class="perm-group">${escapeHtml(g)}</h4>${r.permissions.filter((p) => p.group === g).map((p) => `<label class="perm-row${p.overridden ? ' changed' : ''}"><span>${escapeHtml(p.label)}${p.overridden ? ` <small>${p.default ? 'app asks for it · turned off by you' : 'added by you'}</small>` : ''}</span><span class="switch"><input type="checkbox" data-perm="${escapeHtml(p.id)}" ${p.on ? 'checked' : ''}><span class="switch-slider"></span></span></label>`).join('')}`).join('')}${r.otherFiles.length ? `<p class="fine-print">Also asks for: ${escapeHtml(r.otherFiles.join(', '))}</p>` : ''}`;
  $('#sheet-actions').innerHTML = `${r.hasOverrides ? '<button class="button button-quiet" data-sheet-act="reset">Reset to the app’s defaults</button>' : ''}<button class="button button-primary" data-sheet-act="close">Done</button>`;
  sheet.onAction = async (act) => {
    if (act === 'reset') { const x = await api.setFlatpakPermission({ appId, reset: true }); notify(x?.message || 'Done.', x?.ok ? 'success' : 'error'); openFlatpakPermissions(appId, name); }
  };
  sheet.onChange = async (input) => {
    input.disabled = true;
    const x = await api.setFlatpakPermission({ appId, id: input.dataset.perm, on: input.checked }).catch((e) => ({ ok: false, message: e.message }));
    input.disabled = false;
    if (!x?.ok) { input.checked = !input.checked; notify(x?.message || 'Could not change it.', 'error'); return; }
    notify(x.message, 'success');
    openFlatpakPermissions(appId, name);
  };
}

// ---------------------------------------------------------------- Software sources
let sourcesState = { loaded: false, loading: false, items: [] };
async function loadSources(force = false) {
  if (!IS_LINUX || sourcesState.loading || (sourcesState.loaded && !force)) return;
  sourcesState.loading = true;
  const host = $('#sources-list'); const button = $('#sources-refresh');
  host.innerHTML = '<div class="empty-panel">Checking each source… this takes a few seconds.</div>'; if (button) button.disabled = true;
  try {
    const r = await api.getSources(true);
    sourcesState = { loaded: true, loading: false, items: r?.items || [], supported: r?.supported, problems: r?.problems || 0 };
    renderSources();
  } catch (error) { host.innerHTML = `<div class="empty-panel">${escapeHtml(error.message)}</div>`; }
  finally { sourcesState.loading = false; if (button) button.disabled = false; }
}
function renderSources() {
  const host = $('#sources-list'); const s = sourcesState;
  if (!s.supported) { host.innerHTML = '<div class="empty-panel">Software sources are not shown for this distribution.</div>'; return; }
  const third = s.items.filter((x) => !x.official || x.duplicateOf || x.broken);
  const officialCount = s.items.length - third.length;
  const summary = s.problems ? `<p class="sources-summary warn">⚠ ${s.problems} source(s) need attention. Switching them off usually makes updates work again.</p>` : '<p class="sources-summary ok">✓ No problems found.</p>';
  const row = (x) => {
    const flags = [x.broken && `<span class="src-flag bad">${escapeHtml(x.broken)}</span>`, x.duplicateOf && `<span class="src-flag warn">Configured twice (also in ${escapeHtml(x.duplicateFile || x.duplicateOf)})</span>`, x.otherRelease && `<span class="src-flag warn">${escapeHtml(x.otherRelease)}</span>`, !x.enabled && '<span class="src-flag off">Off</span>', x.enabled && x.checked && !x.broken && '<span class="src-flag ok">Answers</span>'].filter(Boolean).join('');
    const toggle = x.canToggle ? `<button class="mini-action" data-source-file="${escapeHtml(x.file)}" data-source-id="${escapeHtml(x.id || '')}" data-source-on="${x.enabled ? '0' : '1'}">${x.enabled ? 'Switch off' : 'Switch on'}</button>` : '';
    return `<div class="source-row${x.enabled ? '' : ' is-off'}${x.broken || x.duplicateOf || x.otherRelease ? ' has-problem' : ''}"><div class="source-copy"><strong>${escapeHtml(x.label)}</strong><small data-no-translate>${escapeHtml(x.file)}${x.sharesFile > 1 ? ` · ${x.sharesFile} entries in this file` : ''}</small><div class="src-flags">${flags}</div></div>${toggle}</div>`;
  };
  host.innerHTML = `${summary}${third.length ? third.map(row).join('') : '<div class="empty-panel">You have no third-party sources.</div>'}${officialCount ? `<p class="fine-print">${officialCount} source(s) from your distribution itself are not listed.</p>` : ''}`;
}
async function toggleSource(button) {
  const enabled = button.dataset.sourceOn === '1';
  const x = sourcesState.items.find((i) => i.file === button.dataset.sourceFile);
  if (!enabled && x?.kind === 'apt' && x.sharesFile > 1) {
    const ok = await askModal({ title: 'Switch off this file?', body: `${x.file} lists ${x.sharesFile} sources. OpenCrate switches off the whole file (it is renamed, so switching it on again restores it exactly).`, confirmText: 'Switch off', icon: '⚠' });
    if (!ok) return;
  }
  button.disabled = true;
  const r = await api.setSource({ file: button.dataset.sourceFile, id: button.dataset.sourceId, enabled }).catch((e) => ({ ok: false, message: e.message }));
  notify(r?.message || 'Done.', r?.ok ? 'success' : (r?.declined ? 'warning' : 'error'));
  loadSources(true);
}

// ---------------------------------------------------------------- Snap → Flatpak
let snapSwaps = [];
async function refreshSnapSwaps() {
  if (!IS_LINUX || !state.installedScanned) return;
  const r = await api.getSnapSwaps(state.installed).catch(() => null);
  snapSwaps = (r?.items || []).filter((x) => !x.alreadyFlatpak);
  const b = $('#snap-swap-open');
  if (b) { b.classList.toggle('hidden', !snapSwaps.length); b.textContent = `Snap → Flatpak (${snapSwaps.length})`; }
}
function openSnapSwaps() {
  if (!snapSwaps.length) return;
  openSheet({
    title: 'Swap Snap apps for Flatpaks', icon: '⇄',
    body: `<p>These apps are installed as Snaps and also exist on Flathub. Flatpaks start faster, follow your desktop theme and update from one place with your other apps. ${snapSwaps.some((x) => x.copiesProfile) ? 'Firefox and Thunderbird keep your profile: OpenCrate copies it to the Flatpak. ' : ''}Other apps start with fresh settings.</p><div class="swap-list">${snapSwaps.map((x) => `<div class="swap-row"><div><strong>${escapeHtml(x.name)}</strong><small data-no-translate>snap ${escapeHtml(x.snap)} → ${escapeHtml(x.flatpakId)}</small>${x.copiesProfile ? '<small class="swap-note">Your profile is copied across</small>' : ''}</div><button class="button button-quiet" data-swap-snap="${escapeHtml(x.snap)}">Switch</button></div>`).join('')}</div><label class="swap-remove"><input type="checkbox" id="swap-remove-snap" checked> Remove the Snap after the Flatpak is installed (asks for your password)</label>`,
    actions: '<button class="button button-quiet" data-sheet-act="close">Close</button>'
  }, null);
}
async function swapOne(snapName) {
  const x = snapSwaps.find((s) => s.snap === snapName); if (!x) return;
  if (state.operationId) { notify('Another package operation is already running.', 'warning'); return; }
  const removeSnap = $('#swap-remove-snap')?.checked !== false;
  closeSheet();
  state.operationId = newOperationId(); state.installing = true; renderPlan();
  openInstallDrawer(`Switching ${x.name} to Flatpak`, { kicker: 'SNAP → FLATPAK', status: `Installing ${x.flatpakId}…`, pausable: false }); setBusy(true); updateQueueProgress(0, 1);
  try {
    const r = await api.swapSnap({ snap: x.snap, flatpakId: x.flatpakId, removeSnap, operationId: state.operationId }).catch((e) => ({ ok: false, message: e.message }));
    appendOutput(`\n${r?.message || ''}\n`); updateQueueProgress(1, 1);
    $('#drawer-status').textContent = r?.message || 'Finished.';
    notify(r?.message || 'Finished.', r?.ok ? 'success' : 'error');
    await refreshAfterChange();
  } finally { try { await finishCurrentOperation(); } finally { state.installing = false; renderPlan(); refreshSnapSwaps(); } }
}

function wireLinuxTools() {
  $('#sheet-close')?.addEventListener('click', closeSheet);
  $('#sheet-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'sheet-backdrop') { closeSheet(); return; }
    const act = e.target.closest('[data-sheet-act]');
    if (act) { if (act.dataset.sheetAct === 'close') closeSheet(); else sheet?.onAction?.(act.dataset.sheetAct); return; }
    const swap = e.target.closest('[data-swap-snap]'); if (swap) swapOne(swap.dataset.swapSnap);
  });
  $('#sheet-backdrop')?.addEventListener('change', (e) => { const input = e.target.closest('[data-perm]'); if (input) sheet?.onChange?.(input); });
  $('#sheet-backdrop')?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); } });
  if (!IS_LINUX) return;
  $('#sources-refresh')?.addEventListener('click', () => loadSources(true));
  $('#sources-list')?.addEventListener('click', (e) => { const b = e.target.closest('[data-source-file]'); if (b) toggleSource(b); });
  $('#snap-swap-open')?.addEventListener('click', openSnapSwaps);
  for (const id of ['#apps-grid']) $(id)?.addEventListener('click', (e) => { const b = e.target.closest('[data-flatpak-perms]'); if (b) { e.stopPropagation(); openFlatpakPermissions(b.dataset.flatpakPerms, b.dataset.permsName); } }, true);
}
