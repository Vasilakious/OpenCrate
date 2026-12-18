'use strict';
// Card details, monkey mode, browser extensions, focus view, leftovers, automatic cleanup and update groups.
// "More details" block on an app card (👁). In Simple mode this also reveals the parts the
// simple card hides (strength, tags, notices and companion picks).
function cardDetailsBlock(item) {
  const host = (() => { try { return new URL(item.website).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  const dl = state.downloadCounts?.[item.id];
  const rows = [
    ['Install', IS_LINUX ? (item.installId ? `Flathub · ${item.installId}${item.packages ? ' (or your distribution\'s package)' : ''}` : item.packages ? `Your distribution · ${Object.entries(item.packages).map(([f, p]) => `${f}: ${p}`).join(' · ')}` : (item.manual ? 'Manual download from the publisher' : 'Publisher download')) : (item.installId ? `WinGet · ${item.installId}` : (item.manual ? 'Manual download from the publisher' : 'Publisher download'))],
    host ? ['Website', host] : null,
    dl?.count ? ['Downloads', IS_LINUX ? `${Number(dl.count).toLocaleString(state.settings?.appearance?.language || 'en')} installs from Flathub` : `${Number(dl.count).toLocaleString(state.settings?.appearance?.language || 'en')} (Chocolatey package “${dl.packageId}”)`] : null
  ].filter(Boolean);
  return `<dl class="card-details">${rows.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`;
}

// ---- Monkey mode (explain like I'm 5) — replaced with real texts below ----
const ELI5 = {
 "tweak": {
  "consumer-suggestions": "Windows sometimes shows little adverts for apps. This asks it to stop.",
  "tailored-experiences": "Windows looks at how you use your PC to pick tips and ads for you. This tells it not to.",
  "advertising-id": "Your PC has a secret name tag that helps apps show you ads. This hides the name tag.",
  "game-dvr": "Windows keeps a hidden camera recording your games in case you want a clip. This switches the camera off so games run a bit smoother.",
  "widgets-button": "Hides the little news-and-weather button on your taskbar.",
  "search-highlights": "Stops the search box from showing fun pictures and suggestions of the day.",
  "remove-bing-news": "Removes the News app for you. You can get it back from the Microsoft Store.",
  "remove-bing-weather": "Removes the Weather app for you. You can get it back from the Microsoft Store.",
  "remove-gethelp": "Removes the Get Help app. You can still find help on Microsoft’s website.",
  "remove-getstarted": "Removes the Tips app that shows you how to use Windows.",
  "remove-solitaire": "Removes the card games app. You can reinstall it any time.",
  "remove-clipchamp": "Removes the Clipchamp video editor. You can reinstall it from the Store.",
  "remove-feedbackhub": "Removes the app for sending feedback to Microsoft.",
  "show-file-extensions": "Shows the end of file names, like .jpg or .exe, so you can tell what a file really is. It helps you spot sneaky files.",
  "transparency-effects": "Makes windows solid instead of see-through. It looks plainer but can be a tiny bit faster.",
  "spotlight-content": "Stops the lock screen from showing suggestion boxes on top of its pictures.",
  "settings-suggestions": "Stops the Settings app from showing suggestions.",
  "welcome-promotions": "Stops the “welcome!” screens that show up after Windows updates.",
  "third-party-suggestions": "Stops Windows from suggesting apps made by other companies.",
  "explorer-search-suggestions": "Stops File Explorer from showing your old searches in a pop-up.",
  "explorer-recent-files": "Stops File Explorer from showing the files and folders you opened lately.",
  "explorer-sync-notifications": "Stops File Explorer from showing adverts for cloud storage.",
  "task-view-button": "Hides the button that shows all your open windows. You can still press Windows + Tab.",
  "legacy-chat-button": "Hides the old chat button on the taskbar.",
  "remove-phone-link": "Removes the app that connects your phone to your PC.",
  "remove-windows-maps": "Removes the Maps app.",
  "remove-microsoft-365-app": "Removes the Microsoft 365 app that collects Office shortcuts. Office itself stays.",
  "remove-mixed-reality-portal": "Removes the app for VR headsets. Only useful if you have a Windows Mixed Reality headset.",
  "remove-copilot-app": "Removes the Copilot AI helper app.",
  "remove-outlook-new": "Removes the new Outlook email app for you.",
  "remove-3d-viewer": "Removes the app that shows 3D models.",
  "restore-point-create": "Takes a “save game” of Windows settings first. If something goes wrong later, you can load it to go back.",
  "component-cleanup-run": "Throws away old copies of Windows update pieces that are no longer needed, to free space. You can’t undo it, but it is safe.",
  "activity-history-off": "Stops Windows from keeping a diary of what you open and do.",
  "consumer-features-off": "Stops Windows from installing suggested apps and games by itself.",
  "telemetry-off": "Windows sends Microsoft notes about how it is working. This makes those notes as small as possible.",
  "location-tracking-off": "Stops apps and Windows from knowing where you are.",
  "delivery-optimization-off": "Stops your PC from sharing Windows updates with other computers on the internet.",
  "device-metadata-off": "Stops Windows from downloading extra apps when you plug in things like printers.",
  "wpbt-off": "Some computers carry a hidden program that installs itself into Windows. This stops it. Only for people who know they want this.",
  "end-task-taskbar": "Adds an “End task” button when you right-click a stuck app on the taskbar, so you can close it fast.",
  "hibernation-off": "Turns off deep sleep and frees the big file it uses. Your PC can still sleep normally.",
  "background-apps-off": "Stops Store apps from running when you are not using them.",
  "storage-sense-off": "Stops Windows from deleting old files on its own to save space.",
  "reserved-storage-off": "Gives back the space Windows keeps aside for updates. Updates might need more room later.",
  "visual-effects-performance": "Turns off fancy animations and shadows so slower PCs feel faster.",
  "utc-time": "Only for PCs that also run Linux. It stops the clock jumping when you switch systems.",
  "classic-context-menu": "Brings back the full right-click menu from Windows 10, without “Show more options”.",
  "home-gallery-hide": "Hides the Home and Gallery pages in File Explorer.",
  "notifications-calendar-off": "Hides the notification and calendar panel by the clock.",
  "teredo-off": "Turns off an old internet tunnel that some games and apps used. Most people never need it.",
  "prefer-ipv4": "Tells your PC to use the older, more common internet address type first. It can fix some slow connections.",
  "ipv6-off": "Turns off the newer internet address type. Only do this if something is broken because of it.",
  "edge-debloat": "Turns off extra features and adverts inside the Edge browser.",
  "brave-debloat": "Turns off extras inside Brave, like its crypto wallet and rewards.",
  "windows-ai-off": "Turns off Copilot and Recall, Windows’ AI helpers that can take snapshots of your screen."
 },
 "cleanup": {
  "user-temp": "Scraps that apps leave behind while they work. Throwing them away is like emptying your desk drawer.",
  "windows-temp": "The same kind of scraps, but from Windows itself.",
  "prefetch": "Notes Windows keeps to open apps faster. If you delete them, Windows writes new ones.",
  "recycle-bin": "Empties the Recycle Bin for good. Things in it can’t come back after this.",
  "thumbnail-cache": "Little preview pictures of your files. Windows simply makes new ones.",
  "windows-update-cache": "Old Windows update boxes that were already unpacked. Safe to throw away.",
  "delivery-optimization": "Copies of updates kept to share with other PCs. Safe to throw away."
 },
 "pref": {
  "bsod-verbose": "When Windows crashes, it shows more details on the blue screen so you can find out why.",
  "dark-theme": "Makes Windows dark instead of white. Easier on your eyes at night.",
  "long-paths": "Lets files have very long addresses. Some developer tools need this.",
  "file-extensions": "Shows the end of file names, like .jpg or .exe.",
  "hidden-files": "Shows files that Windows normally keeps hidden.",
  "game-mode": "Lets Windows focus on your game while you play.",
  "lock-screen-off": "Skips the picture screen before you sign in.",
  "logon-blur": "Makes the sign-in background blurry or clear.",
  "logon-verbose": "Shows what Windows is busy with while it starts up and shuts down.",
  "new-outlook": "Chooses whether Mail and Calendar open the new Outlook app.",
  "mouse-acceleration": "When on, moving the mouse faster makes the pointer travel extra far. Many gamers turn it off.",
  "numlock-startup": "Turns on the number keys automatically when your PC starts.",
  "s0-network": "Lets your laptop stay online while it sleeps.",
  "s3-sleep": "Uses the old, deeper kind of sleep. Only change this if sleep isn’t working well.",
  "scrollbars-visible": "Keeps scroll bars visible all the time instead of hiding them.",
  "settings-home": "Shows or hides the start page of the Settings app.",
  "start-bing-search": "When on, searching in Start also searches the internet with Bing.",
  "start-recommendations": "Shows or hides suggested files and apps in the Start menu.",
  "sticky-keys": "Pressing Shift five times turns on Sticky Keys. This switch controls that shortcut.",
  "battery-percentage": "Shows how much battery is left as a number.",
  "taskbar-centered": "Puts the taskbar icons in the middle, or on the left like older Windows.",
  "taskbar-search": "Shows or hides the search icon on the taskbar.",
  "taskbar-task-view": "Shows or hides the button that shows all your open windows.",
  "window-snapping": "Lets you drag windows to the screen edges so they fill half of it."
 },
 "setting": {
  "experience-select": "Simple shows only the main things. Advanced shows every button, like a cockpit.",
  "download-counts-toggle": "Shows roughly how popular each app is, by counting downloads on one website.",
  "toasts-toggle": "Little messages that pop up in the corner to tell you something happened.",
  "close-action-select": "What happens when you click the X: close OpenCrate for real, or let it keep a little eye open in the corner of the taskbar.",
  "auto-cleanup-select": "OpenCrate can tidy up scrap files for you every week or month.",
  "app-update-mode": "How OpenCrate gets its own new versions: by itself, after asking you, or only when you check.",
  "app-update-beta": "Beta versions are early versions. They are newer but may have small bugs.",
  "accept-update-restart-risk-toggle": "Some app updates may need your PC to restart. This says “that’s okay” once, so OpenCrate doesn’t ask every time.",
  "startup-updates-toggle": "When your PC starts, OpenCrate starts too and checks whether your apps have updates.",
  "console-enabled-toggle": "Shows the behind-the-scenes text of what OpenCrate is doing. Useful for curious people."
 }
};
// Monkey mode (Settings only): anything even slightly complicated is explained like you're five.
function eli5Text(kind, id, text) { return state.settings?.monkeyMode && ELI5[kind]?.[id] ? `🐵 ${ELI5[kind][id]}` : text; }
function applyMonkeyMode() {
  const on = Boolean(state.settings?.monkeyMode);
  document.documentElement.dataset.monkey = on ? 'on' : 'off';
  // Settings descriptions: swap in the simple version, remember the original.
  for (const [controlId, simple] of Object.entries(ELI5.setting)) {
    const card = document.getElementById(controlId)?.closest('.settings-card'); const p = card?.querySelector('.settings-copy p');
    if (!p) continue;
    if (!p.dataset.original) p.dataset.original = p.innerHTML;
    if (on) p.textContent = `🐵 ${simple}`; else p.innerHTML = p.dataset.original;
  }
  if (state.debloat?.length) renderDebloat();
  if (state.cleanup?.length) renderCleanup();
  if (state.prefs?.length) renderPreferences();
}

// ---- Browser plugins: add to the browser (1.5.8) ----
// OpenCrate writes the browser's own "external extension" key; the browser then asks
// the user to enable it on its next start. Firefox has no such route, so it gets a link.
async function openExtensionDialog(id) {
  const item = (state.catalog.browserExtensions || []).find((x) => x.id === id); if (!item) return;
  state.extensionDialog = { item, browsers: null };
  $('#extension-dialog').classList.remove('hidden');
  $('#extension-title').textContent = `Add ${item.name} to your browser`;
  $('#extension-status').textContent = '';
  $('#extension-targets').innerHTML = '<div class="leftovers-scanning"><span class="spinner"></span></div>';
  const r = await api.getExtensionBrowsers().catch(() => null);
  state.extensionAdds = r?.added || state.extensionAdds || {};
  state.extensionDialog.browsers = r?.browsers || {};
  renderExtensionDialog();
}
function renderExtensionDialog() {
  const d = state.extensionDialog; if (!d) return;
  const b = d.browsers || {}; const queued = state.extensionAdds?.[d.item.id] || [];
  const supports = (k) => (d.item.browsers || []).includes(k);
  const chromiumNames = [b.chrome && 'Chrome', b.brave && 'Brave', b.vivaldi && 'Vivaldi'].filter(Boolean);
  const rows = [
    { id: 'chrome', label: chromiumNames.length ? chromiumNames.join(' · ') : 'Chrome · Brave', found: Boolean(b.targets?.chrome), ok: supports('chrome') || supports('brave') },
    { id: 'edge', label: 'Microsoft Edge', found: Boolean(b.targets?.edge), ok: supports('edge') || supports('chrome') }
  ];
  $('#extension-targets').innerHTML = rows.map((r) => `<label class="leftover-row${r.found && r.ok ? '' : ' muted'}"><input type="checkbox" data-ext-target="${r.id}" ${r.found && r.ok && !queued.includes(r.id) ? 'checked' : ''} ${r.found && r.ok ? '' : 'disabled'}><span class="leftover-kind">🌐</span><span class="leftover-copy"><strong>${escapeHtml(r.label)}</strong><small>${queued.includes(r.id) ? 'Queued ✓ — restart the browser and accept its prompt' : r.found ? (r.ok ? 'Installed' : 'Not offered for this browser') : 'Not found on this PC'}</small></span></label>`).join('')
    + (supports('firefox') ? `<button type="button" class="leftover-row ext-firefox" id="extension-firefox"><span></span><span class="leftover-kind">🦊</span><span class="leftover-copy"><strong>Firefox</strong><small>Firefox only installs add-ons from its own page — opens the project page ↗</small></span></button>` : '');
  $('#extension-undo').classList.toggle('hidden', !queued.length);
}
async function addExtensionToBrowsers() {
  const d = state.extensionDialog; if (!d) return;
  const targets = $$('#extension-targets [data-ext-target]:checked').map((x) => x.dataset.extTarget);
  if (!targets.length) { $('#extension-status').textContent = 'Choose at least one browser.'; return; }
  $('#extension-go').disabled = true;
  try {
    const r = await api.addExtensionToBrowser({ id: d.item.id, targets });
    state.extensionAdds = { ...(state.extensionAdds || {}), [d.item.id]: r?.added || [] };
    $('#extension-status').textContent = r?.message || '';
    notify(r?.message || 'Done.', r?.ok ? 'success' : 'error');
    renderExtensionDialog(); renderApps();
  } catch (error) { $('#extension-status').textContent = error.message; }
  finally { $('#extension-go').disabled = false; }
}
async function undoExtensionAdd() {
  const d = state.extensionDialog; if (!d) return;
  try { const r = await api.removeExtensionFromBrowser({ id: d.item.id }); state.extensionAdds = { ...(state.extensionAdds || {}), [d.item.id]: r?.added || [] }; $('#extension-status').textContent = r?.message || ''; renderExtensionDialog(); renderApps(); }
  catch (error) { $('#extension-status').textContent = error.message; }
}
function closeExtensionDialog() { state.extensionDialog = null; $('#extension-dialog').classList.add('hidden'); }

// ---- Focus view (1.5.8): the 👁 button pops the item out into its own centred window ----
let onAppsGridClick, onAppsGridChange, onDebloatClick, onDebloatChange, onCleanupClick, onCleanupChange;
function toggleFocus(kind, id) {
  if (state.focus && state.focus.kind === kind && state.focus.id === id) { closeFocus(); return; }
  state.focus = { kind, id, returnTo: document.activeElement };
  renderFocus();
  const overlay = $('#focus-overlay');
  overlay.classList.remove('hidden', 'is-closing');
  overlay.classList.remove('is-open'); void overlay.offsetWidth; overlay.classList.add('is-open');
  $('#focus-close').focus({ preventScroll: true });
}
function renderFocus() {
  const f = state.focus; if (!f) return;
  let html = '';
  if (f.kind === 'app') { const item = appById(f.id); if (item) html = renderAppCard(item, true); }
  else if (f.kind === 'tweak') { const item = (state.debloat || []).find((x) => x.id === f.id); if (item) html = debloatCard(item, true); }
  else if (f.kind === 'cleanup') { const item = (state.cleanup || []).find((x) => x.id === f.id); if (item) html = cleanupRow(item, true); }
  if (!html) { closeFocus(); return; }
  const body = $('#focus-body');
  // Keep an open companion-picks panel open across re-renders.
  const picksOpen = body.querySelector('.companion-panel')?.open;
  const scroll = $('#focus-stage').scrollTop;
  body.dataset.kind = f.kind;
  body.innerHTML = html;
  if (picksOpen) { const d = body.querySelector('.companion-panel'); if (d) d.open = true; }
  if (f.kind === 'app') wireAppIcons(body);
  $('#focus-stage').scrollTop = scroll;
}
function closeFocus() {
  const f = state.focus; if (!f) return;
  state.focus = null;
  const overlay = $('#focus-overlay');
  overlay.classList.add('is-closing'); overlay.classList.remove('is-open');
  setTimeout(() => { if (!state.focus) { overlay.classList.add('hidden'); overlay.classList.remove('is-closing'); $('#focus-body').innerHTML = ''; } }, 160);
  try { f.returnTo?.focus?.({ preventScroll: true }); } catch { /* element gone */ }
}

// ---- Leftovers from removed apps (1.5.8) ----
async function offerLeftovers(info) {
  const ok = await askModal({ title: `Look for leftovers of ${info.name}?`, body: L('Uninstallers often leave settings folders and registry keys behind. OpenCrate can look for them in AppData, ProgramData, Program Files and the registry. You choose what to remove; folders go to the Recycle Bin and registry keys are backed up first.', 'Removed apps often leave settings and data folders in your home folder (~/.config, ~/.local/share, ~/.cache and Flatpak\'s ~/.var/app). OpenCrate can look for them. You choose what to remove, and folders go to the Trash.'), confirmText: 'Look for leftovers', icon: '🧽' });
  if (ok) scanLeftovers(info);
}
async function openRecentLeftovers() {
  $('#leftovers-dialog').classList.remove('hidden');
  $('#leftovers-title').textContent = 'Leftovers from removed apps';
  $('#leftovers-list').innerHTML = ''; $('#leftovers-remove').disabled = true;
  const r = await api.getRecentUninstalls().catch(() => null);
  state.recentUninstalls = r?.items || [];
  const pick = $('#leftovers-pick'); pick.classList.remove('hidden');
  $('#leftovers-lead').textContent = state.recentUninstalls.length ? 'Choose an app you removed with OpenCrate to look for what it left behind.' : 'Apps you uninstall with OpenCrate appear here, so you can look for what they left behind.';
  pick.innerHTML = state.recentUninstalls.map((x, i) => `<button type="button" class="leftover-app" data-recent-uninstall="${i}"><strong>${escapeHtml(x.name)}</strong><small>${escapeHtml(x.packageId)} · ${escapeHtml(relativeTime(x.at))}</small></button>`).join('');
}
async function scanLeftovers(info) {
  if (!info) return;
  state.leftovers = { info, items: [], selected: new Set(), token: null, busy: true };
  $('#leftovers-dialog').classList.remove('hidden'); $('#leftovers-pick').classList.add('hidden');
  $('#leftovers-title').textContent = `Leftovers of ${info.name}`;
  $('#leftovers-lead').textContent = 'Looking in AppData, ProgramData, Program Files and the registry…';
  $('#leftovers-list').innerHTML = '<div class="leftovers-scanning"><span class="spinner"></span></div>'; $('#leftovers-remove').disabled = true;
  try {
    const r = await api.scanLeftovers(info);
    if (!r?.ok) { $('#leftovers-lead').textContent = r?.message || 'The scan could not run.'; $('#leftovers-list').innerHTML = ''; return; }
    state.leftovers.items = r.items; state.leftovers.token = r.token;
    // Your own data is pre-ticked; machine-wide items (which need admin) are left for you to tick.
    state.leftovers.selected = new Set(r.items.filter((x) => !x.admin).map((x) => x.id));
    $('#leftovers-lead').textContent = r.items.length ? `${r.items.length} item(s) found that match ${info.name}. Review them, untick anything you want to keep, then remove.` : `Nothing was left behind by ${info.name}. 🎉`;
    renderLeftovers();
  } catch (error) { $('#leftovers-lead').textContent = error.message; }
  finally { if (state.leftovers) state.leftovers.busy = false; renderLeftovers(); }
}
function renderLeftovers() {
  const lo = state.leftovers; if (!lo) return;
  $('#leftovers-list').innerHTML = lo.items.map((x) => `<label class="leftover-row${lo.selected.has(x.id) ? ' selected' : ''}"><input type="checkbox" data-leftover="${escapeHtml(x.id)}" ${lo.selected.has(x.id) ? 'checked' : ''}><span class="leftover-kind">${x.kind === 'registry' ? '🗝' : '📁'}</span><span class="leftover-copy"><strong>${escapeHtml(x.path)}</strong><small>${x.app ? `${escapeHtml(x.app)} · ` : ''}${escapeHtml(x.where)}${x.kind === 'folder' ? ` · ${formatBytes(x.bytes)} · ${x.files} file(s)` : ` · ${x.files} subkey(s)`}${x.admin ? ' · 🛡 admin' : ''}</small></span></label>`).join('');
  const count = lo.selected.size;
  $('#leftovers-remove').disabled = !count || lo.busy;
  $('#leftovers-remove').textContent = count ? `Remove selected (${count})` : 'Remove selected';
}
async function removeSelectedLeftovers() {
  const lo = state.leftovers; if (!lo || !lo.selected.size) return;
  const admin = lo.items.some((x) => lo.selected.has(x.id) && x.admin);
  lo.busy = true; renderLeftovers(); $('#leftovers-lead').textContent = admin ? L('Removing… Windows will ask once for administrator approval for the machine-wide items.', 'Removing…') : 'Removing…';
  try {
    const r = await api.removeLeftovers({ token: lo.token, ids: [...lo.selected] });
    const failed = (r?.results || []).filter((x) => !x.ok);
    lo.items = lo.items.filter((x) => !(r?.results || []).some((y) => y.ok && y.id === x.id)); lo.selected = new Set([...lo.selected].filter((id) => lo.items.some((x) => x.id === id)));
    $('#leftovers-lead').textContent = `${r?.message || ''}${failed.length ? ` ${failed.length} could not be removed: ${failed[0].message || 'in use or protected'}.` : ''}`;
    notify(r?.message || 'Done.', failed.length ? 'warning' : 'success');
  } catch (error) { notify(error.message, 'error'); }
  finally { lo.busy = false; renderLeftovers(); }
}
function closeLeftovers() { state.leftovers = null; $('#leftovers-dialog').classList.add('hidden'); }

// ---- Automatic cleanup controls (Settings and the Clean up tab stay in sync) ----
function renderAutoCleanupControls() {
  const interval = state.settings.autoCleanup || 'off'; const confirm = state.settings.autoCleanupConfirm || 'ask';
  if ($('#auto-cleanup-select')) $('#auto-cleanup-select').value = interval;
  if ($('#auto-cleanup-confirm')) { $('#auto-cleanup-confirm').value = confirm; $('#auto-cleanup-confirm').disabled = interval === 'off'; }
  if ($('#auto-clean-pop-interval')) $('#auto-clean-pop-interval').value = interval;
  $$('input[name="auto-clean-confirm"]').forEach((r) => { r.checked = r.value === confirm; r.disabled = interval === 'off'; });
  const label = $('#auto-clean-trigger-label');
  if (label) label.textContent = interval === 'off' ? 'Automatic cleanup: off' : `Automatic cleanup: ${interval === 'weekly' ? 'weekly' : 'monthly'} · ${confirm === 'ask' ? 'ask first' : 'automatic'}`;
}
async function saveAutoCleanup(patch) {
  try {
    const r = await api.setAutoCleanup(patch);
    state.settings.autoCleanup = r.autoCleanup || state.settings.autoCleanup; state.settings.autoCleanupConfirm = r.autoCleanupConfirm || state.settings.autoCleanupConfirm;
    renderAutoCleanupControls();
    if (patch.value !== undefined) notify(patch.value === 'off' ? 'Automatic cleanup turned off.' : `Automatic cleanup set to ${patch.value}.`, 'success');
    else notify(patch.confirm === 'ask' ? 'OpenCrate will ask before each scheduled cleanup.' : 'Scheduled cleanups will run without asking.', 'success');
  } catch (error) { notify(`Could not save this setting: ${error.message}`, 'error'); renderAutoCleanupControls(); }
}
// "Ask me first": main opens the window when a cleanup is due and sends cleanup:due.
async function showCleanupDue() {
  $('#cleanup-due').classList.remove('hidden');
  $('#cleanup-due-size').textContent = 'Measuring…';
  try {
    if (!state.cleanup.length) await loadCleanup();
    const ids = autoCleanupIds();
    const scan = await api.scanCleanup({ ids });
    const bytes = Object.values(scan?.targets || {}).reduce((sum, t) => sum + (t && t.bytes > 0 ? t.bytes : 0), 0);
    $('#cleanup-due-size').textContent = bytes > 0 ? `About ${formatBytes(bytes)} can be freed.` : 'There is little to clean right now.';
  } catch { $('#cleanup-due-size').textContent = ''; }
}
function autoCleanupIds() {
  const ids = (state.cleanup || []).filter((t) => t.auto && !t.elevated).map((t) => t.id);
  return ids.length ? ids : ['user-temp', 'thumbnail-cache'];
}
async function answerCleanupDue(choice) {
  const buttons = ['#cleanup-due-go', '#cleanup-due-later', '#cleanup-due-skip'].map((s) => $(s)); buttons.forEach((b) => { b.disabled = true; });
  try {
    if (choice === 'later') { await api.markAutoCleanupRun({ snooze: true }); notify('OpenCrate will remind you tomorrow.', 'info'); }
    else if (choice === 'skip') { await api.markAutoCleanupRun(); notify('Skipped — the next cleanup is on the usual schedule.', 'info'); }
    else {
      $('#cleanup-due-size').textContent = 'Cleaning…';
      const r = await api.runCleanup({ ids: autoCleanupIds() });
      await api.markAutoCleanupRun();
      if (r?.ok) notify(`Freed ${formatBytes(r.freed || 0)}${r.errors ? ` · ${r.errors} item(s) were in use and skipped` : ''}.`, 'success');
      else notify(r?.message || 'The cleanup could not be completed.', 'warning');
    }
  } catch (error) { notify(error.message, 'error'); }
  finally { buttons.forEach((b) => { b.disabled = false; }); $('#cleanup-due').classList.add('hidden'); }
}

// ---- Auto-update groups (1.5.6) ----
async function loadAutoGroups() {
  try { const r = await api.getAutoUpdateGroups(); if (r?.ok) { state.autoGroups = r.groups || []; state.autoGroupsRunning = Boolean(r.running); if (state.autoGroups.length && !state.autoGroupsTouched) state.autoGroupsOpen = true; renderAutoGroups(); } } catch { /* optional */ }
}
function relativeTime(iso) {
  const t = Date.parse(iso || ''); if (!t) return 'never';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now'; if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60); if (hours < 24) return `${hours} h ago`;
  return new Date(t).toLocaleDateString(state.settings?.appearance?.language || 'en');
}
function renderAutoGroups() {
  const section = $('#auto-groups'); if (!section) return;
  const groups = state.autoGroups || [];
  section.classList.toggle('hidden', !state.autoGroupsOpen);
  $('#auto-groups-toggle').setAttribute('aria-expanded', state.autoGroupsOpen ? 'true' : 'false');
  $('#auto-groups-toggle').classList.toggle('active', state.autoGroupsOpen);
  const enabled = groups.filter((g) => g.enabled).length;
  $('#auto-groups-count').textContent = groups.length ? String(enabled) : '';
  const host = $('#auto-groups-list');
  if (!groups.length) host.innerHTML = '<div class="empty-panel auto-groups-empty"><strong>No groups yet</strong><p>Create a group such as “Browsers” or “Gaming”, choose its apps and how often to update them.</p></div>';
  else host.innerHTML = groups.map((g) => {
    const running = state.autoGroupsRunning && state.autoGroupsCurrent?.group === g.name;
    // Values inserted into a sentence are translated on their own (the page translator handles the outer template).
    const tx = (text) => (window.OpenCrateI18n?.translate ? window.OpenCrateI18n.translate(text) : text);
    const last = g.lastRunAt ? `Last run ${tx(relativeTime(g.lastRunAt))}${g.lastResult?.message ? ` · ${tx(g.lastResult.message)}` : ''}` : 'Not run yet';
    const preview = g.packages.slice(0, 5).map((p) => escapeHtml(p.name)).join(', ') + (g.packages.length > 5 ? ` +${g.packages.length - 5}` : '');
    return `<article class="auto-group${g.enabled ? '' : ' is-paused'}${running ? ' is-running' : ''}" data-group-id="${escapeHtml(g.id)}">
      <label class="switch auto-group-switch" title="${g.enabled ? 'Pause this group' : 'Resume this group'}"><input type="checkbox" data-group-toggle ${g.enabled ? 'checked' : ''}><span class="switch-slider"></span></label>
      <div class="auto-group-copy"><strong>${escapeHtml(g.name)}</strong><span class="auto-group-meta">${escapeHtml(g.frequency === 'weekly' ? 'Every week' : 'Every day')} · ${g.packages.length} app(s)</span><small>${preview}</small><small class="auto-group-last">${running ? escapeHtml(`Updating ${state.autoGroupsCurrent.app}…`) : escapeHtml(last)}</small></div>
      <div class="auto-group-actions"><button class="button button-quiet" data-group-run ${state.autoGroupsRunning || !g.packages.length ? 'disabled' : ''}>Update now</button><button class="button button-quiet" data-group-edit>Edit</button><button class="button button-quiet auto-group-delete" data-group-delete aria-label="${escapeHtml(`Delete ${g.name}`)}">Delete</button></div></article>`;
  }).join('');
  $('#auto-groups-hint').textContent = state.settings?.closeAction === 'tray'
    ? 'OpenCrate keeps running in the hidden icons area after you close it, so groups update on schedule.'
    : 'Groups update while OpenCrate is open. To keep them updating after you close OpenCrate, choose “Keep running in the background” in Settings → Background.';
}
async function onAutoGroupAction(event) {
  const card = event.target.closest('[data-group-id]'); if (!card) return;
  const group = state.autoGroups.find((g) => g.id === card.dataset.groupId); if (!group) return;
  if (event.type === 'change' && event.target.matches('[data-group-toggle]')) {
    const r = await api.saveAutoUpdateGroup({ group: { ...group, enabled: event.target.checked } });
    if (r?.ok) { state.autoGroups = r.groups; renderAutoGroups(); notify(event.target.checked ? `“${group.name}” will update automatically.` : `“${group.name}” is paused.`, 'info'); }
    return;
  }
  if (event.type !== 'click') return;
  if (event.target.closest('[data-group-edit]')) openGroupEditor(group);
  else if (event.target.closest('[data-group-delete]')) {
    const ok = await askModal({ title: `Delete “${group.name}”?`, body: 'The apps stay installed; OpenCrate just stops updating them automatically as a group.', confirmText: 'Delete group', confirmDanger: true, icon: '🗑' });
    if (!ok) return;
    const r = await api.deleteAutoUpdateGroup({ id: group.id }); if (r?.ok) { state.autoGroups = r.groups; renderAutoGroups(); }
  } else if (event.target.closest('[data-group-run]')) {
    if (state.operationId) { notify('Wait for the current install or update to finish.', 'warning'); return; }
    state.autoGroupsRunning = true; state.autoGroupsCurrent = { group: group.name, app: '…' }; renderAutoGroups();
    try {
      const r = await api.runAutoUpdateGroup({ id: group.id });
      if (r?.groups) state.autoGroups = r.groups;
      if (r?.busy || r?.ok === false) notify(r.message || 'The group could not be updated right now.', 'warning');
      else notify(r.updated ? `${r.updated} app(s) in “${group.name}” were updated.` : (r.failed ? `${r.failed} update(s) in “${group.name}” could not be installed.` : `Everything in “${group.name}” is already up to date.`), r.failed ? 'warning' : 'success');
    } catch (error) { notify(error.message, 'error'); }
    finally { state.autoGroupsRunning = false; state.autoGroupsCurrent = null; renderAutoGroups(); }
  }
}
function groupEditorCandidates() {
  const valid = /^[A-Za-z0-9][A-Za-z0-9._+\-]{1,159}$/;
  const map = new Map();
  const add = (id, name, catalogId) => { if (!id || !valid.test(id)) return; const k = id.toLowerCase(); if (!map.has(k)) map.set(k, { id, name: name || id, catalogId: catalogId || null }); };
  for (const entry of state.installed || []) { const app = catalogAppForEntry(entry); add(entry.id, app?.name || entry.name, app?.id); }
  for (const u of state.updates || []) add(u.id, u.name, u.catalogId);
  for (const g of state.autoGroups || []) for (const p of g.packages) add(p.id, p.name, p.catalogId);
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function openGroupEditor(group) {
  const picked = new Map();
  if (group) for (const p of group.packages) picked.set(p.id.toLowerCase(), { ...p });
  else for (const u of state.updates || []) if (state.updateSelection.has(updateKey(u))) { const app = catalogAppForEntry(inventoryEntryForUpdate(u)); picked.set(String(u.id).toLowerCase(), { id: u.id, name: app?.name || u.name || u.id, catalogId: app?.id || u.catalogId || null }); }
  state.groupEditor = { id: group?.id || null, picked };
  $('#group-editor-title').textContent = group ? `Edit “${group.name}”` : 'New auto-update group';
  $('#group-name').value = group?.name || '';
  $('#group-frequency').value = group?.frequency || 'daily';
  $('#group-search').value = '';
  setWhenFinished('group', group?.whenFinished);
  $('#group-picked-count').textContent = String(picked.size);
  renderGroupEditorApps();
  $('#group-editor-backdrop').classList.remove('hidden');
  window.setTimeout(() => $('#group-name').focus(), 40);
  if (!state.installedScanned && !state.scanning && state.systemStatus?.winget) scanInstalled().then(renderGroupEditorApps).catch(() => {});
}
function renderGroupEditorApps() {
  if (!state.groupEditor) return;
  const q = $('#group-search').value.trim().toLowerCase();
  const items = groupEditorCandidates().filter((c) => !q || `${c.name} ${c.id}`.toLowerCase().includes(q));
  const host = $('#group-app-list');
  if (!items.length) { host.innerHTML = `<div class="empty-panel">${state.scanning ? 'Scanning this PC for installed apps…' : (q ? 'No installed apps match your search.' : IS_LINUX ? 'No apps found yet. Scan installed apps first.' : 'No WinGet-managed apps found yet. Scan your installed apps first.')}</div>`; return; }
  host.innerHTML = items.map((c) => { const app = c.catalogId ? appById(c.catalogId) : null; const checked = state.groupEditor.picked.has(c.id.toLowerCase());
    return `<label class="group-app${checked ? ' checked' : ''}"><input type="checkbox" data-group-pkg="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}" data-catalog="${escapeHtml(c.catalogId || '')}" ${checked ? 'checked' : ''}>${app ? appIconMarkup(app, true) : `<span class="app-mark app-mark-compact"><span class="app-mark-fallback">${escapeHtml(c.name.charAt(0).toUpperCase())}</span></span>`}<span><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml(c.id)}</small></span></label>`; }).join('');
  wireAppIcons(host);
}
function closeGroupEditor() { state.groupEditor = null; $('#group-editor-backdrop').classList.add('hidden'); }
async function saveGroupEditor() {
  const ed = state.groupEditor; if (!ed) return;
  const name = $('#group-name').value.trim();
  if (!name) { notify('Please give the group a name.', 'warning'); $('#group-name').focus(); return; }
  if (!ed.picked.size) { notify('Choose at least one app for the group.', 'warning'); return; }
  const existing = state.autoGroups.find((g) => g.id === ed.id);
  const r = await api.saveAutoUpdateGroup({ group: { ...(existing || {}), id: ed.id || undefined, name, frequency: $('#group-frequency').value, enabled: existing ? existing.enabled : true, whenFinished: readWhenFinished('group'), packages: [...ed.picked.values()] } });
  if (!r?.ok) { notify(r?.message || 'The group could not be saved.', 'error'); return; }
  state.autoGroups = r.groups; state.autoGroupsOpen = true; state.autoGroupsTouched = true; closeGroupEditor(); renderAutoGroups();
  notify(`“${r.group.name}” saved — ${r.group.packages.length} app(s), ${r.group.frequency === 'weekly' ? 'every week' : 'every day'}.`, 'success');
}
