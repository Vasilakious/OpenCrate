'use strict';
// Settings: language, layout, appearance and OpenCrate updates.
// Preferences and sign-in update prompt
// Interface language: see i18n.js. Translations are applied to everything the app shows.
function applyLanguage(language) {
  if (window.OpenCrateI18n) window.OpenCrateI18n.setLanguage(language);
  window.requestAnimationFrame(fitDockNav);
}
// Layouts rearrange the same interface; only Gallery moves an element (the category list goes into the sidebar).
function applyLayout(value) {
  const layout = LAYOUTS.includes(value) ? value : 'dock';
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
  if (typeof syncCrateLook === 'function') syncCrateLook();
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
  if ($('#launch-login-toggle')) $('#launch-login-toggle').checked = Boolean(state.settings.launchAtLogin);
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
  state.settings.monkeyMode = state.settings.monkeyMode === true;
  $('#monkey-toggle').checked = state.settings.monkeyMode;
  applyMonkeyMode();
  $('#app-update-mode').value = ['auto', 'notify', 'off'].includes(state.settings.appUpdates) ? state.settings.appUpdates : 'notify';
  $('#app-update-beta').checked = state.settings.includeBetaUpdates === true;
  $('#close-action-select').value = state.settings.closeAction === 'tray' ? 'tray' : 'quit';
  $('#start-hidden-toggle').checked = state.settings.startHiddenInTray !== false;
  $('#toasts-toggle').checked = state.settings.toastsEnabled;
  applyShortcutSettings(state.settings.shortcuts);
  loadLauncherShortcuts();
  { const v = ($('.version-line span')?.textContent || '').replace(/^v/i, ''); if (v && $('#about-version')) $('#about-version').textContent = v; }
  // Automatic cleanup interval + last-run note
  try {
    const c = await api.getCleanup();
    state.settings.autoCleanup = c.autoCleanup || 'off';
    state.settings.autoCleanupConfirm = c.autoCleanupConfirm || 'ask';
    state.settings.lastAutoCleanupAt = c.lastAutoCleanupAt || null;
  } catch { /* leave defaults */ }
  const sel = $('#auto-cleanup-select');
  renderAutoCleanupControls();
  if (sel) {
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
  if (available && info.installKind === 'store') {
    // Microsoft Store version: the Store installs updates; offer its product page when known.
    install.classList.toggle('hidden', !info.storeUrl); install.textContent = 'Open in Microsoft Store ↗'; install.dataset.mode = 'store';
  } else if (available && !info.canSelfUpdate) {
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
  $('#app-update-store-note')?.classList.toggle('hidden', state.appUpdateState.installKind !== 'store');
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
  const notes = String(info.releaseNotesText || '').trim();
  $('#update-whats-new').classList.toggle('hidden', !notes || Boolean(st.lastIssue));
  $('#update-whats-new-body').textContent = notes;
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
  if ($('#app-update-install').dataset.mode === 'store' && info?.storeUrl) { openLink(info.storeUrl); return; }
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
