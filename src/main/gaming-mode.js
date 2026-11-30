'use strict';
// OpenCrate 1.6.3 — gaming mode: one switch for playing.
//
// On:  the high-performance power plan/profile, Feral GameMode on Linux (if installed), desktop
//      notifications silenced, and OpenCrate's own background jobs (auto-update groups, automatic
//      cleanup, catalogue checks, alerts) paused.
// Off: everything goes back exactly as it was — the previous power plan, notification setting and
//      Windows Game Mode value are remembered when the switch is turned on. If OpenCrate quits while
//      gaming mode is on, the previous state is restored on the way out (and again at the next
//      start, in case OpenCrate was ended abruptly).
const { spawn, spawnSync } = require('node:child_process');
const ctx = require('./context');
const { handleIpc, saveStore, notifyRenderer, IS_LINUX } = ctx;
const { isPlainObject } = require('./util');
const { runProcess } = require('./processes');

const HIGH_PERFORMANCE = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
const GUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const NOTIFY_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings';
const GAMEBAR_KEY = 'HKCU\\Software\\Microsoft\\GameBar';
let gamemodeChild = null;

function state() {
  if (!isPlainObject(ctx.store.gamingMode)) ctx.store.gamingMode = { active: false, saved: null };
  return ctx.store.gamingMode;
}
const which = (cmd) => { try { return spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0; } catch { return false; } };
const regRead = (key, name) => {
  const r = spawnSync('reg.exe', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true });
  const m = new RegExp(`${name}\\s+REG_DWORD\\s+0x([0-9a-f]+)`, 'i').exec(r.stdout || '');
  return m ? parseInt(m[1], 16) : null;
};
const regWrite = (key, name, value) => spawnSync('reg.exe', value === null ? ['delete', key, '/v', name, '/f'] : ['add', key, '/v', name, '/t', 'REG_DWORD', '/d', String(value), '/f'], { windowsHide: true }).status === 0;

// ---------------------------------------------------------------- Windows
async function windowsOn() {
  const saved = {};
  const active = await runProcess('powercfg.exe', ['/getactivescheme'], { timeout: 15000 });
  saved.scheme = (GUID.exec(active.output || '') || [])[1] || null;
  const list = await runProcess('powercfg.exe', ['/list'], { timeout: 15000 });
  const ultimate = /([0-9a-f-]{36})\s+\(Ultimate Performance\)/i.exec(list.output || '');
  const target = ctx.store.preferences?.ultimatePlanGuids?.find((g) => (list.output || '').toLowerCase().includes(g.toLowerCase())) || (ultimate && ultimate[1]) || HIGH_PERFORMANCE;
  const set = await runProcess('powercfg.exe', ['/setactive', target], { timeout: 15000 });
  saved.notifications = regRead(NOTIFY_KEY, 'NOC_GLOBAL_SETTING_TOASTS_ENABLED');
  saved.gameMode = regRead(GAMEBAR_KEY, 'AutoGameModeEnabled');
  const quiet = regWrite(NOTIFY_KEY, 'NOC_GLOBAL_SETTING_TOASTS_ENABLED', 0);
  regWrite(GAMEBAR_KEY, 'AutoGameModeEnabled', 1);
  return { saved, steps: [
    { id: 'power', ok: set.ok, label: set.ok ? (ultimate || target !== HIGH_PERFORMANCE ? 'Ultimate Performance power plan' : 'High performance power plan') : 'Power plan unchanged (this PC hides the high-performance plans)' },
    { id: 'notifications', ok: quiet, label: quiet ? 'Notifications silenced' : 'Notifications could not be silenced' },
    { id: 'gamemode', ok: true, label: 'Windows Game Mode on' }
  ] };
}
function windowsOff(saved = {}) {
  if (saved.scheme) spawnSync('powercfg.exe', ['/setactive', saved.scheme], { windowsHide: true });
  regWrite(NOTIFY_KEY, 'NOC_GLOBAL_SETTING_TOASTS_ENABLED', saved.notifications ?? null);
  if (saved.gameMode !== undefined) regWrite(GAMEBAR_KEY, 'AutoGameModeEnabled', saved.gameMode ?? null);
}

