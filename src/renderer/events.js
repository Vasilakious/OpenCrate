'use strict';
// Event wiring and start-up.
function attachEvents() {
  $$('.nav-item,[data-view]').forEach((button) => button.addEventListener('click', () => { if (!button.dataset.view) return; if (button.dataset.view === 'apps' && state.view === 'apps' && state.category === 'installed') { selectCategory('all'); return; } setView(button.dataset.view); }));
  $('#category-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-category]'); if (!b) return;
    toggleCategory(b.dataset.category);
  });
  wireListControls();
  let searchRenderTimer = 0;
  $('#search-input').addEventListener('input', (e) => { state.search = e.target.value; window.clearTimeout(searchRenderTimer); searchRenderTimer = window.setTimeout(renderApps, 120); });
  $('#resource-search').addEventListener('input', (e) => { state.resourceSearch = e.target.value; renderResources(); });
  $('#debloat-search').addEventListener('input', (e) => { state.debloatSearch = e.target.value; renderDebloat(); });
  $('#guide-search').addEventListener('input', (e) => { state.guideSearch = e.target.value; renderGuides(); });
  $('#settings-search').addEventListener('input', (e) => filterSettings(e.target.value));
  $('#apps-grid').addEventListener('change', onAppsGridChange = (e) => {
    const cb = e.target.closest('[data-companion-check]'); if (!cb) return;
    const picks = getCompanionSelection(cb.dataset.companionCheck);
    if (cb.checked && !picks.includes(cb.value)) picks.push(cb.value);
    if (!cb.checked) state.companionSelections[cb.dataset.companionCheck] = picks.filter((id) => id !== cb.value);
    updateCompanionActions(cb.dataset.companionCheck, e.currentTarget);
  });
  const hasSelectedText = () => Boolean(window.getSelection && window.getSelection().toString().trim());
  const clickIsControl = (target) => Boolean(target.closest('button, a, input, select, textarea, label, summary, details, [contenteditable="true"]'));
  $('#apps-grid').addEventListener('click', onAppsGridClick = (e) => {
    const add = e.target.closest('[data-add]'); const site = e.target.closest('[data-open-site]'); const extension = e.target.closest('[data-open-extension]');
    const addPicks = e.target.closest('[data-add-companions]'); const openPicks = e.target.closest('[data-open-companions]');
    if (handleInventoryButton(e)) return;
    const tryVm = e.target.closest('[data-vm-try]');
    if (tryVm) { createVm(tryVm.dataset.vmTry); return; }
    const cardAction = e.target.closest('[data-card-action]');
    if (cardAction) { runInstalledCardAction(cardAction.closest('[data-card-app]')?.dataset.cardApp, cardAction.dataset.cardAction); return; }
    if (addPicks) { addSelectedCompanionApps(addPicks.dataset.addCompanions); return; }
    if (openPicks) { openSelectedCompanionLinks(openPicks.dataset.openCompanions); return; }
    if (extension) { const item = (state.catalog.browserExtensions || []).find((entry) => entry.id === extension.dataset.openExtension); if (item?.website) openLink(item.website); return; }
    const addExt = e.target.closest('[data-add-extension]');
    if (addExt) { openExtensionDialog(addExt.dataset.addExtension); return; }
    if (add) { state.plan.includes(add.dataset.add) ? removeFromPlan(add.dataset.add) : addToPlan(add.dataset.add); return; }
    if (site) { openCatalogSite(site.dataset.openSite); return; }
    const eye = e.target.closest('[data-card-details]');
    if (eye) { toggleFocus('app', eye.dataset.cardDetails); return; }
    if (hasSelectedText() || clickIsControl(e.target) || e.target.closest('.companion-panel')) return;
    const card = e.target.closest('[data-card-app], [data-card-kind="browser-plugin"]');
    if (!card) return;
    if (card.dataset.cardKind === 'browser-plugin') {
      const item = (state.catalog.browserExtensions || []).find((entry) => entry.id === card.querySelector('[data-open-extension]')?.dataset.openExtension);
      if (item?.website) openLink(item.website);
      return;
    }
    const appId = card.dataset.cardApp;
    if (card.dataset.cardInstalled) return; // installed apps use their Repair / Update / Remove buttons
    // Linux distributions (and distro-chooser sites) are websites to explore, not things to install.
    const linkOnly = appId && isWebsiteOnly(appById(appId));
    if (linkOnly) { openLink(appById(appId).website); return; }
    if (appId) state.plan.includes(appId) ? removeFromPlan(appId) : addToPlan(appId);
  });
  $('#apps-grid').addEventListener('keydown', (e) => {
    if (!['Enter',' '].includes(e.key) || e.target !== e.target.closest('[data-card-app], [data-card-kind="browser-plugin"]')) return;
    if (clickIsControl(e.target) || hasSelectedText()) return;
    e.preventDefault(); e.target.click();
  });
  $('#plan-items').addEventListener('click', (e) => { const f = e.target.closest('[data-plan-focus]'); if (f) { if (state.focus?.kind === 'app' && state.focus.id === f.dataset.planFocus) return; toggleFocus('app', f.dataset.planFocus); return; } const r = e.target.closest('[data-remove]'); const o = e.target.closest('[data-plan-open]'); if (r) removeFromPlan(r.dataset.remove); if (o) openCatalogSite(o.dataset.planOpen); });
  $('#profile-list').addEventListener('click', (e) => { const b = e.target.closest('[data-profile]'); if (!b) return; const p = state.catalog.profiles.find((x) => x.id === b.dataset.profile); if (!p) return; showModal({ title: `Add ${p.name}?`, body: `${p.description} This adds ${p.apps.length} suggested apps; remove any you don't need before installation.`, confirmText: 'Add profile', icon: '✳' }, () => applyProfile(p.id)); });
  $('#resource-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-resource-open]');
    if (b) { const item = state.catalog.resources.find((x) => x.id === b.dataset.resourceOpen); if (item?.url) openLink(item.url); return; }
    if (hasSelectedText() || clickIsControl(e.target)) return;
    const card = e.target.closest('[data-resource-card]');
    if (card) { const item = state.catalog.resources.find((x) => x.id === card.dataset.resourceCard); if (item?.url) openLink(item.url); }
  });
  $('#resource-grid').addEventListener('keydown', (e) => {
    if (!['Enter',' '].includes(e.key) || e.target !== e.target.closest('[data-resource-card]')) return;
    if (clickIsControl(e.target) || hasSelectedText()) return;
    e.preventDefault(); e.target.click();
  });
  $('#guide-list').addEventListener('click', (e) => { const b = e.target.closest('[data-guide]'); if (b) showGuide(b.dataset.guide); });
  $('#guide-detail').addEventListener('click', async (e) => { const b = e.target.closest('[data-copy-guide]'); if (!b) return; const g = state.catalog.guides.find((x) => x.id === b.dataset.copyGuide); try { await navigator.clipboard.writeText(`${g.title}\n\n${g.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}`); notify('Guide copied.', 'success'); } catch { notify('Clipboard unavailable.', 'error'); } });
  $('#install-selected').addEventListener('click', openInstallConfig);
  $('#install-config-close').addEventListener('click', () => $('#install-config-backdrop').classList.add('hidden'));
  $('#install-config-cancel').addEventListener('click', () => $('#install-config-backdrop').classList.add('hidden'));
  $('#install-config-start').addEventListener('click', startInstallQueue);
  $$('input[name="path-mode"]').forEach((r) => r.addEventListener('change', () => { $('#grouped-assignments').classList.toggle('hidden', r.value !== 'grouped' || !r.checked); $('#individual-path-list').classList.toggle('hidden', r.value !== 'individual' || !r.checked); if (r.checked && r.value === 'grouped') renderInstallFolderGroups(); else $('#config-app-count').textContent = `${state.plan.length} selected app(s)`; }));
  $('#add-install-folder').addEventListener('click', addInstallFolderGroup);
  $('#install-folder-groups').addEventListener('input', (e) => { const field = e.target.closest('[data-folder-name]'); if (!field) return; const group = state.installFolderGroups.find((entry) => entry.id === field.dataset.folderName); if (group) { group.name = field.value; group.autoName = false; group.error = ''; } });
  $('#install-folder-groups').addEventListener('change', (e) => {
    const checkbox = e.target.closest('[data-group-app]'); if (!checkbox) return;
    const group = state.installFolderGroups.find((entry) => entry.id === checkbox.dataset.groupApp); if (!group) return;
    const appId = checkbox.value;
    for (const entry of state.installFolderGroups) entry.appIds = (entry.appIds || []).filter((id) => id !== appId);
    if (checkbox.checked) group.appIds.push(appId);
    renderInstallFolderGroups();
  });
  $('#install-folder-groups').addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick-folder-parent]');
    const create = e.target.closest('[data-create-folder]');
    const rename = e.target.closest('[data-rename-folder]');
    const remove = e.target.closest('[data-remove-folder-group]');
    if (pick) {
      const group = state.installFolderGroups.find((entry) => entry.id === pick.dataset.pickFolderParent); if (!group) return;
      const selected = await browseDirectory(`Choose parent location for ${group.name || 'this folder'}`, group.parentPath || undefined);
      if (selected) { group.parentPath = selected; group.error = ''; renderInstallFolderGroups(); }
      return;
    }
    if (create) {
      const group = state.installFolderGroups.find((entry) => entry.id === create.dataset.createFolder); if (!group) return;
      if (!group.parentPath) {
        const selected = await browseDirectory(`Choose parent location for ${group.name || 'this folder'}`);
        if (!selected) return;
        group.parentPath = selected;
      }
      create.disabled = true;
      const requestedAutoName = group.autoName;
      let result;
      try { result = await api.createInstallFolder({ parentPath: group.parentPath, folderName: group.name, autoIndex: requestedAutoName ? group.index : undefined }); }
      catch (error) { group.error = `The folder could not be created: ${error.message || 'Unknown error.'}`; renderInstallFolderGroups(); return; }
      if (!result?.ok) { group.error = result?.message || 'The folder could not be created.'; renderInstallFolderGroups(); return; }
      group.name = result.name; group.folderPath = result.path; group.parentPath = result.parentPath; group.autoName = false; group.error = '';
      if (requestedAutoName) state.installFolderNextIndex = Math.max(state.installFolderNextIndex, groupFolderNameIndex(result.name) + 1);
      renderInstallFolderGroups(); notify(`${result.name} created. Select the apps to place in it.`, 'success');
      return;
    }
    if (rename) {
      const group = state.installFolderGroups.find((entry) => entry.id === rename.dataset.renameFolder); if (!group?.folderPath) return;
      const field = $('#install-folder-groups').querySelector(`[data-folder-name="${CSS.escape(group.id)}"]`);
      let result;
      try { result = await api.renameInstallFolder({ folderPath: group.folderPath, folderName: field?.value || group.name }); }
      catch (error) { group.error = `The folder could not be renamed: ${error.message || 'Unknown error.'}`; renderInstallFolderGroups(); notify(group.error, 'error'); return; }
      if (!result?.ok) { group.error = result?.message || 'The folder could not be renamed.'; renderInstallFolderGroups(); notify(group.error, 'error'); return; }
      group.name = result.name; group.folderPath = result.path; group.parentPath = result.parentPath; group.error = '';
      const renamedDefaultIndex = groupFolderNameIndex(result.name);
      if (renamedDefaultIndex >= 0) state.installFolderNextIndex = Math.max(state.installFolderNextIndex, renamedDefaultIndex + 1);
      renderInstallFolderGroups(); notify(`Folder renamed to ${result.name}.`, 'success');
      return;
    }
    if (remove) {
      const group = state.installFolderGroups.find((entry) => entry.id === remove.dataset.removeFolderGroup); if (!group) return;
      state.installFolderGroups = state.installFolderGroups.filter((entry) => entry.id !== group.id);
      if (group.folderPath) notify(`Folder ${group.name} was left on disk; its app assignments were released.`, 'info');
      renderInstallFolderGroups();
    }
  });
  $('#individual-path-list').addEventListener('click', async (e) => { const b = e.target.closest('[data-pick-app]'); if (!b) return; const item = appById(b.dataset.pickApp); const p = await browseDirectory(`Choose destination for ${item.name}`); if (p) { state.individualPaths[item.id] = isDriveRoot(p) ? `${p.replace(/[\\/]+$/g, '')}\\${installAppFolderName(item)}` : p; renderIndividualPaths(); } });
  $('#drawer-close').addEventListener('click', () => $('#install-drawer').classList.remove('drawer-visible'));
  $('#drawer-minimize').addEventListener('click', toggleConsoleMinimized);
  setupConsoleDragging();
  $('#console-enabled-toggle').addEventListener('change', async (e) => {
    const requested = e.target.checked; e.target.disabled = true;
    state.settings.consoleEnabled = requested; applyConsoleMode();
    try {
      const r = await api.setConsolePreferences({ enabled: requested });
      if (!r?.ok) throw new Error(r?.message || 'Could not save the console setting.');
      notify(requested ? 'The activity console will show live output.' : 'A compact progress bar will be shown instead of the console.', 'success');
    } catch (error) {
      state.settings.consoleEnabled = !requested; e.target.checked = !requested; applyConsoleMode();
      notify(error.message || 'Could not save the console setting.', 'error');
    } finally { e.target.disabled = false; }
  });
  $('#notify-complete-toggle').addEventListener('change', (e) => saveCompletionAlert('notify', e.target));
  $('#chime-complete-toggle').addEventListener('change', (e) => saveCompletionAlert('chime', e.target));
  $('#toasts-toggle').addEventListener('change', async (e) => {
    const box = e.target; const requested = box.checked; box.disabled = true; state.settings.toastsEnabled = requested;
    try { const r = await api.setCompletionAlerts({ toasts: requested }); if (!r?.ok) throw new Error(r?.message || 'Could not save this setting.'); if (requested) notify('Pop-up messages are on.', 'success'); }
    catch (error) { state.settings.toastsEnabled = !requested; box.checked = !requested; notify(error.message, 'error'); }
    finally { box.disabled = false; }
  });
  $('#shortcuts-reset').addEventListener('click', () => saveShortcuts({}));
  $('#experience-select').addEventListener('change', (e) => saveExperience(e.target.value));
  $('#monkey-toggle').addEventListener('change', async (e) => {
    const box = e.target; const requested = box.checked; box.disabled = true;
    try { const r = await api.setDisplay({ monkeyMode: requested }); if (!r?.ok) throw new Error('Could not save this setting.'); state.settings.monkeyMode = r.monkeyMode; applyMonkeyMode(); notify(requested ? '🐵 Monkey mode on — tricky things are now explained simply.' : 'Monkey mode off.', 'success'); }
    catch (error) { box.checked = !requested; notify(error.message, 'error'); }
    finally { box.disabled = false; }
  });
  $('#download-counts-toggle').addEventListener('change', async (e) => {
    const box = e.target; const requested = box.checked; box.disabled = true;
    try { const r = await api.setDisplay({ showDownloadCounts: requested }); if (!r?.ok) throw new Error('Could not save this setting.'); state.settings.showDownloadCounts = requested; if (requested) loadDownloadCounts(); else { state.downloadCounts = {}; renderApps(); } }
    catch (error) { box.checked = !requested; notify(error.message, 'error'); }
    finally { box.disabled = false; }
  });
  $('#category-filters').addEventListener('click', (e) => { if (e.target.closest('#more-categories')) { e.stopPropagation(); state.showAllCategories = !state.showAllCategories; renderCategories(); } }, true);
  $('#app-update-install').addEventListener('click', downloadAndInstallUpdate);
  $('#update-dialog-go').addEventListener('click', () => { runUpdateDialog().catch((error) => setUpdateDialog({ error: true, status: error.message, close: 'Close', page: true })); });
  $('#update-dialog-close').addEventListener('click', closeUpdateDialog);
  $('#update-dialog-page').addEventListener('click', () => { if (state.appUpdate?.releaseUrl) openLink(state.appUpdate.releaseUrl); else openLink('https://github.com/Vasilakious/OpenCrate/releases'); });
  $('#app-update-notes').addEventListener('click', () => { if (state.appUpdate?.releaseUrl) openLink(state.appUpdate.releaseUrl); });
  $('#app-update-pill').addEventListener('click', () => { if (state.appUpdateState?.ready || (state.appUpdate?.updateAvailable && state.appUpdate?.canSelfUpdate)) downloadAndInstallUpdate(); else { setView('settings'); window.setTimeout(() => $('#app-update-card')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120); } });
  $('#app-update-mode').addEventListener('change', async (e) => { const r = await api.setAppUpdates({ mode: e.target.value }); if (r?.ok) { state.settings.appUpdates = r.mode; notify(r.mode === 'auto' ? 'OpenCrate will download and install its updates automatically.' : r.mode === 'notify' ? 'OpenCrate will tell you when an update is ready to install.' : 'OpenCrate only checks for updates when you ask.', 'success'); } });
  $('#app-update-beta').addEventListener('change', async (e) => { const r = await api.setAppUpdates({ includeBeta: e.target.checked }); if (r?.ok) state.settings.includeBetaUpdates = r.includeBeta; });
  $$('#experience-backdrop [data-experience]').forEach((b) => b.addEventListener('click', () => { const resolve = state.experienceResolve; state.experienceResolve = null; saveExperience(b.dataset.experience, { quiet: true }).finally(() => { $('#experience-backdrop').classList.add('hidden'); resolve?.(); }); }));
  api.onAppUpdateState?.((value) => renderAppUpdateState(value));
  $('#close-action-select').addEventListener('change', async (e) => {
    const value = e.target.value; const r = await api.setWindowBehavior({ closeAction: value });
    if (!r?.ok) { e.target.value = state.settings.closeAction || 'quit'; return; }
    state.settings.closeAction = r.closeAction;
    notify(r.closeAction === 'tray' ? 'Closing OpenCrate now keeps it running in the hidden icons area.' : 'Closing OpenCrate now quits it completely.', 'success');
    renderAutoGroups();
  });
  $('#start-hidden-toggle').addEventListener('change', async (e) => { const r = await api.setWindowBehavior({ startHiddenInTray: e.target.checked }); if (r?.ok) state.settings.startHiddenInTray = r.startHiddenInTray; });
  $('#auto-groups-toggle').addEventListener('click', () => { state.autoGroupsOpen = !state.autoGroupsOpen; state.autoGroupsTouched = true; renderAutoGroups(); });
  $('#auto-group-new').addEventListener('click', () => openGroupEditor(null));
  $('#auto-groups-list').addEventListener('click', onAutoGroupAction);
  $('#auto-groups-list').addEventListener('change', onAutoGroupAction);
  $('#group-editor-close').addEventListener('click', closeGroupEditor);
  $('#group-editor-cancel').addEventListener('click', closeGroupEditor);
  $('#group-editor-save').addEventListener('click', saveGroupEditor);
  $('#group-search').addEventListener('input', renderGroupEditorApps);
  $('#group-app-list').addEventListener('change', (e) => { const box = e.target.closest('[data-group-pkg]'); if (!box || !state.groupEditor) return; const id = box.dataset.groupPkg; if (box.checked) state.groupEditor.picked.set(id.toLowerCase(), { id, name: box.dataset.name, catalogId: box.dataset.catalog || null }); else state.groupEditor.picked.delete(id.toLowerCase()); $('#group-picked-count').textContent = String(state.groupEditor.picked.size); });
  api.onAutoUpdateStatus?.((value) => {
    const wasRunning = state.autoGroupsRunning;
    state.autoGroups = value?.groups || state.autoGroups; state.autoGroupsRunning = Boolean(value?.running);
    state.autoGroupsCurrent = value?.current || null;
    renderAutoGroups();
    if (wasRunning && !state.autoGroupsRunning) { loadHistory().catch(() => {}); if (state.updatesChecked) scanUpdates({ quiet: true }).catch(() => {}); }
  });
  loadAutoGroups();
  $('#shortcut-list').addEventListener('click', (e) => { const b = e.target.closest('[data-shortcut-action]'); if (b) beginShortcutCapture(b.dataset.shortcutAction); });
  $('#auto-cleanup-select').addEventListener('change', (e) => saveAutoCleanup({ value: e.target.value }));
  $('#auto-clean-pop-interval').addEventListener('change', (e) => saveAutoCleanup({ value: e.target.value }));
  $('#auto-cleanup-confirm').addEventListener('change', (e) => saveAutoCleanup({ confirm: e.target.value }));
  $$('input[name="auto-clean-confirm"]').forEach((r) => r.addEventListener('change', (e) => { if (e.target.checked) saveAutoCleanup({ confirm: e.target.value }); }));
  $('#auto-clean-trigger').addEventListener('click', (e) => { e.stopPropagation(); const pop = $('#auto-clean-pop'); const open = pop.classList.contains('hidden'); pop.classList.toggle('hidden', !open); $('#auto-clean-trigger').setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.auto-clean-pop-wrap')) { $('#auto-clean-pop')?.classList.add('hidden'); $('#auto-clean-trigger')?.setAttribute('aria-expanded', 'false'); } });
  $('#cleanup-due-go').addEventListener('click', () => answerCleanupDue('clean'));
  $('#cleanup-due-later').addEventListener('click', () => answerCleanupDue('later'));
  $('#cleanup-due-skip').addEventListener('click', () => answerCleanupDue('skip'));
  api.onCleanupDue?.((info) => showCleanupDue(info));
  $('#leftovers-open').addEventListener('click', openRecentLeftovers);
  // Focus view: clicks inside the popped-out item use the same handlers as the list it came from.
  const focusHandlers = { app: [() => onAppsGridClick, () => onAppsGridChange], tweak: [() => onDebloatClick, () => onDebloatChange], cleanup: [() => onCleanupClick, () => onCleanupChange] };
  $('#focus-body').addEventListener('click', (e) => {
    const kind = $('#focus-body').dataset.kind;
    if (e.target.closest('[data-card-details], [data-tweak-details], [data-cleanup-details]')) { closeFocus(); return; }
    focusHandlers[kind]?.[0]()?.(e);
  });
  $('#focus-body').addEventListener('change', (e) => { focusHandlers[$('#focus-body').dataset.kind]?.[1]()?.(e); });
  $('#focus-overlay').addEventListener('click', (e) => { if (e.target.id === 'focus-overlay') closeFocus(); });
  $('#focus-close').addEventListener('click', closeFocus);
  $('#fix-broken').addEventListener('click', openBrokenDialog);
  const closeBroken = () => $('#broken-dialog').classList.add('hidden');
  $('#broken-close').addEventListener('click', closeBroken);
  $('#broken-cancel').addEventListener('click', closeBroken);
  $('#broken-all').addEventListener('click', () => { state.brokenPick = new Set((state.installed || []).filter((x) => x.broken && x.registryPath).map((x) => x.registryPath)); renderBrokenDialog(); });
  $('#broken-none').addEventListener('click', () => { state.brokenPick = new Set(); renderBrokenDialog(); });
  $('#broken-dialog').addEventListener('change', (e) => { const cb = e.target.closest('[data-broken-pick]'); if (!cb) return; if (cb.checked) state.brokenPick.add(cb.dataset.brokenPick); else state.brokenPick.delete(cb.dataset.brokenPick); renderBrokenDialog(); });
  $('#broken-dialog').addEventListener('click', (e) => {
    const b = e.target.closest('[data-broken-ignore], [data-broken-unignore]');
    if (b) { setBrokenIgnored(b.dataset.brokenIgnore || b.dataset.brokenUnignore, Boolean(b.dataset.brokenIgnore)); return; }
    const rowEl = e.target.closest('.broken-row:not(.is-ignored)');
    if (rowEl && !e.target.closest('input, button')) rowEl.querySelector('[data-broken-pick]')?.click();
  });
  $('#broken-remove').addEventListener('click', () => {
    const chosen = (state.installed || []).filter((x) => x.broken && state.brokenPick?.has(x.registryPath));
    if (!chosen.length) return;
    closeBroken();
    removeBrokenEntries(chosen, { confirmed: true });
  });
  $('#reinstall-close').addEventListener('click', () => $('#reinstall-dialog').classList.add('hidden'));
  $('#reinstall-done').addEventListener('click', () => $('#reinstall-dialog').classList.add('hidden'));
  $('#reinstall-services').addEventListener('click', () => api.openSystemTool('services'));
  $('#reinstall-tasks').addEventListener('click', () => api.openSystemTool('tasks'));
  $('#reinstall-startup').addEventListener('click', () => api.openSystemTool('startup'));
  $('#extension-close').addEventListener('click', closeExtensionDialog);
  $('#extension-cancel').addEventListener('click', closeExtensionDialog);
  $('#extension-go').addEventListener('click', addExtensionToBrowsers);
  $('#extension-undo').addEventListener('click', undoExtensionAdd);
  $('#extension-targets').addEventListener('click', (e) => { if (e.target.closest('#extension-firefox') && state.extensionDialog?.item?.website) openLink(state.extensionDialog.item.website); });
  api.getExtensionBrowsers?.().then((r) => { state.extensionAdds = r?.added || {}; }).catch(() => {});
  $('#leftovers-close').addEventListener('click', closeLeftovers);
  $('#leftovers-cancel').addEventListener('click', closeLeftovers);
  $('#leftovers-backups').addEventListener('click', () => api.openLeftoverBackups());
  $('#leftovers-remove').addEventListener('click', removeSelectedLeftovers);
  $('#leftovers-list').addEventListener('change', (e) => { const cb = e.target.closest('[data-leftover]'); if (!cb || !state.leftovers) return; if (cb.checked) state.leftovers.selected.add(cb.dataset.leftover); else state.leftovers.selected.delete(cb.dataset.leftover); renderLeftovers(); });
  $('#leftovers-pick').addEventListener('click', (e) => { const b = e.target.closest('[data-recent-uninstall]'); if (b) scanLeftovers(state.recentUninstalls[Number(b.dataset.recentUninstall)]); });
  $('#profiles-toggle').addEventListener('click', (e) => { e.stopPropagation(); setProfilesOpen(!$('.sidebar').classList.contains('profiles-open')); });
  $('#profile-list').addEventListener('click', () => { if (document.documentElement.dataset.layout !== 'classic') setProfilesOpen(false); });
  $('#plan-basket-toggle').addEventListener('click', () => setBasketOpen(!$('.app-shell').classList.contains('basket-open')));
  document.addEventListener('click', (e) => {
    if ($('.sidebar').classList.contains('profiles-open') && !e.target.closest('#profile-list, #profiles-toggle')) setProfilesOpen(false);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.focus && $('#modal-backdrop').classList.contains('hidden')) { e.stopImmediatePropagation(); closeFocus(); return; } }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setProfilesOpen(false); setBasketOpen(false); if (state.groupEditor) closeGroupEditor(); } });
  let fitTimer = 0; window.addEventListener('resize', () => { window.clearTimeout(fitTimer); fitTimer = window.setTimeout(fitDockNav, 120); });
  $$('input[name="layout-choice"]').forEach((input) => input.addEventListener('change', updateAppearanceSaveState));
  $('#cancel-operation').addEventListener('click', cancelCurrentOperation);
  $('#pause-operation').addEventListener('click', () => { if (!state.installing) return; setPaused(!state.paused); });
  $('#help-button').addEventListener('click', () => { if (setView('guides')) showGuide('first-install'); });
  $('#watch-welcome-guide').addEventListener('click', () => startWelcomeTour());
  $('#welcome-tour-next').addEventListener('click', () => advanceWelcomeTour(1));
  $('#welcome-tour-back').addEventListener('click', () => advanceWelcomeTour(-1));
  $('#welcome-tour-skip').addEventListener('click', skipWelcomeTour);
  $('#welcome-tour-close').addEventListener('click', skipWelcomeTour);
  window.addEventListener('resize', () => { if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour()); });
