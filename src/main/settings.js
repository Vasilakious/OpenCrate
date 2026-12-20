'use strict';
// Settings IPC: preferences, console, alerts, shortcuts, display, auto-cleanup, startup launch and the combined save.
const { Notification, app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const ctx = require('./context');
const { loginItemPath } = require('./store-package');
const { handleIpc, defaultStore, saveStore, SHORTCUT_PATTERN, SHORTCUT_ACTIONS, APP_ICON_PATH, IS_LINUX, linuxBackend } = ctx;
const { isPlainObject } = require('./util');

handleIpc('settings:get', () => ({ ...ctx.store.preferences, appearance: { ...defaultStore().preferences.appearance, ...(ctx.store.preferences.appearance || {}) }, userDataPath: path.dirname(ctx.storePath), dataLocationStartupIssue: ctx.dataLocationStartupIssue }));
handleIpc('settings:complete-welcome-guide', () => {
  ctx.store.preferences.welcomeGuideCompleted = true;
  saveStore();
  return { ok: true, completed: true };
});

handleIpc('settings:set-console', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (typeof options.enabled === 'boolean') ctx.store.preferences.consoleEnabled = options.enabled;
  if (typeof options.minimized === 'boolean') ctx.store.preferences.consoleMinimized = options.minimized;
  saveStore();
  return { ok: true, enabled: ctx.store.preferences.consoleEnabled !== false, minimized: Boolean(ctx.store.preferences.consoleMinimized) };
});
handleIpc('settings:set-completion-alerts', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (typeof options.notify === 'boolean') ctx.store.preferences.notifyOnComplete = options.notify;
  if (typeof options.chime === 'boolean') ctx.store.preferences.chimeOnComplete = options.chime;
  if (typeof options.toasts === 'boolean') ctx.store.preferences.toastsEnabled = options.toasts;
  saveStore();
  return { ok: true, notify: ctx.store.preferences.notifyOnComplete !== false, chime: ctx.store.preferences.chimeOnComplete !== false, toasts: ctx.store.preferences.toastsEnabled !== false };
});
// Keyboard shortcuts the user can rebind. Values look like "Ctrl+Shift+F" or "F5". A binding
// needs Ctrl or Alt (or is a function key) so it never steals ordinary typing; '' unbinds.
function shortcutIsSafe(combo) {
  if (combo === '') return true;
  if (!SHORTCUT_PATTERN.test(combo)) return false;
  return /^(?:Ctrl|Alt)\+/.test(combo) || /(?:^|\+)F(?:[1-9]|1[0-2])$/.test(combo);
}
function sanitizeShortcuts(value) {
  const out = {};
  if (!isPlainObject(value)) return out;
  for (const id of SHORTCUT_ACTIONS) if (typeof value[id] === 'string' && shortcutIsSafe(value[id])) out[id] = value[id];
  const used = new Set();
  for (const [id, combo] of Object.entries(out)) { if (combo && used.has(combo)) delete out[id]; else if (combo) used.add(combo); }
  return out;
}
handleIpc('settings:set-shortcuts', (_event, payload = {}) => {
  const requested = isPlainObject(payload) && isPlainObject(payload.shortcuts) ? payload.shortcuts : {};
  const clean = sanitizeShortcuts(requested);
  if (Object.keys(requested).some((id) => !(id in clean))) return { ok: false, message: 'That shortcut cannot be used. Use Ctrl or Alt with a letter, number or key, or a function key (F1–F12).', shortcuts: ctx.store.preferences.shortcuts || {} };
  ctx.store.preferences.shortcuts = clean;
  saveStore();
  return { ok: true, shortcuts: clean };
});

// ---- Display preferences: interface level and download counts (1.5.5) ----
handleIpc('settings:set-display', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (['basic', 'advanced'].includes(options.experienceLevel)) ctx.store.preferences.experienceLevel = options.experienceLevel;
  if (typeof options.showDownloadCounts === 'boolean') ctx.store.preferences.showDownloadCounts = options.showDownloadCounts;
  if (typeof options.monkeyMode === 'boolean') ctx.store.preferences.monkeyMode = options.monkeyMode;
  saveStore();
  return { ok: true, experienceLevel: ctx.store.preferences.experienceLevel, showDownloadCounts: ctx.store.preferences.showDownloadCounts, monkeyMode: ctx.store.preferences.monkeyMode === true };
});

