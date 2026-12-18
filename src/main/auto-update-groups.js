'use strict';
// Scheduled update groups: sanitising, due checks and the background scheduler.
const { Notification } = require('electron');
const fs = require('node:fs');
const ctx = require('./context');
const { IS_LINUX, linuxBackend, saveStore, APP_ICON_PATH, handleIpc } = ctx;
const { isPlainObject, ensureWindows } = require('./util');
const { activeProcesses, activeDownloads } = require('./processes');
const { scanWingetShared, runWingetPackageAction } = require('./winget');
const { showMainWindow, refreshTrayMenu } = require('./tray');
const { sanitizeWhenFinished, classifyRebootCode, requestPowerAction, acquireKeepAwake, releaseKeepAwake } = require('./power');

// ---- Auto-update groups (1.5.6) ----
// A group is a named set of WinGet package IDs that OpenCrate updates on its own, daily or
// weekly, while it is running (including in the background). Updates run silently through
// the same WinGet path as manual updates; nothing is installed that is not already installed.
const AUTO_UPDATE_FREQUENCIES = { daily: 24 * 60 * 60 * 1000, weekly: 7 * 24 * 60 * 60 * 1000 };
let autoUpdateTimer = null;
function sanitizeAutoUpdateGroup(value) {
  if (!isPlainObject(value)) return null;
  const id = typeof value.id === 'string' && /^[a-z0-9-]{6,40}$/.test(value.id) ? value.id : null;
  const name = String(value.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60);
  if (!id || !name) return null;
  const seen = new Set();
  const packages = (Array.isArray(value.packages) ? value.packages : [])
    .filter((p) => isPlainObject(p) && typeof p.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+:\-]{1,159}$/.test(p.id))
    .filter((p) => { const k = p.id.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 150)
    .map((p) => ({ id: p.id, name: String(p.name || p.id).replace(/[\u0000-\u001f]/g, ' ').slice(0, 120), catalogId: typeof p.catalogId === 'string' ? p.catalogId.slice(0, 80) : null }));
  return {
    id, name, packages,
    frequency: Object.prototype.hasOwnProperty.call(AUTO_UPDATE_FREQUENCIES, value.frequency) ? value.frequency : 'daily',
    enabled: value.enabled !== false,
    // What happens to the computer after this group has updated something (1.6.9). Off by default.
    whenFinished: sanitizeWhenFinished(value.whenFinished),
    lastRunAt: typeof value.lastRunAt === 'string' ? value.lastRunAt : null,
    lastResult: isPlainObject(value.lastResult) ? { updated: Number(value.lastResult.updated) || 0, failed: Number(value.lastResult.failed) || 0, upToDate: Number(value.lastResult.upToDate) || 0, message: String(value.lastResult.message || '').slice(0, 300) } : null
  };
}
function autoUpdateGroupDue(group, now = Date.now()) {
  if (!group.enabled || !group.packages.length) return false;
  const last = Date.parse(group.lastRunAt || '') || 0;
  return now - last >= AUTO_UPDATE_FREQUENCIES[group.frequency];
}
function sendAutoUpdateStatus(patch) {
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('auto-update:status', { running: ctx.autoUpdateRun !== null, groups: ctx.store.autoUpdateGroups, ...patch });
}
async function runAutoUpdateGroups(groups) {
  if (!['win32', 'linux'].includes(process.platform) || !groups.length) return { ok: false, message: 'Nothing to update.' };
  if (activeProcesses.size || activeDownloads.size) return { ok: false, busy: true, message: 'Another install or update is running. Auto-update will try again shortly.' };
  const scan = IS_LINUX ? await linuxBackend().scanUpdates() : await scanWingetShared('updates');
  if (!scan?.ok) return { ok: false, message: scan?.message || 'WinGet could not check for updates.' };
  const available = new Map((scan.items || []).filter((item) => item.id).map((item) => [String(item.id).toLowerCase(), item]));
  const summary = [];
  let rebootSignal = false;
  const wantsPower = groups.some((g) => g.whenFinished && g.whenFinished.action !== 'none' && g.whenFinished.acknowledged);
  if (wantsPower) acquireKeepAwake();
  try {
  for (const group of groups) {
    let updated = 0; let failed = 0; let upToDate = 0; const names = [];
    for (const pkg of group.packages) {
      const candidate = available.get(pkg.id.toLowerCase());
      if (!candidate) { upToDate++; continue; }
      // Pinned apps stay on their version (1.6.3).
      if (ctx.store.pins && Object.keys(ctx.store.pins).some((k) => k.toLowerCase() === pkg.id.toLowerCase())) { upToDate++; continue; }
      // Linux: background updates are Flatpak-only, because distribution packages would need a password prompt.
      if (IS_LINUX && !String(candidate.id).startsWith('flatpak:')) { failed++; continue; }
      if (activeProcesses.size) { failed++; continue; }
      sendAutoUpdateStatus({ current: { group: group.name, app: pkg.name } });
      let result;
      try { result = IS_LINUX ? await linuxBackend().packageAction('update', candidate.id, {}, null) : await runWingetPackageAction('update', candidate.id, { catalogId: pkg.catalogId }, null); } catch (error) { result = { ok: false, message: error.message }; }
      if (classifyRebootCode(result?.code)) rebootSignal = true;
      if (result?.ok) { updated++; names.push(pkg.name); available.delete(pkg.id.toLowerCase()); } else failed++;
    }
    group.lastRunAt = new Date().toISOString();
    group.lastResult = { updated, failed, upToDate, message: updated ? `Updated ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}` : (failed ? 'Some updates could not be installed.' : 'Everything was already up to date.') };
    summary.push({ group: group.name, updated, failed, names, whenFinished: group.whenFinished });
  }
  } finally { if (wantsPower) releaseKeepAwake(); }
  saveStore();
  const totalUpdated = summary.reduce((n, s) => n + s.updated, 0); const totalFailed = summary.reduce((n, s) => n + s.failed, 0);
  if ((totalUpdated || totalFailed) && ctx.store.preferences.notifyOnComplete !== false && Notification.isSupported()) {
    try {
      const body = totalUpdated ? `${totalUpdated} app(s) updated automatically: ${summary.flatMap((s) => s.names).slice(0, 5).join(', ')}${totalFailed ? ` · ${totalFailed} could not be updated` : ''}` : `${totalFailed} automatic update(s) could not be installed. Open OpenCrate to review.`;
      const note = new Notification({ title: 'OpenCrate auto-update', body, silent: true, ...(fs.existsSync(APP_ICON_PATH) ? { icon: APP_ICON_PATH } : {}) });
      note.on('click', showMainWindow); ctx.lastCompletionNotification = note; note.show();
    } catch { /* notifications are optional */ }
  }
  // "When finished": only when something was actually updated, only for groups the person confirmed.
  // If groups disagree, the most complete stop wins (shut down, then restart, then sleep).
  const power = await maybePowerAfterGroups(summary, rebootSignal);
  return { ok: true, summary, updated: totalUpdated, failed: totalFailed, power };
}
const POWER_RANK = { shutdown: 3, restart: 2, sleep: 1 };
async function maybePowerAfterGroups(summary, rebootSignal) {
  const eligible = summary.filter((s) => s.updated > 0 && s.whenFinished && s.whenFinished.action !== 'none' && s.whenFinished.acknowledged);
  if (!eligible.length) return null;
  const chosen = eligible.slice().sort((a, b) => POWER_RANK[b.whenFinished.action] - POWER_RANK[a.whenFinished.action])[0];
  const w = chosen.whenFinished;
  try { return await requestPowerAction({ action: w.action, acknowledged: true, success: eligible.every((s) => s.failed === 0), onlyIfSuccess: eligible.some((s) => s.whenFinished.onlyIfSuccess), onlyIfRestartNeeded: eligible.every((s) => s.whenFinished.onlyIfRestartNeeded), idleMinutes: Math.max(...eligible.map((s) => s.whenFinished.idleMinutes)), rebootSignal, source: 'update' }); }
  catch { return null; }
}
async function runDueAutoUpdateGroups({ force = false, groupId = null } = {}) {
  if (ctx.autoUpdateRun) return ctx.autoUpdateRun;
  if (ctx.gamingModeActive && !force) return { ok: true, summary: [], updated: 0, failed: 0, message: 'Paused while gaming mode is on.' };
  const groups = ctx.store.autoUpdateGroups.filter((g) => (groupId ? g.id === groupId : true) && g.enabled && g.packages.length && (force || autoUpdateGroupDue(g)));
  if (!groups.length) return { ok: true, summary: [], updated: 0, failed: 0, message: 'No group is due.' };
  ctx.autoUpdateRun = runAutoUpdateGroups(groups);
  refreshTrayMenu(); sendAutoUpdateStatus({});
  try { return await ctx.autoUpdateRun; } finally { ctx.autoUpdateRun = null; refreshTrayMenu(); sendAutoUpdateStatus({ current: null }); }
}
function startAutoUpdateScheduler() {
  if (autoUpdateTimer || !['win32', 'linux'].includes(process.platform)) return;
  setTimeout(() => runDueAutoUpdateGroups().catch(() => {}), 3 * 60 * 1000).unref?.();
  autoUpdateTimer = setInterval(() => runDueAutoUpdateGroups().catch(() => {}), 20 * 60 * 1000);
  autoUpdateTimer.unref?.();
}
handleIpc('autoupdate:get', () => ({ ok: true, groups: ctx.store.autoUpdateGroups, running: ctx.autoUpdateRun !== null, closeAction: ctx.store.preferences.closeAction }));
handleIpc('autoupdate:save', (_event, payload = {}) => {
  const input = isPlainObject(payload) && isPlainObject(payload.group) ? payload.group : {};
  const existing = typeof input.id === 'string' ? ctx.store.autoUpdateGroups.find((g) => g.id === input.id) : null;
  const id = existing ? existing.id : `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const group = sanitizeAutoUpdateGroup({ ...(existing || {}), ...input, id });
  if (!group) return { ok: false, message: 'Please give the group a name.' };
  if (!group.packages.length) return { ok: false, message: 'Choose at least one app for the group.' };
  if (!existing && ctx.store.autoUpdateGroups.length >= 30) return { ok: false, message: 'You can create up to 30 groups.' };
  if (existing) Object.assign(existing, group); else ctx.store.autoUpdateGroups.push(group);
  saveStore();
  return { ok: true, group, groups: ctx.store.autoUpdateGroups };
});
handleIpc('autoupdate:delete', (_event, payload = {}) => {
  const id = isPlainObject(payload) ? String(payload.id || '') : '';
  const before = ctx.store.autoUpdateGroups.length;
  ctx.store.autoUpdateGroups = ctx.store.autoUpdateGroups.filter((g) => g.id !== id);
  if (ctx.store.autoUpdateGroups.length === before) return { ok: false, message: 'Group not found.' };
  saveStore();
  return { ok: true, groups: ctx.store.autoUpdateGroups };
});
handleIpc('autoupdate:run', async (_event, payload = {}) => {
  if (!IS_LINUX) ensureWindows();
  const id = isPlainObject(payload) && typeof payload.id === 'string' ? payload.id : null;
  const result = await runDueAutoUpdateGroups({ force: true, groupId: id });
  return { ...result, groups: ctx.store.autoUpdateGroups };
});

module.exports = { sanitizeAutoUpdateGroup, autoUpdateGroupDue, runDueAutoUpdateGroups, startAutoUpdateScheduler };