window.addEventListener('orientationchange', () => { if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour()); });
  window.visualViewport?.addEventListener('resize', () => { if (state.welcomeGuideActive) window.requestAnimationFrame(() => placeWelcomeTour()); });
  window.visualViewport?.addEventListener('scroll', () => { if (state.welcomeGuideActive) placeWelcomeTour(); });
  window.addEventListener('scroll', () => { if (state.welcomeGuideActive) placeWelcomeTour(); }, true);
  $('#plan-close').addEventListener('click', () => setPlanClosed(true));
  $('#plan-reopen').addEventListener('click', () => setPlanClosed(false));
  $('#clear-search').addEventListener('click', () => { state.search = ''; $('#search-input').value = ''; if (state.category !== 'installed' && activeFilterCount()) { for (const g of FILTER_GROUPS) state.filters[g].clear(); saveListPrefs(); } if (state.category === 'installed') renderApps(); else selectCategory('all'); });
  $('#modal-backdrop').addEventListener('click', (e) => { if (e.target.id === 'modal-backdrop') { if (state.modalCancelHandler) state.modalCancelHandler(); else $('#modal-backdrop').classList.add('hidden'); } });
  $('#install-config-backdrop').addEventListener('click', (e) => { if (e.target.id === 'install-config-backdrop') $('#install-config-backdrop').classList.add('hidden'); });
  $$('[data-open-guide]').forEach((b) => b.addEventListener('click', () => { if (setView('guides')) showGuide(b.dataset.openGuide); }));
  $('#scan-installed').addEventListener('click', scanInstalled); $('#scan-updates').addEventListener('click', scanUpdates); $('#update-all').addEventListener('click', () => setInstalledTab('updates'));
  $$('#installed-subtabs .installed-subtab').forEach((button) => button.addEventListener('click', () => setInstalledTab(button.dataset.installedTab)));
  $$('#tuneup-tabs [data-tuneup-tab]').forEach((button) => button.addEventListener('click', () => setTuneupTab(button.dataset.tuneupTab)));
  $('#tuneup-tabs').addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const i = TUNEUP_TABS.indexOf(state.tuneupTab); const n = TUNEUP_TABS.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : (i + (event.key === 'ArrowRight' ? 1 : -1) + n) % n;
    event.preventDefault(); setTuneupTab(TUNEUP_TABS[next]); $(`#tuneup-tabs [data-tuneup-tab="${TUNEUP_TABS[next]}"]`).focus();
  });
  $('#updates-check').addEventListener('click', () => scanUpdates());
  $('#updates-select-all').addEventListener('click', () => { visibleUpdates().filter((item) => !pinFor(item.id)).forEach((item) => state.updateSelection.add(updateKey(item))); renderUpdates(); });
  $('#updates-select-none').addEventListener('click', () => { state.updateSelection.clear(); renderUpdates(); });
  $('#update-selected').addEventListener('click', updateSelected);
  $('#updates-list').addEventListener('change', (e) => {
    const box = e.target.closest('[data-update-select]'); if (!box) return;
    if (box.checked) state.updateSelection.add(box.dataset.updateSelect); else state.updateSelection.delete(box.dataset.updateSelect);
    renderUpdates();
  });
  $('#updates-list').addEventListener('click', (e) => {
    if (e.target.closest('button,input,a')) { handleInventoryButton(e); return; }
    // Clicking anywhere on a row toggles its checkbox.
    const row = e.target.closest('.update-row'); const box = row?.querySelector('[data-update-select]'); if (!box) return;
    box.checked = !box.checked; box.dispatchEvent(new Event('change', { bubbles: true }));
  });
  $('#installed-companions').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-companion-check]'); if (!cb) return;
    const picks = getCompanionSelection(cb.dataset.companionCheck);
    if (cb.checked && !picks.includes(cb.value)) picks.push(cb.value);
    if (!cb.checked) state.companionSelections[cb.dataset.companionCheck] = picks.filter((id) => id !== cb.value);
    updateCompanionActions(cb.dataset.companionCheck, e.currentTarget);
  });
  $('#installed-companions').addEventListener('click', (e) => {
    const addPicks = e.target.closest('[data-add-companions]'); const openPicks = e.target.closest('[data-open-companions]'); const scan = e.target.closest('#scan-installed-companions');
    if (addPicks) { addSelectedCompanionApps(addPicks.dataset.addCompanions); return; }
    if (openPicks) { openSelectedCompanionLinks(openPicks.dataset.openCompanions); return; }
    if (scan) scanInstalled();
  });
  $('#refresh-history').addEventListener('click', loadHistory);
  $('#move-local-data').addEventListener('click', async () => {
    const accepted = await askModal({ title: 'Move OpenCrate local data?', body: 'Choose a parent folder. OpenCrate will create an OpenCrate subfolder, copy and verify your preferences, installation history and persistent data, then use the new location after restart. The previous data folder is kept as a backup. Temporary caches are recreated. This does not move installed third-party applications.', confirmText: 'Choose destination', icon: '⇢' });
    if (!accepted) return;
    const button = $('#move-local-data'); button.disabled = true; $('#local-data-status').textContent = 'Choose a destination folder…';
    try { const result = await api.moveLocalData(); if (result.canceled) { $('#local-data-status').textContent = 'Move cancelled. Existing data remains unchanged.'; return; } if (!result.ok) { $('#local-data-status').textContent = result.message; notify(result.message, 'error'); return; } $('#local-data-path').textContent = result.path; $('#local-data-status').textContent = result.message; notify('Local data copied and verified. Restarting OpenCrate…', 'success'); window.setTimeout(() => api.restartApp(), 1200); }
    catch (error) { $('#local-data-status').textContent = error.message; notify(error.message, 'error'); }
    finally { button.disabled = false; }
  });
  $('#history-list').addEventListener('click', (e) => { const save = e.target.closest('[data-save-group]'); const up = e.target.closest('[data-group-update]'); const rep = e.target.closest('[data-group-repair]'); const un = e.target.closest('[data-group-uninstall]'); const del = e.target.closest('[data-delete-history-group]'); if (del) { deleteHistoryGroup(del.dataset.deleteHistoryGroup); return; } if (save) renameGroup(save.dataset.saveGroup); if (up) doGroupAction(up.dataset.groupUpdate, 'update'); if (rep) doGroupAction(rep.dataset.groupRepair, 'repair'); if (un) doGroupAction(un.dataset.groupUninstall, 'uninstall'); });
  $('#debloat-select-all').addEventListener('click', () => { state.debloatSelection = new Set(state.debloat.filter((x) => x.risk !== 'High' && !(x.applied && !x.action)).map((x) => x.id)); renderDebloat(); });
  $('#debloat-clear').addEventListener('click', () => { state.debloatSelection.clear(); renderDebloat(); });
  $('#debloat-grid').addEventListener('change', onDebloatChange = (e) => { const cb = e.target.closest('[data-debloat-check]'); if (!cb) return; if (cb.checked) state.debloatSelection.add(cb.dataset.debloatCheck); else state.debloatSelection.delete(cb.dataset.debloatCheck); $('#debloat-apply').disabled = !state.debloatSelection.size; });
  $('#debloat-apply').addEventListener('click', applyDebloatSelection);
  $$('[data-tweak-preset]').forEach((b) => b.addEventListener('click', () => selectTweakPreset(b.dataset.tweakPreset)));
  $('#prefs-grid').addEventListener('change', (e) => { const cb = e.target.closest('[data-pref]'); if (cb) togglePreference(cb.dataset.pref, cb.checked); });
  $('#prefs-refresh').addEventListener('click', () => { state.prefsLoaded = false; loadPreferences(); });
  $('#dns-apply').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setDns({ provider: $('#dns-select').value }), loadDns));
  $('#monitor-pause')?.addEventListener('click', (e) => { mon.paused = !mon.paused; e.currentTarget.setAttribute('aria-pressed', String(mon.paused)); e.currentTarget.textContent = mon.paused ? 'Resume' : 'Pause'; });
  $('#monitor-copy')?.addEventListener('click', async () => { const text = specsText(); if (!text) { notify('System specs are still loading.', 'info'); return; } try { await navigator.clipboard.writeText(text); notify('System specs copied. Paste them into a forum post or bug report.', 'success'); } catch { notify('Clipboard unavailable.', 'error'); } });
  $('#proc-search')?.addEventListener('input', renderProcesses);
  $('#proc-sort')?.addEventListener('change', (e) => { mon.procSort = e.target.value; loadProcesses(); });
  $('#proc-table')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-proc-end], [data-proc-kill]'); if (!b) return;
    const force = b.hasAttribute('data-proc-kill'); const pid = b.dataset.procEnd || b.dataset.procKill; const name = b.dataset.procName;
    if (force && !window.confirm(`Force ${name} to quit? Unsaved work in it will be lost.`)) return;
    b.disabled = true; const r = await api.endProcess(pid, name, force).catch((error) => ({ ok: false, message: error.message }));
    notify(r?.message || 'Done.', r?.ok ? 'success' : 'error'); window.setTimeout(loadProcesses, 600);
  });
  $('#startup-refresh')?.addEventListener('click', loadStartupAndServices);
  $('#startup-list')?.addEventListener('change', async (e) => {
    const t = e.target.closest('[data-startup-toggle]'); if (!t) return; t.disabled = true;
    const r = await api.setStartupApp(t.dataset.startupToggle, t.checked).catch((error) => ({ ok: false, message: error.message }));
    if (!r?.ok) t.checked = !t.checked; t.disabled = false; notify(r?.message || 'Done.', r?.ok ? 'success' : 'error'); if (r?.items) renderStartup(r);
  });
  $('#startup-list')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-startup-remove]'); if (!b) return; b.disabled = true;
    const r = await api.removeStartupApp(b.dataset.startupRemove).catch((error) => ({ ok: false, message: error.message }));
    notify(r?.message || 'Done.', r?.ok ? 'success' : 'error'); if (r?.items) renderStartup(r); else b.disabled = false;
  });
  $('#services-list')?.addEventListener('change', async (e) => {
    const t = e.target.closest('[data-service-toggle]'); if (!t) return; t.disabled = true;
    const r = await api.setService(t.dataset.serviceToggle, t.checked).catch((error) => ({ ok: false, message: error.message }));
    if (!r?.ok) t.checked = !t.checked; t.disabled = false; notify(r?.message || 'Done.', r?.ok ? 'success' : (r?.declined ? 'info' : 'error'));
    const sv = await api.getServices().catch(() => null); if (sv) renderServices(sv);
  });
  $('#repair-grid')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-repair]'); if (!b) return; b.disabled = true; const label = b.textContent; b.textContent = 'Running…';
    const r = await api.runRepair(b.dataset.repair).catch((error) => ({ ok: false, message: error.message }));
    b.disabled = false; b.textContent = label; notify(r?.message || 'Done.', r?.ok ? 'success' : (r?.declined ? 'info' : 'error'));
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && mon.timer) monitorTick(); });
  window.addEventListener('resize', () => { if (mon.timer) layoutMonitorGrid(); });
  $('#launcher-menu-toggle')?.addEventListener('change', (e) => setLauncherShortcut('menu', e.target));
  $('#launcher-desktop-toggle')?.addEventListener('change', (e) => setLauncherShortcut('desktop', e.target));
  $('#launcher-dock-toggle')?.addEventListener('change', (e) => setLauncherShortcut('dock', e.target));
  $('#power-profile-apply')?.addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setPowerPlan({ profile: $('#power-profile-select').value }), loadPowerProfile));
  $('#mpo-apply').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setMultiplaneOverlay({ mode: $('#mpo-select').value }), (r) => { if (r.mode) $('#mpo-select').value = r.mode; }));
  $('#power-plan-add').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setPowerPlan({ action: 'add' }), loadPowerPlan));
  $('#power-plan-remove').addEventListener('click', (e) => runSystemControl(e.currentTarget, () => api.setPowerPlan({ action: 'remove' }), loadPowerPlan));
  $('#cleanup-scan').addEventListener('click', scanCleanup);
  $('#cleanup-run').addEventListener('click', runCleanup);
  $('#cleanup-select-all').addEventListener('click', () => { state.cleanup.forEach((t) => state.cleanupSelection.add(t.id)); renderCleanup(); });
  $('#cleanup-clear').addEventListener('click', () => { state.cleanupSelection.clear(); renderCleanup(); });
  $('#cleanup-list').addEventListener('click', onCleanupClick = (e) => {
    const eye = e.target.closest('[data-cleanup-details]');
    if (eye) { toggleFocus('cleanup', eye.dataset.cleanupDetails); return; }
    if (hasSelectedText() || e.target.closest('input, button, a')) return;
    const box = e.target.closest('.cleanup-item')?.querySelector('[data-cleanup-check]');
    if (box && !box.disabled) box.click();
  });
  $('#cleanup-list').addEventListener('change', onCleanupChange = (e) => { const cb = e.target.closest('[data-cleanup-check]'); if (!cb) return; if (cb.checked) state.cleanupSelection.add(cb.dataset.cleanupCheck); else state.cleanupSelection.delete(cb.dataset.cleanupCheck); renderCleanup(); });
  // Tune-up: clicking anywhere on a preference, startup-app or service card flips its switch,
  // the same as the Settings cards.
  for (const sel of ['#prefs-grid', '#startup-list', '#services-list']) {
    $(sel)?.addEventListener('click', (e) => {
      if (hasSelectedText() || e.target.closest('button, a, input, select, textarea, label.switch, summary, [contenteditable="true"]')) return;
      const card = e.target.closest('.pref-row, .startup-row');
      const checkbox = card?.querySelector('.switch input[type="checkbox"]');
      if (checkbox && !checkbox.disabled && !card.classList.contains('busy')) checkbox.click();
    });
  }
  $('#view-settings').addEventListener('click', (e) => {
    if (hasSelectedText() || e.target.closest('button, a, input, select, textarea, label.switch, [contenteditable="true"]')) return;
    const card = e.target.closest('.settings-card');
    const checkbox = card?.querySelector('.switch input[type="checkbox"]');
    if (checkbox && !checkbox.disabled) checkbox.click();
  });
  $('#debloat-grid').addEventListener('click', onDebloatClick = (e) => {
    const undo = e.target.closest('[data-undo-debloat]');
    if (undo) { e.preventDefault(); undoDebloat(undo.dataset.undoDebloat); return; }
    if (hasSelectedText()) { e.preventDefault(); return; }
    const eye = e.target.closest('[data-tweak-details]');
    if (eye) { toggleFocus('tweak', eye.dataset.tweakDetails); return; }
    if (e.target.closest('label, input, button, a, [contenteditable="true"]')) return;
    const card = e.target.closest('.debloat-card');
    const checkbox = card?.querySelector('[data-debloat-check]');
    if (checkbox && !checkbox.disabled) checkbox.click();
  });
  $('#launch-login-toggle').addEventListener('change', async (e) => { const r = await api.setLaunchAtLogin(e.target.checked); if (!r.ok) { e.target.checked = !e.target.checked; notify(r.message, 'error'); } else { state.settings.launchAtLogin = r.enabled; notify(r.message, 'success'); } });
  $('#startup-updates-toggle').addEventListener('change', async (e) => { const r = await api.setStartupUpdateCheck(e.target.checked); if (!r.ok) { e.target.checked = !e.target.checked; notify(r.message, 'error'); } else { state.settings.startupUpdateCheckEnabled = r.enabled; notify(r.message, 'success'); } });
  $('#accept-update-restart-risk-toggle').addEventListener('change', async (e) => { const requested = e.target.checked; e.target.disabled = true; try { const r = await api.setUpdateRestartConsent(requested); if (!r.ok) { e.target.checked = !requested; notify(r.message || 'Could not save restart-risk consent.', 'error'); } else { state.settings.acceptUpdateRestartRisk = r.enabled; notify(r.message, 'success'); } } catch (error) { e.target.checked = !requested; notify(error.message || 'Could not save restart-risk consent.', 'error'); } finally { e.target.disabled = false; } });
  ['theme-select','ui-scale','text-size-select','density-select','language-select'].forEach((id) => $(`#${id}`).addEventListener('change', updateAppearanceSaveState));
  $('#ui-scale').addEventListener('input', (e) => { $('#ui-scale-value').textContent = `${e.target.value}%`; updateAppearanceSaveState(); });
  $('#save-appearance').addEventListener('click', () => saveAppearance());
  $('#discard-appearance').addEventListener('click', resetAppearanceDraft);
  $('#settings-save-leave').addEventListener('click', () => saveAppearance({ navigateAfter: true }));
  $('#settings-leave-discard').addEventListener('click', leaveSettingsWithoutSaving);
  $('#settings-stay').addEventListener('click', stayInSettings);
  $('#app-update-check').addEventListener('click', checkOpenCrateUpdate);
  $('#repair-opencrate').addEventListener('click', runOpenCrateRepair);
  $('#repair-dependencies').addEventListener('click', launchDependencyRepair);
  $('#uninstall-opencrate').addEventListener('click', uninstallOpenCrate);
  $('#uninstall-close').addEventListener('click', () => $('#uninstall-backdrop').classList.add('hidden'));
  $('#uninstall-cancel').addEventListener('click', () => $('#uninstall-backdrop').classList.add('hidden'));
  $('#uninstall-confirm').addEventListener('click', confirmUninstallOpenCrate);
  $('#community-copy-invite').addEventListener('click', copyCommunityInvite);
  $('#community-open-invite').addEventListener('click', openCommunityInvite);
  $('#community-discord').addEventListener('click', openCommunityInvite);
  wireSupport();
  $('#plan-clear-all').addEventListener('click', clearPlan);
  wirePlanScroller();
  $('#repair-toggle').addEventListener('click', () => setRepairExpanded($('#repair-toggle').getAttribute('aria-expanded') !== 'true'));
  $('#view-about').addEventListener('click', (e) => {
    const link = e.target.closest('a[data-external-link]');
    if (!link) return;
    e.preventDefault();
    openLink(link.href);
  });
  document.addEventListener('keydown', (e) => { if (state.welcomeGuideActive && e.key === 'Escape') { e.preventDefault(); skipWelcomeTour(); return; } if (handleShortcutKey(e)) return; if (e.key === 'Escape') { if (!$('#settings-unsaved-backdrop').classList.contains('hidden')) { stayInSettings(); return; } if (state.modalCancelHandler) state.modalCancelHandler(); else $('#modal-backdrop').classList.add('hidden'); $('#install-config-backdrop').classList.add('hidden'); $('#uninstall-backdrop').classList.add('hidden'); } });
  api.onInstallLog(({ appId, text }) => { appendOutput(text, { scroll: true }); const item = appById(appId); if (item) $('#drawer-status').textContent = state.paused ? `Pause requested · finishing ${item.name}…` : `Installing ${item.name}…`; });
  api.onPackageActionLog(({ packageId, action, text }) => { appendOutput(text, { scroll: true }); $('#drawer-status').textContent = `${action === 'repair' ? 'Repairing' : (action === 'uninstall' ? 'Uninstalling' : 'Updating')} ${packageId}…`; });
  wirePower(); wireGuides(); wireAbout(); wireCrate(); wireInsights(); wireCatalogUpdates(); wireMigration(); wireAppCare(); wireExtras(); wireLinuxTools(); wireNetwork();
}