handleIpc('settings:set-auto-cleanup', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (options.value !== undefined) ctx.store.preferences.autoCleanup = ['off', 'weekly', 'monthly'].includes(options.value) ? options.value : 'off';
  if (['ask', 'auto'].includes(options.confirm)) ctx.store.preferences.autoCleanupConfirm = options.confirm;
  saveStore();
  return { ok: true, autoCleanup: ctx.store.preferences.autoCleanup, autoCleanupConfirm: ctx.store.preferences.autoCleanupConfirm };
});
// Records when an automatic cleanup last ran (called by the renderer after a scheduled sweep).
handleIpc('cleanup:mark-auto-run', (_event, _payload = {}) => {
  ctx.autoCleanupReminderShown = false;
  if (isPlainObject(_payload) && _payload.snooze) {
    // "Remind me tomorrow": keep the schedule, ask again in a day.
    ctx.store.preferences.autoCleanupSnoozeUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    saveStore();
    return { ok: true, snoozed: true };
  }
  ctx.store.preferences.autoCleanupSnoozeUntil = null;
  ctx.store.preferences.lastAutoCleanupAt = new Date().toISOString();
  saveStore();
  return { ok: true, lastAutoCleanupAt: ctx.store.preferences.lastAutoCleanupAt };
});
handleIpc('app:notify-complete', (_event, payload = {}) => {
  if (ctx.store.preferences.notifyOnComplete === false) return { ok: true, shown: false, reason: 'disabled' };
  if (!Notification.isSupported()) return { ok: false, shown: false, reason: 'unsupported' };
  const options = isPlainObject(payload) ? payload : {};
  const title = String(options.title || 'OpenCrate').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120);
  const body = String(options.body || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').slice(0, 400);
  const iconPath = APP_ICON_PATH;
  const notification = new Notification({ title, body, silent: true, ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}) });
  notification.on('click', () => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
    if (ctx.mainWindow.isMinimized()) ctx.mainWindow.restore();
    ctx.mainWindow.show(); ctx.mainWindow.focus();
  });
  // Keep a reference so the toast is not garbage-collected before Windows shows it.
  ctx.lastCompletionNotification = notification;
  notification.show();
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed() && !ctx.mainWindow.isFocused()) ctx.mainWindow.flashFrame(true);
  return { ok: true, shown: true };
});
handleIpc('settings:set-update-restart-consent', (_event, enabled) => {
  const value = Boolean(enabled);
  ctx.store.preferences.acceptUpdateRestartRisk = value;
  saveStore();
  return { ok: true, enabled: value, message: value ? 'Restart-risk consent saved. Updates will skip per-app confirmations after you approve a batch.' : 'Per-app update confirmations restored.' };
});
handleIpc('settings:save', (_event, payload = {}) => {
  const appearance = payload.appearance || {};
  const themes = new Set(['dark', 'light', 'midnight']);
  const textSizes = new Set(['small', 'normal', 'large']);
  const densities = new Set(['compact', 'comfortable', 'spacious']);
  const languages = new Set(['en', 'el', 'es']);
  ctx.store.preferences.appearance = {
    theme: themes.has(appearance.theme) ? appearance.theme : ctx.store.preferences.appearance.theme,
    uiScale: Math.max(85, Math.min(135, Number(appearance.uiScale) || 100)),
    textSize: textSizes.has(appearance.textSize) ? appearance.textSize : 'normal',
    density: densities.has(appearance.density) ? appearance.density : 'comfortable',
    language: languages.has(appearance.language) ? appearance.language : 'en',
    layout: ['classic', 'dock', 'rail', 'gallery'].includes(appearance.layout) ? appearance.layout : 'dock'
  };
  saveStore();
  return { ok: true, appearance: ctx.store.preferences.appearance };
});
// Sign-in start-up (1.7.0): two independent choices share one system entry. "Start OpenCrate when I sign in"
// just opens the app; "Check for updates at startup" also asks about updates. The entry exists when either is on.
function applyLoginEntry() {
  const prefs = ctx.store.preferences;
  const check = Boolean(prefs.startupUpdateCheckEnabled); const launch = Boolean(prefs.launchAtLogin);
  const want = check || launch;
  if (IS_LINUX) return linuxBackend().setStartup(want, check);
  if (process.platform === 'win32') {
    try {
      const extra = check ? ['--opencrate-startup-check'] : ['--opencrate-login'];
      const args = app.isPackaged ? extra : [app.getAppPath(), ...extra];
      // The Store version starts through its app alias (store-package.js), which survives Store updates.
      app.setLoginItemSettings({ openAtLogin: want, path: loginItemPath(), args, name: 'OpenCrate' });
    } catch (error) { return { ok: false, message: error.message }; }
  }
  return { ok: true };
}
function setLoginPref(key, value, labels) {
  const prefs = ctx.store.preferences; const before = Boolean(prefs[key]);
  prefs[key] = value; saveStore();
  const result = applyLoginEntry();
  if (!result.ok) { prefs[key] = before; saveStore(); applyLoginEntry(); return { ok: false, enabled: before, message: `The start-up entry could not be written; the preference was not changed: ${result.message}` }; }
  return { ok: true, enabled: value, message: value ? labels.on : labels.off };
}
handleIpc('settings:set-startup', (_event, enabled) => setLoginPref('startupUpdateCheckEnabled', Boolean(enabled), {
  on: IS_LINUX ? 'OpenCrate will start when you sign in and ask before applying available updates.' : 'OpenCrate will start with Windows and ask before applying available updates.',
  off: IS_LINUX ? 'OpenCrate will no longer check for updates when you sign in.' : 'OpenCrate will no longer check for updates at Windows startup.'
}));
handleIpc('settings:set-launch-at-login', (_event, enabled) => setLoginPref('launchAtLogin', Boolean(enabled), {
  on: IS_LINUX ? 'OpenCrate will open when you sign in.' : 'OpenCrate will open when you sign in to Windows.',
  off: 'OpenCrate will not open by itself when you sign in.'
}));
handleIpc('app:is-startup-launch', () => process.argv.includes('--opencrate-startup-check'));

module.exports = { sanitizeShortcuts };
