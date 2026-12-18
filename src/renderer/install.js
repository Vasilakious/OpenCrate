'use strict';
// Operations and the installation queue: busy state, install folders, completion alerts and the console.
function newOperationId() { return `oc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`; }
function setBusy(isBusy, title = '', options = {}) {
  const cancellable = isBusy && options.cancellable !== false;
  $('#cancel-operation').disabled = !cancellable;
  $('#cancel-operation').textContent = state.cancelRequested ? 'Stopping…' : 'Cancel';
  $('#cancel-operation').classList.toggle('hidden', !cancellable);
  $('#install-drawer').classList.toggle('is-running', Boolean(isBusy));
  if (title) $('#drawer-title').textContent = title;
}
// Folder name for one app inside a chosen location: its name without characters Windows forbids.
function installAppFolderName(item) {
  return item.name.replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ').replace(/[. ]+$/g, '').trim() || item.id;
}
function isDriveRoot(folder) { return /^[A-Za-z]:[\\/]?$/.test(String(folder || '').trim()); }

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
  if (IS_LINUX) {
    const d = status.distro || {};
    pill.classList.add(status.supported ? (d.supportLevel === 'full' && status.flatpak ? 'good' : 'warn') : 'bad');
    label.textContent = status.supported ? `${d.name || 'Linux'}${status.flatpak ? ' · Flatpak' : ''}` : L('Windows required', 'Not supported yet');
    pill.title = status.message; renderDistroBanner(); return;
  }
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
      notify(L('WinGet is unavailable. Publisher pages were opened and the plan was cleared; install App Installer to enable one-click installs.', 'One-click installs are not available on this system. Publisher pages were opened and the plan was cleared.'), 'error');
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
      destinations[item.id] = `${group.folderPath.replace(/[\\/]+$/g, '')}\\${installAppFolderName(item)}`;
    }
  } else if (mode === 'individual') {
    for (const item of items) {
      if (!item.installId || item.manual) continue;
      const selected = state.individualPaths[item.id] || await browseDirectory(`Choose installation folder for ${item.name}`);
      if (!selected) { state.installConfigSubmitting = false; $('#install-config-start').disabled = false; notify(`No location selected for ${item.name}; installation cancelled.`, 'error'); return; }
      // A whole drive (E:\) gets the app's own folder (E:\7-Zip) instead of files in the drive root.
      const destination = isDriveRoot(selected) ? `${selected.replace(/[\\/]+$/g, '')}\\${installAppFolderName(item)}` : selected;
      destinations[item.id] = destination; state.individualPaths[item.id] = destination;
    }
  }
  // Do not stack the confirmation dialog behind the destination dialog.
  // Hide the configuration window while asking, then restore it if cancelled.
  $('#install-config-backdrop').classList.add('hidden');
  const proceed = await askModal({
    title: `Install ${items.length} selected tool(s)?`,
    body: L('OpenCrate will launch each publisher installer through WinGet in interactive mode. You can cancel the queue at any time; stopping an installer may leave partial changes. A vendor installer can still have its own restart behavior.', 'Desktop apps install from Flathub for your account without a password. Tools from your distribution install with its package manager and ask for your password. You can cancel the queue between apps.'),
    confirmText: 'Start installation', icon: '↓'
  });
  if (!proceed) {
    state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
    $('#install-config-backdrop').classList.remove('hidden');
    return;
  }
  state.installConfigSubmitting = false; $('#install-config-start').disabled = false;
  // 1.6.9: what happens to the computer afterwards, and the journal that lets an interrupted plan continue.
  const wf = readWhenFinished('install');
  const resume = state.resumeRun; state.resumeRun = null;
  const eligibleForJournal = items.filter((item) => item.installId && !item.manual);
  try { await api.beginRun({ items: eligibleForJournal.map((item) => ({ id: item.id, dest: destinations[item.id] || null })), whenFinished: wf, resumeId: resume?.id }); } catch { /* the journal is optional */ }
  let keepingAwake = false; try { await api.keepAwake(true); keepingAwake = true; } catch { /* optional */ }
  let rebootNeeded = false; const needsRebootIds = new Set(); let stoppedForRestart = false;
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
      api.markRunItem(item.id, 'running').catch(() => {});
      try { result = await api.installApp({ appId: item.id, installPath: destinations[item.id] || null, groupId, groupName, operationId: state.operationId }); }
      catch (error) { result = { ok: false, message: `Installer request failed: ${error.message || 'Unknown error.'}`, publisherUrl: item.website }; }
      if (result.rebootKind) rebootNeeded = true;
      if (result.rebootKind === 'before' || result.rebootKind === 'initiated') { needsRebootIds.add(item.id); api.markRunItem(item.id, 'needs-reboot').catch(() => {}); }
      else if (!result.cancelled) api.markRunItem(item.id, result.ok ? 'done' : 'failed').catch(() => {});
      appendOutput(`${result.output || ''}\n${result.message || ''}\n`, { scroll: true });
      if (result.cancelled) { state.cancelRequested = true; break; }
      completedPlanIds.add(item.id); processed++; updateQueueProgress(processed, items.length);
      // The installer is restarting the PC itself: stop here; the journal offers to continue afterwards.
      if (result.rebootKind === 'initiated') { stoppedForRestart = true; break; }
      if (result.ok) { successes++; notify(`${item.name} installed.`, 'success'); }
      else {
        failures++; notify(result.message || `Could not install ${item.name}.`, 'error');
        if (!result.cancelled && result.publisherUrl) {
          const title = result.unavailable ? (IS_LINUX ? `${item.name} cannot be installed here` : `${item.name} is unavailable in WinGet`) : `${item.name} installation failed`;
          const openPublisher = await askModal({ title, body: `${result.message || 'The package installation did not complete.'}\n\nCheck the publisher's page for a current download, service notice or migration instructions.`, confirmText: 'Open publisher page', icon: '⚠' });
          if (openPublisher) openLink(result.publisherUrl);
        }
      }
    }
  } finally {
    if (keepingAwake) api.keepAwake(false).catch(() => {});
    // Forget the plan unless some app still waits for a restart (then the next start offers to continue).
    if (!needsRebootIds.size && !stoppedForRestart) api.finishRun().catch(() => {});
    await finishCurrentOperation(); state.paused = false; $('#pause-operation').disabled = true; state.installing = false;
    state.plan = state.cancelRequested ? state.plan.filter((id) => !completedPlanIds.has(id)) : [];
    renderPlan(); renderApps();
    $('#drawer-status').textContent = state.cancelRequested ? `Cancelled · ${successes} installed · ${failures} failed · ${manualCount} manual link(s)` : `Finished · ${successes} installed · ${failures} failed · ${manualCount} manual download(s)`;
    $('#drawer-title').textContent = state.cancelRequested ? 'Installation queue cancelled' : 'Installation queue finished';
    await loadHistory().catch(() => {});
    // Keep an already-scanned inventory current after new installs (runs in the background).
    if (state.installedScanned && successes) scanInstalled({ force: true }).then(() => scanUpdates()).catch(() => {});
  }
  if (successes || failures || state.cancelRequested) notify(state.cancelRequested ? `Queue cancelled after ${successes} successful installation(s).` : `Install group complete: ${successes} successful, ${failures} failed.`, state.cancelRequested || failures ? 'warning' : 'success');
  if (!state.cancelRequested && (successes || failures || manualCount)) {
    announceCompletion(failures ? 'Installs finished with problems' : 'All installs finished', `${successes} installed · ${failures} failed · ${manualCount} manual download(s)`);
  }
  if (!state.cancelRequested) await afterInstallPower({ wf, success: failures === 0 && !needsRebootIds.size, rebootNeeded, needsReboot: needsRebootIds.size });
}
async function afterInstallPower({ wf, success, rebootNeeded, needsReboot }) {
  try {
    if (wf && wf.action !== 'none') {
      await api.requestPowerAction({ ...wf, success, rebootSignal: rebootNeeded, source: 'install' });
    } else if (rebootNeeded) {
      const go = await askModal({ title: 'A restart is needed', body: needsReboot ? 'An installer needs the PC to restart before it can finish. After the restart OpenCrate offers to continue with the rest of your plan.' : 'An installer asked for a restart to finish. Restart now? You get a 60-second countdown first and can cancel it.', confirmText: 'Restart now', cancelText: 'Later', icon: '↻' });
      if (go === true) await api.requestPowerAction({ action: 'restart', acknowledged: true, success: true, onlyIfSuccess: false, rebootSignal: true, source: 'install' });
    }
  } catch { /* power actions are optional */ }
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

function openInstallDrawer(title, options = {}) { if (state.focus) closeFocus(); state.consoleUnit = options.unit || 'apps processed'; $('#drawer-kicker').textContent = options.kicker || 'INSTALLATION OUTPUT'; applyConsoleMode(); $('#drawer-title').textContent = title; $('#drawer-status').textContent = options.status || 'Preparing Windows Package Manager…'; setOutput(''); $('#install-drawer').classList.add('drawer-visible'); $('#cancel-operation').classList.remove('hidden'); $('#cancel-operation').disabled = false; $('#cancel-operation').textContent = 'Cancel'; $('#pause-operation').classList.remove('hidden'); $('#pause-operation').disabled = true; $('#pause-operation').textContent = 'Pause'; updateQueueProgress(0, 0); $('#pause-operation').classList.toggle('hidden', options.pausable === false); window.requestAnimationFrame(keepConsoleOnScreen); }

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