// Last-resort handler: a rejected request (for example a Windows-only feature
// or a locked data file) is shown to the user instead of failing silently.
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  const message = String(reason?.message || reason || 'Unknown error.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  console.error(reason);
  notify(`Action failed: ${message}`, 'error');
  event.preventDefault();
});

async function init() {
  try {
    state.catalog = await api.getCatalog();
    attachEvents(); renderProfiles(); renderCategories(); renderApps(); renderPlan(); renderResources(); renderGuides();
    // Load saved appearance before the potentially slow WinGet availability check.
    await loadSettings();
    loadCatalogUpdateState(); applyCatalogTranslations();
    if (IS_LINUX) loadMigrateTry().then(() => renderApps()).catch(() => {});
    state.systemStatus = await api.getSystemStatus();
    // On Linux the install engine is Flatpak/the package manager; "winget" means "ready to install" here.
    if (IS_LINUX) state.systemStatus.winget = Boolean(state.systemStatus.supported);
    setSystemStatus(state.systemStatus); wireSupport();
    if (!state.systemStatus.winget) notify(state.systemStatus.message, 'error');
    window.setTimeout(() => { checkInterruptedRun().catch(() => {}); }, 2500);
    const startup = await api.isStartupLaunch();
    if (startup && state.settings.startupUpdateCheckEnabled) await startupCheckIfNeeded();
    // Initial inventory so catalog apps already on this PC show Repair / Update / Remove.
    else if (state.systemStatus.winget) scanInstalled().then(() => (state.installedScanned ? scanUpdates({ quiet: true }) : null)).catch(() => {});
    if (!state.settings.experienceLevel) window.setTimeout(async () => { await chooseExperienceLevel(); if (!state.settings.welcomeGuideCompleted && !state.welcomeGuideActive) startWelcomeTour(); }, 450);
    else if (!state.settings.welcomeGuideCompleted && !state.welcomeGuideActive) window.setTimeout(() => { if (!state.welcomeGuideActive) startWelcomeTour(); }, 650);
    window.setTimeout(() => { loadDownloadCounts(); startupAppUpdateCheck(); }, 1500);
  } catch (e) { console.error(e); notify(`OpenCrate failed to initialize: ${e.message}`, 'error'); }
}
init();
