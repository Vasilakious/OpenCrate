'use strict';
// 1.6.9: "When finished" (sleep / restart / shut down), the countdown, and the prompt that offers to
// continue an install plan that was interrupted by a restart. Everything here only asks the main
// process; the main process owns the countdown and decides whether anything may happen at all.
const WF_LABELS = { none: 'Do nothing', sleep: 'Put the computer to sleep', restart: 'Restart the computer', shutdown: 'Shut down the computer' };

function wfMarkup(prefix) {
  return `<div class="wf-box"><label class="group-field"><span>When finished</span><select id="${prefix}-wf-action" class="settings-select">${Object.entries(WF_LABELS).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`
    + `<div class="wf-options hidden" id="${prefix}-wf-options"><label class="wf-check"><input type="checkbox" id="${prefix}-wf-success" checked> <span>Only if everything succeeded</span></label>`
    + `<label class="wf-check"><input type="checkbox" id="${prefix}-wf-needed"> <span>Only if a restart is needed</span></label>`
    + `<label class="wf-check"><span>Only if I have been away for</span> <select id="${prefix}-wf-idle" class="settings-select wf-idle"><option value="0">no wait</option><option value="5">5 minutes</option><option value="15">15 minutes</option><option value="30">30 minutes</option></select></label>`
    + `<p class="wf-note">You get a 60-second countdown first and can cancel it. OpenCrate never force-closes your apps, and does nothing while another person is signed in or gaming mode is on.</p></div></div>`;
}
function mountWhenFinished(hostSel, prefix) {
  const host = $(hostSel); if (!host || host.dataset.mounted) return;
  host.dataset.mounted = '1'; host.innerHTML = wfMarkup(prefix);
  const select = $(`#${prefix}-wf-action`);
  select.dataset.confirmed = '';
  select.addEventListener('change', async () => {
    if (select.value === 'none') { select.dataset.confirmed = ''; syncWfOptions(prefix); return; }
    const ok = await askModal({ title: `${WF_LABELS[select.value]} when finished?`, body: 'After this finishes, OpenCrate will count down from 60 seconds (you can cancel it) and then do this. Save your work first: apps are never closed by force, but a restart can still interrupt unsaved work in programs that do not ask. Nothing happens if something failed, unless you turn that off.', confirmText: 'Yes, do that', icon: '⏻' });
    if (!ok) { select.value = 'none'; select.dataset.confirmed = ''; } else select.dataset.confirmed = '1';
    syncWfOptions(prefix);
  });
  syncWfOptions(prefix);
}
function syncWfOptions(prefix) { const s = $(`#${prefix}-wf-action`); $(`#${prefix}-wf-options`).classList.toggle('hidden', s.value === 'none'); }
function readWhenFinished(prefix) {
  const s = $(`#${prefix}-wf-action`); if (!s) return { action: 'none' };
  const action = s.value;
  return { action, acknowledged: action !== 'none' && s.dataset.confirmed === '1', onlyIfSuccess: $(`#${prefix}-wf-success`).checked, onlyIfRestartNeeded: $(`#${prefix}-wf-needed`).checked, idleMinutes: Number($(`#${prefix}-wf-idle`).value) || 0 };
}
function setWhenFinished(prefix, wf) {
  const s = $(`#${prefix}-wf-action`); if (!s) return;
  const v = wf && wf.action && WF_LABELS[wf.action] && wf.acknowledged ? wf : { action: 'none' };
  s.value = v.action; s.dataset.confirmed = v.action !== 'none' ? '1' : '';
  $(`#${prefix}-wf-success`).checked = v.onlyIfSuccess !== false;
  $(`#${prefix}-wf-needed`).checked = v.onlyIfRestartNeeded === true;
  const idle = String(v.idleMinutes || 0); $(`#${prefix}-wf-idle`).value = ['0', '5', '15', '30'].includes(idle) ? idle : '0';
  syncWfOptions(prefix);
}

