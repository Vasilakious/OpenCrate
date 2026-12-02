'use strict';
// Simple/Advanced interface level, download counts, settings search, self-repair, community links and the startup check.
// ---- Interface level (1.5.5) ----
function isSimpleMode() { return state.settings?.experienceLevel === 'basic'; }
function applyExperience(level) {
  document.documentElement.dataset.experience = level === 'basic' ? 'basic' : 'advanced';
  if (state.catalog) { renderCategories(); renderApps(); }
  if (state.debloat?.length) renderDebloat();
  // Monitor, startup and repairs show less in Simple mode: refresh whichever is open.
  if (state.view === 'debloat' && ['monitor', 'startup', 'repair'].includes(state.tuneupTab)) { stopMonitor(); setTuneupTab(state.tuneupTab); }
  if (insights?.boot) renderBootImpact();
  if (insights?.privacy) renderPrivacy();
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
  return `<span class="download-count" title="${escapeHtml(IS_LINUX ? `${full} installs of ${entry.packageId} from Flathub. Not counting distribution packages.` : `${full} downloads of the “${entry.packageId}” package on the Chocolatey community repository (all versions). Not the app’s total downloads.`)}">⬇ ${escapeHtml(formatCount(entry.count))}</span>`;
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
  // Microsoft Store version: Windows removes the program itself (Settings > Apps), so only the
  // settings clean-up is offered here.
  const store = state.appUpdateState?.installKind === 'store';
  const removeProgram = $('#uninstall-remove-program');
  if (store) removeProgram.checked = false;
  removeProgram.disabled = store;
  removeProgram.closest('.uninstall-option')?.classList.toggle('is-disabled', store);
  $('#uninstall-backdrop').classList.remove('hidden');
}
async function confirmUninstallOpenCrate() {
  const keepSettings = $('#uninstall-keep-settings').checked;
  const removeProgramFiles = $('#uninstall-remove-program').checked;
  const accepted = await askModal({ title: 'Final confirmation', body: `OpenCrate will ${keepSettings ? 'keep your user preferences' : 'remove all local settings and history'}${removeProgramFiles ? ' and delete its program folder' : ' while leaving the program folder in place'}. Third-party applications installed through OpenCrate will remain installed. This action cannot be undone.`, confirmText: 'Proceed with uninstall', icon: '!' });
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
  if (!state.updates.length) { notify(L('Startup check complete: no WinGet updates found.', 'Startup check complete: everything is up to date.')); return; }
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
