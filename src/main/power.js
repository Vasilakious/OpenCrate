'use strict';
// "When finished" power actions (1.6.9): sleep, restart or shut down after a queue of installs or
// updates. Safety rules, all enforced here in the main process:
//   * the action is one of four fixed words; there is no way to pass a command or an argument;
//   * the computer is never told to force-close apps (no /f), so unsaved work keeps its prompt;
//   * a countdown (default 60 s) with Cancel and a notification always runs first;
//   * nothing happens after a failed run unless the person turned that on, never while gaming mode
//     is on, and never while another person is signed in to the same computer;
//   * the app never elevates for this; the person's own account is allowed to restart its PC.
const { Notification, powerSaveBlocker, powerMonitor } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const ctx = require('./context');
const { handleIpc } = ctx;
const { isPlainObject } = require('./util');

const POWER_ACTIONS = ['none', 'sleep', 'restart', 'shutdown'];
const COUNTDOWN_SECONDS = 60;
const MAX_IDLE_MINUTES = 240;

function sanitizePowerAction(value) { return POWER_ACTIONS.includes(value) ? value : 'none'; }

// What a group or plan stores. `acknowledged` is set only after the person has read the explanation.
function sanitizeWhenFinished(value) {
  const v = isPlainObject(value) ? value : {};
  const action = sanitizePowerAction(v.action);
  return {
    action,
    acknowledged: action !== 'none' && v.acknowledged === true,
    onlyIfSuccess: v.onlyIfSuccess !== false,
    onlyIfRestartNeeded: v.onlyIfRestartNeeded === true,
    idleMinutes: Math.max(0, Math.min(MAX_IDLE_MINUTES, Math.floor(Number(v.idleMinutes) || 0)))
  };
}

// Fixed commands only. Returns null where the platform has no supported way.
function powerCommand(action, platform = process.platform) {
  if (!['sleep', 'restart', 'shutdown'].includes(action)) return null;
  if (platform === 'win32') {
    if (action === 'restart') return { command: 'shutdown.exe', args: ['/r', '/t', '0'] };
    if (action === 'shutdown') return { command: 'shutdown.exe', args: ['/s', '/t', '0'] };
    // Windows decides between sleep and hibernate from the person's own power settings.
    return { command: 'rundll32.exe', args: ['powrprof.dll,SetSuspendState', '0,1,0'] };
  }
  if (platform === 'linux') {
    return { command: 'systemctl', args: [action === 'restart' ? 'reboot' : action === 'shutdown' ? 'poweroff' : 'suspend'] };
  }
  return null;
}

// ---- Restart-required signals ----
// Exit codes: 3010 and 1641 are the standard Windows Installer "restart required" results;
// the three 0x8A15010x values are WinGet's own (Microsoft's documented return codes).
function classifyRebootCode(code) {
  if (typeof code !== 'number' || !Number.isFinite(code)) return null;
  const u = code >>> 0;
  if (u === 3010 || u === 1641 || u === 0x8A150109) return 'finish';   // installed; a restart completes it
  if (u === 0x8A15010A) return 'before';                                  // not installed; restart, then try again
  if (u === 0x8A15010B) return 'initiated';                               // the installer is restarting the PC itself
  return null;
}