// ---- Countdown dialog ----
function ensureCountdownDialog() {
  let el = $('#power-countdown'); if (el) return el;
  el = document.createElement('div'); el.id = 'power-countdown'; el.className = 'cleanup-due-backdrop hidden'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'power-countdown-title');
  el.innerHTML = '<div class="cleanup-due"><div class="cleanup-due-icon" aria-hidden="true">⏻</div><h2 id="power-countdown-title"></h2><p id="power-countdown-body" aria-live="polite"></p><p id="power-countdown-note" class="cleanup-due-size"></p><div class="cleanup-due-actions"><button class="button button-quiet hidden" id="power-countdown-switch">Restart instead</button><button class="button button-primary" id="power-countdown-cancel">Cancel</button><button class="button button-quiet" id="power-countdown-now">Do it now</button></div></div>';
  document.body.appendChild(el);
  $('#power-countdown-cancel').addEventListener('click', async () => { await api.cancelPowerAction(); });
  $('#power-countdown-now').addEventListener('click', async () => { await api.powerNow(); });
  $('#power-countdown-switch').addEventListener('click', async () => { await api.cancelPowerAction(); await api.requestPowerAction({ action: 'restart', acknowledged: true, success: true, onlyIfSuccess: false, source: state.powerSource || 'install' }); });
  return el;
}
const POWER_WORD = { sleep: 'go to sleep', restart: 'restart', shutdown: 'shut down' };
function onPowerCountdown(info) {
  const el = ensureCountdownDialog();
  if (!info || (!info.pending && !info.done)) { el.classList.add('hidden'); return; }
  state.powerSource = info.source || state.powerSource;
  if (info.done === 'failed') { el.classList.add('hidden'); notify(info.message || 'The computer did not accept the request.', 'error'); return; }
  if (info.done) { el.classList.add('hidden'); if (info.done === 'cancelled') notify('Cancelled. Your computer stays on.', 'info'); return; }
  $('#power-countdown-title').textContent = `Your computer will ${POWER_WORD[info.action] || 'restart'} in ${info.remaining}s`;
  $('#power-countdown-body').textContent = 'Everything OpenCrate was doing has finished. Save your work now, or cancel to stay.';
  $('#power-countdown-note').textContent = info.restartPending ? 'Windows or an installer is waiting for a restart to finish.' : '';
  $('#power-countdown-switch').classList.toggle('hidden', !(info.restartPending && info.action === 'shutdown'));
  el.classList.remove('hidden');
}

// ---- Interrupted-run prompt ----
async function checkInterruptedRun() {
  let r; try { r = await api.getPendingRun(); } catch { return; }
  const run = r?.run; if (!run || state.installing) return;
  const names = run.remaining.slice(0, 8).map((x) => x.name).join(', ') + (run.remaining.length > 8 ? '…' : '');
  const choice = await askModal({
    title: `Continue your earlier install? (${run.done} of ${run.total} done)`,
    body: `OpenCrate was closed or the PC restarted before this install plan finished${run.stale ? ' (it was a while ago)' : ''}. Still to do: ${names}.\n\nContinue puts these apps back in your plan; you check the install window and start it yourself. Nothing is installed until you do.`,
    confirmText: 'Continue', skipText: 'Discard the rest', cancelText: 'Ask me later', icon: '↻'
  });
  if (choice === 'skip') { await api.discardRun(); return; }
  if (choice !== true) return;
  const res = await api.resumeRun(run.id); if (!res?.ok) { notify(res?.message || 'That run is no longer available.', 'warning'); return; }
  const ids = res.run.remaining.map((x) => x.id).filter((id) => appById(id));
  if (!ids.length) { notify('Those apps are not in the catalogue any more.', 'warning'); await api.discardRun(); return; }
  state.plan = ids; renderPlan(); renderApps();
  openInstallConfig();
  state.resumeRun = { id: res.run.id, whenFinished: res.run.whenFinished };
  setWhenFinished('install', res.run.whenFinished);
  const dests = Object.fromEntries(res.run.remaining.filter((x) => x.dest && ids.includes(x.id)).map((x) => [x.id, x.dest]));
  if (!IS_LINUX && Object.keys(dests).length) {
    state.individualPaths = dests;
    const radio = $('input[name="path-mode"][value="individual"]'); if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
    renderIndividualPaths();
  }
}
function wirePower() {
  mountWhenFinished('#install-wf-host', 'install');
  mountWhenFinished('#group-wf-host', 'group');
  api.onPowerCountdown(onPowerCountdown);
  wireShellUninstall();
  api.getPowerStatus().then((s) => { if (s?.pending) onPowerCountdown({ pending: true, ...s.pending }); }).catch(() => {});
}