// ---------------------------------------------------------------- Linux
function gsettings(args) { const r = spawnSync('gsettings', args, { encoding: 'utf8' }); return r.status === 0 ? String(r.stdout || '').trim() : null; }
async function linuxOn() {
  const saved = {}; const steps = [];
  if (which('powerprofilesctl')) {
    const cur = spawnSync('powerprofilesctl', ['get'], { encoding: 'utf8' });
    saved.profile = String(cur.stdout || '').trim() || null;
    const r = spawnSync('powerprofilesctl', ['set', 'performance'], { encoding: 'utf8' });
    steps.push({ id: 'power', ok: r.status === 0, label: r.status === 0 ? 'Performance power profile' : 'This PC has no performance power profile' });
  } else steps.push({ id: 'power', ok: false, label: 'Power profiles are not available (no power-profiles-daemon)' });
  if (which('gamemoded')) {
    // Holding a GameMode request keeps Feral GameMode's optimisations on until we let go.
    gamemodeChild = spawn('gamemoded', ['-r'], { stdio: 'ignore', detached: false });
    gamemodeChild.on('error', () => { gamemodeChild = null; });
    steps.push({ id: 'gamemode', ok: true, label: 'Feral GameMode on' });
  } else steps.push({ id: 'gamemode', ok: false, label: 'Feral GameMode is not installed (optional; add “GameMode” from the catalogue)', app: 'gamemode' });
  const gnome = gsettings(['get', 'org.gnome.desktop.notifications', 'show-banners']);
  const cinnamon = gnome === null ? gsettings(['get', 'org.cinnamon.desktop.notifications', 'display-notifications']) : null;
  if (gnome !== null) { saved.gnomeBanners = gnome; gsettings(['set', 'org.gnome.desktop.notifications', 'show-banners', 'false']); steps.push({ id: 'notifications', ok: true, label: 'Notifications silenced (Do Not Disturb)' }); }
  else if (cinnamon !== null) { saved.cinnamonNotifications = cinnamon; gsettings(['set', 'org.cinnamon.desktop.notifications', 'display-notifications', 'false']); steps.push({ id: 'notifications', ok: true, label: 'Notifications silenced' }); }
  else steps.push({ id: 'notifications', ok: false, label: 'Notifications: use your desktop’s Do Not Disturb switch' });
  return { saved, steps };
}
function linuxOff(saved = {}) {
  if (saved.profile) spawnSync('powerprofilesctl', ['set', saved.profile]);
  if (gamemodeChild) { try { gamemodeChild.kill(); } catch { /* gone */ } gamemodeChild = null; }
  if (saved.gnomeBanners) gsettings(['set', 'org.gnome.desktop.notifications', 'show-banners', saved.gnomeBanners]);
  if (saved.cinnamonNotifications) gsettings(['set', 'org.cinnamon.desktop.notifications', 'display-notifications', saved.cinnamonNotifications]);
}

function publicState() {
  const s = state();
  return { ok: true, active: Boolean(s.active), since: s.since || null, steps: s.steps || [], platform: IS_LINUX ? 'linux' : 'win32' };
}
async function setGamingMode(on) {
  const s = state();
  if (on && s.active) return publicState();
  if (!on && !s.active) return publicState();
  if (on) {
    const result = process.platform === 'win32' ? await windowsOn() : IS_LINUX ? await linuxOn() : { saved: {}, steps: [] };
    Object.assign(s, { active: true, saved: result.saved, steps: result.steps, since: new Date().toISOString() });
    ctx.gamingModeActive = true;
  } else {
    restoreSync();
  }
  saveStore();
  const st = publicState();
  notifyRenderer('gaming-mode:state', st);
  try { require('./tray').refreshTrayMenu(); } catch { /* no tray */ }
  return st;
}
// Synchronous on purpose: also used while OpenCrate quits.
function restoreSync() {
  const s = state();
  if (!s.active) return;
  try { if (process.platform === 'win32') windowsOff(s.saved || {}); else if (IS_LINUX) linuxOff(s.saved || {}); } catch { /* best effort */ }
  Object.assign(s, { active: false, saved: null, steps: [], since: null });
  ctx.gamingModeActive = false;
  try { saveStore(); } catch { /* quitting */ }
}

ctx.setGamingMode = setGamingMode; // used by the tray menu
handleIpc('gaming-mode:get', () => publicState());
handleIpc('gaming-mode:set', (_event, on) => setGamingMode(on === true));

module.exports = { setGamingMode, restoreGamingMode: restoreSync, gamingModeState: publicState };