let runner = (command, args, timeout = 8000) => new Promise((resolve) => {
  try {
    execFile(command, args, { timeout, windowsHide: true, maxBuffer: 256 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  } catch (error) { resolve({ ok: false, code: 1, stdout: '', stderr: error.message }); }
});
function setRunner(fn) { runner = fn; }

async function pendingRebootMarkers(platform = process.platform) {
  const markers = [];
  if (platform === 'win32') {
    const keys = [
      ['cbs', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending']],
      ['windows-update', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired']]
    ];
    for (const [name, args] of keys) { const r = await runner('reg.exe', args); if (r.ok) markers.push(name); }
  } else if (platform === 'linux') {
    for (const file of ['/var/run/reboot-required', '/run/reboot-required']) { try { if (fs.existsSync(file)) { markers.push('reboot-required'); break; } } catch { /* unreadable */ } }
    if (!markers.length) { const r = await runner('needs-restarting', ['-r']); if (!r.ok && r.code === 1 && !/not found|ENOENT/i.test(r.stderr)) markers.push('needs-restarting'); }
  }
  return markers;
}

// Other people signed in to this computer: restarting would end their sessions too.
function parseOtherUsers(output, platform, me) {
  const mine = String(me || '').toLowerCase();
  const names = new Set();
  const lines = String(output || '').split(/\r?\n/).filter(Boolean);
  if (platform === 'win32') {
    for (const line of lines.slice(1)) { // first line is the header
      const name = line.replace(/^[>\s]+/, '').split(/\s+/)[0] || '';
      if (name && name.toLowerCase() !== mine) names.add(name.toLowerCase());
    }
  } else {
    for (const line of lines) { // SESSION UID USER SEAT TTY
      const cols = line.trim().split(/\s+/);
      const uid = Number(cols[1]); const name = cols[2] || '';
      if (Number.isFinite(uid) && uid >= 1000 && uid < 60000 && name && name.toLowerCase() !== mine) names.add(name.toLowerCase());
    }
  }
  return [...names];
}
async function otherUsersSignedIn(platform = process.platform) {
  let me = ''; try { me = os.userInfo().username; } catch { /* unknown */ }
  if (platform === 'win32') { const r = await runner('query.exe', ['user']); return r.ok ? parseOtherUsers(r.stdout, 'win32', me) : []; }
  if (platform === 'linux') { const r = await runner('loginctl', ['list-sessions', '--no-legend']); return r.ok ? parseOtherUsers(r.stdout, 'linux', me) : []; }
  return [];
}

// ---- Keep the computer awake while a long queue runs ----
let blockerId = null; let blockerUsers = 0;
function acquireKeepAwake() {
  blockerUsers++;
  if (blockerId === null) { try { blockerId = powerSaveBlocker.start('prevent-app-suspension'); } catch { blockerId = null; } }
}
function releaseKeepAwake() {
  blockerUsers = Math.max(0, blockerUsers - 1);
  if (blockerUsers === 0 && blockerId !== null) { try { powerSaveBlocker.stop(blockerId); } catch { /* already stopped */ } blockerId = null; }
}

// ---- Countdown owned by the main process (survives a window reload; cannot be skipped by the UI) ----
let countdownSeconds = COUNTDOWN_SECONDS;
function setCountdownSeconds(n) { countdownSeconds = Math.max(1, Math.floor(n) || COUNTDOWN_SECONDS); }
let pending = null;
const ACTION_WORD = { sleep: 'go to sleep', restart: 'restart', shutdown: 'shut down' };
function sendCountdown(extra = {}) {
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('power:countdown', { pending: pending !== null, action: pending?.action || null, remaining: pending ? Math.max(0, Math.ceil((pending.endsAt - Date.now()) / 1000)) : 0, restartPending: Boolean(pending?.restartPending), source: pending?.source || null, ...extra });
}
function clearPending() { if (pending) { clearInterval(pending.timer); pending = null; } }
function cancelPowerAction(reason = 'cancelled') { if (!pending) return false; clearPending(); sendCountdown({ done: reason }); return true; }
async function executePowerAction(action) {
  const spec = powerCommand(action);
  if (!spec) return { ok: false, message: 'This action is not available on this system.' };
  const r = await runner(spec.command, spec.args, 15000);
  if (!r.ok) return { ok: false, message: `The computer did not accept the ${action} request${r.stderr ? `: ${r.stderr.trim().slice(0, 200)}` : '.'}` };
  return { ok: true };
}
function startCountdown(action, { source, restartPending }) {
  clearPending();
  pending = { action, source, restartPending, endsAt: Date.now() + countdownSeconds * 1000, timer: null };
  try {
    if (Notification.isSupported()) {
      const n = new Notification({ title: 'OpenCrate', body: `Your computer will ${ACTION_WORD[action]} in ${countdownSeconds} seconds. Open OpenCrate to cancel.`, silent: false });
      n.on('click', () => { try { ctx.showMainWindow?.(); } catch { /* window gone */ } });
      ctx.lastCompletionNotification = n; n.show();
    }
  } catch { /* notifications are optional */ }
  const timer = setInterval(async () => {
    if (!pending) return;
    if (Date.now() >= pending.endsAt) { const a = pending.action; clearPending(); sendCountdown({ done: 'executing' }); const r = await executePowerAction(a); if (!r.ok) sendCountdown({ done: 'failed', message: r.message }); return; }
    sendCountdown();
  }, 1000);
  timer.unref?.();
  pending.timer = timer;
  sendCountdown();
}

// Decides whether a finished run may start the countdown. Returns { ok, started, skipped, … }.
async function requestPowerAction(input = {}) {
  const action = sanitizePowerAction(input.action);
  if (action === 'none') return { ok: true, started: false, skipped: 'none' };
  if (!powerCommand(action)) return { ok: true, started: false, skipped: 'unsupported' };
  if (input.acknowledged !== true) return { ok: true, started: false, skipped: 'not-confirmed' };
  if (input.cancelled === true) return { ok: true, started: false, skipped: 'cancelled' };
  if (input.onlyIfSuccess !== false && input.success !== true) return { ok: true, started: false, skipped: 'failures' };
  if (ctx.gamingModeActive) return { ok: true, started: false, skipped: 'gaming-mode' };
  const idleMinutes = Math.max(0, Math.min(MAX_IDLE_MINUTES, Math.floor(Number(input.idleMinutes) || 0)));
  if (idleMinutes > 0) { let idle = 0; try { idle = powerMonitor.getSystemIdleTime(); } catch { /* unknown: treat as active */ } if (idle < idleMinutes * 60) return { ok: true, started: false, skipped: 'user-active' }; }
  const others = await otherUsersSignedIn();
  if (others.length) return { ok: true, started: false, skipped: 'other-users' };
  const markers = await pendingRebootMarkers();
  const restartPending = markers.length > 0 || input.rebootSignal === true;
  if (input.onlyIfRestartNeeded === true && !restartPending) return { ok: true, started: false, skipped: 'not-needed' };
  startCountdown(action, { source: input.source === 'update' ? 'update' : 'install', restartPending });
  return { ok: true, started: true, action, seconds: countdownSeconds, restartPending };
}

handleIpc('power:status', async () => ({
  ok: true,
  supported: POWER_ACTIONS.filter((a) => a === 'none' || powerCommand(a)),
  restartPending: (await pendingRebootMarkers()).length > 0,
  otherUsers: (await otherUsersSignedIn()).length,
  pending: pending ? { action: pending.action, remaining: Math.max(0, Math.ceil((pending.endsAt - Date.now()) / 1000)), restartPending: pending.restartPending, source: pending.source } : null,
  storeBuild: Boolean(require('./store-package').isStorePackage())
}));
handleIpc('power:request', (_event, payload = {}) => requestPowerAction(isPlainObject(payload) ? payload : {}));
handleIpc('power:cancel', () => ({ ok: true, cancelled: cancelPowerAction() }));
handleIpc('power:now', async () => {
  if (!pending) return { ok: false, message: 'Nothing is scheduled.' };
  const action = pending.action; clearPending(); sendCountdown({ done: 'executing' });
  return executePowerAction(action);
});
handleIpc('power:keep-awake', (_event, payload = {}) => {
  if (isPlainObject(payload) && payload.on === true) acquireKeepAwake(); else releaseKeepAwake();
  return { ok: true, active: blockerId !== null };
});

module.exports = { POWER_ACTIONS, sanitizePowerAction, sanitizeWhenFinished, powerCommand, classifyRebootCode, parseOtherUsers, pendingRebootMarkers, otherUsersSignedIn, requestPowerAction, cancelPowerAction, acquireKeepAwake, releaseKeepAwake, setRunner, setCountdownSeconds };