// ---- Right-click uninstall (1.6.9) ----
async function loadShellUninstall() {
  const toggle = $('#shell-uninstall-toggle'); if (!toggle) return;
  const r = await api.getShellUninstall().catch(() => null);
  const status = $('#shell-uninstall-status');
  if (!r || !r.supported) { toggle.disabled = true; toggle.checked = false; status.textContent = r?.storeBuild ? 'Not available in the Microsoft Store version: the Store does not let apps add right-click entries.' : 'Not available on this system.'; return; }
  toggle.disabled = !r.packaged && !r.enabled; toggle.checked = r.enabled;
  status.textContent = !r.packaged ? 'Available once OpenCrate is installed.' : (IS_LINUX ? (r.managers.length ? `File managers found: ${r.managers.join(', ')}.` : 'No supported file manager found (Dolphin, Nemo, Files).') : (r.enabled && !r.registered ? 'Turned on, but Windows has no entry. Turn it off and on again.' : ''));
}
// A right-click request that cannot be carried out must say so in a window, not in a toast that may be switched off or missed.
async function shellUninstallProblem(title, body) {
  try { setView('installed'); } catch { /* optional */ }
  const open = await askModal({ title, body, confirmText: 'Open the Installed tab', cancelText: 'Close', icon: '!' });
  if (open) { try { setView('apps'); document.querySelector('#category-filters [data-category="installed"]')?.click(); } catch { /* optional */ } }
}
async function handleShellUninstallRequest(req) {
  const p = req && req.path;
  if (!p) return;
  if (state.installing || state.operationId) { await shellUninstallProblem('Another operation is running', 'OpenCrate is busy with another install or removal. Right-click the app again when it has finished.'); return; }
  try { window.focus(); } catch { /* optional */ }
  notify('Looking up the app…', 'info');
  try { await scanInstalled({ force: true }); } catch { /* the lookup reports it */ }
  const r = await api.resolveShellUninstall(p);
  if (!r?.ok) { await shellUninstallProblem('OpenCrate could not start that uninstall', `${r?.message || 'OpenCrate could not match that file to an installed app.'}\n\nYou can still remove it from the Installed tab.`); return; }
  let item = null;
  if (r.kind === 'windows') item = state.installed.find((x) => x.registryPath === r.registryPath);
  else {
    const hits = state.installed.filter((x) => x.id && ((r.flatpakId && String(x.id).startsWith(`flatpak:${r.flatpakId}:`)) || (r.snapName && x.id === `snap:${r.snapName}`)));
    const byName = state.installed.filter((x) => x.id && String(x.name).toLowerCase() === String(r.name).toLowerCase());
    item = hits.length === 1 ? hits[0] : (!hits.length && byName.length === 1 ? byName[0] : null);
  }
  if (!item) { await shellUninstallProblem('That app is not in the installed list', 'OpenCrate did not find that app in its installed list, or more than one entry matched, so it did not guess. Use the Installed tab instead.'); return; }
  // Always ask first. A match made only by the file's name gets an extra sentence so the person can check it is the right app.
  const sure = await askModal({
    title: `Uninstall ${item.name}?`,
    body: `You chose “Uninstall with OpenCrate” for this app.${r.weak ? ` OpenCrate matched the file to “${item.name}” by its name only, so please check that this is the app you meant.` : ''} Nothing is removed until you confirm.`,
    confirmText: 'Continue', cancelText: 'Cancel', icon: '−'
  });
  if (!sure) return;
  try { setView('installed'); } catch { /* optional */ }
  if (item.id) { doPackageAction('uninstall', item.id, item.catalogId || null); return; }
  if (item.registryPath && item.canUninstall) { doRegistryUninstall(item.registryPath); return; }
  await shellUninstallProblem('No safe uninstaller found', 'A safe uninstaller was not found for this app. Use Windows Settings instead.');
}
function wireShellUninstall() {
  const toggle = $('#shell-uninstall-toggle'); if (!toggle) return;
  toggle.addEventListener('change', async () => {
    const want = toggle.checked; toggle.disabled = true;
    try { const r = await api.setShellUninstall(want); if (!r?.ok) { toggle.checked = !want; notify(r?.message || 'Could not change the right-click entry.', 'error'); } else notify(r.message, 'success'); }
    finally { toggle.disabled = false; loadShellUninstall(); }
  });
  api.onShellUninstallRequest((req) => { handleShellUninstallRequest(req).catch((e) => notify(`Action failed: ${e.message}`, 'error')); });
  api.getShellUninstallPending().then((r) => { if (r?.path) handleShellUninstallRequest(r).catch(() => {}); }).catch(() => {});
  loadShellUninstall();
}
