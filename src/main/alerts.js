'use strict';
// OpenCrate 1.6.3 — alerts when a value crosses a threshold: the processor running hotter than
// the limit you set (default 90 °C) or a drive filling up (default 95 % full). OpenCrate checks
// every five minutes while it runs (also from the tray), shows a desktop notification, and waits
// six hours before warning about the same thing again. Paused in gaming mode.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Notification } = require('electron');
const ctx = require('./context');
const { handleIpc, saveStore, notifyRenderer, IS_LINUX, APP_ICON_PATH } = ctx;
const { isPlainObject, extractPowerShellJson } = require('./util');
const { runPowerShell } = require('./processes');

const CHECK_EVERY = 5 * 60 * 1000;
const COOLDOWN = 6 * 60 * 60 * 1000;
const DEFAULTS = { enabled: true, cpuTemp: 90, diskPct: 95 };
let timer = null;

function settings() {
  const p = ctx.store.preferences;
  if (!isPlainObject(p.alerts)) p.alerts = { ...DEFAULTS };
  const a = p.alerts;
  a.enabled = a.enabled !== false;
  a.cpuTemp = Number.isFinite(a.cpuTemp) ? Math.min(105, Math.max(60, Math.round(a.cpuTemp))) : DEFAULTS.cpuTemp;
  a.diskPct = Number.isFinite(a.diskPct) ? Math.min(99, Math.max(70, Math.round(a.diskPct))) : DEFAULTS.diskPct;
  return a;
}
function log() { if (!Array.isArray(ctx.store.alertLog)) ctx.store.alertLog = []; return ctx.store.alertLog; }

/** Drives to watch: the system drive and the home folder's drive (once if they are the same). */
function drives() {
  const list = process.platform === 'win32' ? [process.env.SystemDrive ? `${process.env.SystemDrive}\\` : 'C:\\', os.homedir()] : ['/', os.homedir()];
  const out = []; const seen = new Set();
  for (const p of list) {
    try {
      const st = fs.statfsSync(p);
      const key = `${st.blocks}:${st.bfree}:${st.type}`;
      if (seen.has(key) || !st.blocks) continue; seen.add(key);
      const total = st.blocks * st.bsize; const free = st.bavail * st.bsize;
      out.push({ path: process.platform === 'win32' ? path.win32.parse(p).root : p, total, free, usedPct: Math.round(((total - free) / total) * 1000) / 10 });
    } catch { /* not readable */ }
  }
  return out;
}
async function cpuTemperature() {
  if (IS_LINUX) {
    try { const s = await ctx.linuxBackend()?.systemTools?.sample?.(); if (Number.isFinite(s?.cpu?.celsius)) return s.cpu.celsius; } catch { /* no sensors */ }
    return null;
  }
  if (process.platform !== 'win32') return null;
  // ACPI thermal zones are what Windows shares without extra drivers (tenths of a kelvin).
  const r = await runPowerShell("$z = Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue | Measure-Object -Property HighPrecisionTemperature -Maximum; [Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject @{ t = $z.Maximum } -Compress))", 30000);
  const d = extractPowerShellJson(r);
  const t = Number(d.ok ? d.value?.t : NaN);
  return Number.isFinite(t) && t > 2000 ? Math.round((t / 10 - 273.15) * 10) / 10 : null;
}

/** Returns the alerts that should fire now (pure: easy to test). */
function evaluate({ cpu, disks }, a, recent, now = Date.now()) {
  const fired = [];
  const cool = (key) => !recent.some((x) => x.key === key && now - Date.parse(x.at) < COOLDOWN);
  if (Number.isFinite(cpu) && cpu >= a.cpuTemp && cool('cpu')) fired.push({ key: 'cpu', title: 'Your processor is running hot', body: `${Math.round(cpu)} °C (your alert is set at ${a.cpuTemp} °C). Make sure the air vents are clear; a demanding game or app may be the cause.`, value: cpu });
  for (const d of disks || []) {
    const key = `disk:${d.path}`;
    if (d.usedPct >= a.diskPct && cool(key)) fired.push({ key, title: `Drive ${d.path} is almost full`, body: `${d.usedPct}% used (your alert is set at ${a.diskPct}%). Tune-up → Clean up & free space can help.`, value: d.usedPct });
  }
  return fired;
}

async function check({ manual = false } = {}) {
  const a = settings();
  if (!a.enabled && !manual) return { ok: true, fired: [] };
  if (ctx.gamingModeActive && !manual) return { ok: true, fired: [], paused: true };
  const reading = { cpu: await cpuTemperature(), disks: drives() };
  const fired = manual ? [] : evaluate(reading, a, log());
  for (const f of fired) {
    log().unshift({ key: f.key, title: f.title, body: f.body, at: new Date().toISOString() });
    try {
      if (Notification.isSupported()) {
        const n = new Notification({ title: f.title, body: f.body, icon: APP_ICON_PATH });
        n.on('click', () => { try { require('./tray').showMainWindow(); notifyRenderer('alerts:open', { key: f.key }); } catch { /* window gone */ } });
        n.show();
      }
    } catch { /* notifications unavailable */ }
  }
  if (fired.length) { ctx.store.alertLog = log().slice(0, 30); saveStore(); notifyRenderer('alerts:fired', { fired }); }
  return { ok: true, fired, reading };
}

function startAlerts() {
  if (timer) return;
  setTimeout(() => check().catch(() => {}), 90000).unref?.();
  timer = setInterval(() => check().catch(() => {}), CHECK_EVERY); timer.unref?.();
}

handleIpc('alerts:get', async () => ({ ok: true, settings: settings(), log: log().slice(0, 15), reading: { cpu: null, disks: drives() } }));
handleIpc('alerts:set', (_event, payload = {}) => {
  const a = settings(); const p = isPlainObject(payload) ? payload : {};
  if (typeof p.enabled === 'boolean') a.enabled = p.enabled;
  if (Number.isFinite(Number(p.cpuTemp))) a.cpuTemp = Number(p.cpuTemp);
  if (Number.isFinite(Number(p.diskPct))) a.diskPct = Number(p.diskPct);
  settings(); saveStore();
  return { ok: true, settings: settings() };
});
handleIpc('alerts:check', async () => check({ manual: true }));

module.exports = { startAlerts, evaluateAlerts: evaluate, alertDrives: drives, ALERT_DEFAULTS: DEFAULTS };
