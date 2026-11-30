'use strict';
// OpenCrate 1.6.3 — battery report: how much charge the battery still holds compared with when it
// was new, its charge cycles, and how that changed over time.
//
// Windows: `powercfg /batteryreport /xml` (no administrator rights needed) includes the design
// capacity, the current full-charge capacity, the cycle count and a capacity history Windows has
// kept since it was installed.
// Linux: the kernel reports the same values in /sys/class/power_supply; Linux keeps no history,
// so OpenCrate records one reading a day (at most) and draws the trend from those.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ctx = require('./context');
const { handleIpc, saveStore, IS_LINUX } = ctx;
const { runProcess, runPowerShell } = require('./processes');
const { extractPowerShellJson, powershellLiteral } = require('./util');
const { runOpenCrateScript, PS_REGISTRY_HELPERS } = require('./scripts');

const DAY = 24 * 60 * 60 * 1000;

const tag = (xml, name) => { const m = new RegExp(`<${name}>([^<]*)</${name}>`, 'i').exec(xml); return m ? m[1].trim() : ''; };
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
const health = (full, design) => (full && design ? Math.round((full / design) * 1000) / 10 : null);

/** Parses the XML of `powercfg /batteryreport /xml`. */
function parseBatteryReportXml(xml) {
  const text = String(xml || '');
  const batteries = [];
  for (const m of text.matchAll(/<Battery>([\s\S]*?)<\/Battery>/gi)) {
    const b = m[1];
    const design = num(tag(b, 'DesignCapacity')); const full = num(tag(b, 'FullChargeCapacity'));
    batteries.push({ name: [tag(b, 'Manufacturer'), tag(b, 'Id')].filter(Boolean).join(' ') || 'Battery', chemistry: tag(b, 'Chemistry'), designMWh: design, fullMWh: full, cycles: num(tag(b, 'CycleCount')), health: health(full, design) });
  }
  const history = [];
  for (const m of text.matchAll(/<HistoryEntry\s+([^>]*)\/?>/gi)) {
    const attrs = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const design = num(attrs.DesignCapacity); const full = num(attrs.FullChargeCapacity);
    if (!full) continue;
    history.push({ date: (attrs.EndDate || attrs.StartDate || '').slice(0, 10), fullMWh: full, designMWh: design, cycles: num(attrs.CycleCount), health: health(full, design) });
  }
  return { batteries, history: history.slice(-120) };
}

function readLinuxBatteries(root = '') {
  const base = path.join(root || '/', 'sys/class/power_supply');
  const out = [];
  let dirs = []; try { dirs = fs.readdirSync(base); } catch { return out; }
  for (const d of dirs) {
    const p = (f) => { try { return fs.readFileSync(path.join(base, d, f), 'utf8').trim(); } catch { return ''; } };
    if (p('type') !== 'Battery' || p('scope') === 'Device') continue;
    // energy_* is in µWh, charge_* in µAh; both give the same ratio.
    const full = num(p('energy_full')) || num(p('charge_full'));
    const design = num(p('energy_full_design')) || num(p('charge_full_design'));
    const unitIsEnergy = Boolean(num(p('energy_full')));
    out.push({ name: [p('manufacturer'), p('model_name')].filter(Boolean).join(' ') || d, chemistry: p('technology'), designMWh: unitIsEnergy && design ? design / 1000 : null, fullMWh: unitIsEnergy && full ? full / 1000 : null, cycles: num(p('cycle_count')), health: health(full, design), id: d });
  }
  return out;
}
function history() { if (!Array.isArray(ctx.store.batteryHistory)) ctx.store.batteryHistory = []; return ctx.store.batteryHistory; }
/** Linux: at most one reading per day. */
function recordLinuxReading(now = Date.now()) {
  if (!IS_LINUX) return;
  const b = readLinuxBatteries()[0]; if (!b || !b.health) return;
  const h = history(); const last = h[h.length - 1];
  if (last && now - Date.parse(last.date) < DAY - 60000) return;
  h.push({ date: new Date(now).toISOString().slice(0, 10), health: b.health, cycles: b.cycles, fullMWh: b.fullMWh });
  ctx.store.batteryHistory = h.slice(-400);
  try { saveStore(); } catch { /* later */ }
}

async function report() {
  if (process.platform === 'win32') {
    const file = path.join(os.tmpdir(), `opencrate-battery-${process.pid}.xml`);
    const r = await runProcess('powercfg.exe', ['/batteryreport', '/xml', '/output', file], { timeout: 60000 });
    let xml = ''; try { xml = fs.readFileSync(file, 'utf8'); fs.rmSync(file, { force: true }); } catch { /* none */ }
    if (!r.ok && !xml) return { ok: false, message: 'Windows did not create a battery report.' };
    const parsed = parseBatteryReportXml(xml.replace(/^﻿/, ''));
    if (!parsed.batteries.length) return { ok: true, present: false };
    return { ok: true, present: true, ...parsed, source: 'powercfg' };
  }
  if (IS_LINUX) {
    recordLinuxReading();
    const batteries = readLinuxBatteries();
    if (!batteries.length) return { ok: true, present: false };
    return { ok: true, present: true, batteries, history: history().slice(-180), source: 'sysfs', note: 'Linux keeps no battery history, so OpenCrate records one reading a day while it runs.' };
  }
  return { ok: true, present: false };
}

function startBatteryRecording() {
  if (!IS_LINUX) return;
  setTimeout(() => recordLinuxReading(), 60000).unref?.();
  setInterval(() => recordLinuxReading(), 6 * 60 * 60 * 1000).unref?.();
}

handleIpc('battery:report', async () => report());

// ---------------------------------------------------------------- charge limit (Windows)
// Linux has the "Limit battery charge to 80%" tune-up option, which writes the kernel's
// charge_control_end_threshold. Windows has no common switch: each laptop maker has its own
// tool. OpenCrate sets it itself where the maker offers a command-line tool (Dell Command |
// Configure), and otherwise says where the setting lives on this laptop.
const CCTK_DIRS = ['Dell\\Command Configure\\X86_64', 'Dell\\Command Configure\\X86'];
const VENDOR_HELP = [
  { match: /lenovo/i, vendor: 'Lenovo', how: 'Open Lenovo Vantage (or Lenovo Commercial Vantage) → Device → Power → Battery Charge Threshold. IdeaPad and Legion models call it “Conservation mode” (stops at about 60–80%).' },
  { match: /asus/i, vendor: 'ASUS', how: 'Open MyASUS → Customization → Battery Health Charging and choose Balanced (stops at 80%) or Maximum lifespan (60%).' },
  { match: /hp|hewlett/i, vendor: 'HP', how: 'HP laptops keep it in the BIOS: restart, press F10, then Advanced → Battery Health Manager → “Maximize my battery health”. Some models also show it in HP Power Manager or myHP.' },
  { match: /microsoft/i, vendor: 'Microsoft Surface', how: 'Open the Surface app → Battery → Smart Charging, or turn on “Enable Battery Limit Mode” in the Surface UEFI (stops at 50%).' },
  { match: /samsung/i, vendor: 'Samsung', how: 'Open Samsung Settings → Battery → Protect battery (stops at 85%).' },
  { match: /micro-star|msi/i, vendor: 'MSI', how: 'Open MSI Center → General Settings → Battery Health Option and choose Balanced or Best for Battery.' },
  { match: /acer/i, vendor: 'Acer', how: 'Open Acer Care Center or AcerSense → Battery → Battery charge limit (80%).' },
  { match: /framework/i, vendor: 'Framework', how: 'Restart, press F2 for the BIOS, then Advanced → Battery Charge Limit.' },
  { match: /huawei|honor/i, vendor: 'Huawei', how: 'Open PC Manager → Settings → Battery → Smart charging.' },
  { match: /lg electronics|^lg$/i, vendor: 'LG', how: 'Open LG Smart Assistant → Battery Care Mode (stops at 80%).' },
  { match: /dell/i, vendor: 'Dell', how: 'Install Dell Command | Configure from dell.com/support so OpenCrate can set it here, or use Dell Power Manager / Dell Optimizer → Battery → Custom (for example 50–80%).' }
];
function cctkPath() {
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)) {
    for (const d of CCTK_DIRS) { const f = path.win32.join(base, d, 'cctk.exe'); try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ } }
  }
  return null;
}
function vendorHelp(manufacturer) { return VENDOR_HELP.find((v) => v.match.test(String(manufacturer || ''))) || null; }

async function chargeLimitStatus() {
  if (IS_LINUX) return { ok: true, platform: 'linux', supported: false, message: 'On Linux, use Linux tune-up → Optional settings → “Limit battery charge to 80%”.' };
  if (process.platform !== 'win32') return { ok: true, supported: false };
  const r = await runPowerShell("$cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue; $b = @(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue).Count; [Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject @{ m = [string]$cs.Manufacturer; model = [string]$cs.Model; b = $b } -Compress))", 30000);
  const d = extractPowerShellJson(r);
  const manufacturer = d.ok ? String(d.value?.m || '').trim() : '';
  const hasBattery = d.ok ? Number(d.value?.b) > 0 : false;
  if (!hasBattery) return { ok: true, supported: false, battery: false, manufacturer };
  const help = vendorHelp(manufacturer);
  const cctk = /dell/i.test(manufacturer) ? cctkPath() : null;
  return { ok: true, battery: true, supported: Boolean(cctk), method: cctk ? 'cctk' : (help ? 'vendor' : 'none'), manufacturer, model: d.ok ? String(d.value?.model || '') : '', vendor: help?.vendor || manufacturer || 'your laptop maker', how: help?.how || 'Look for “battery health”, “charge threshold” or “conservation mode” in your laptop maker’s app or in the BIOS setup.' };
}
const LIMITS = { 80: 'Custom:50-80', 60: 'Custom:50-60', 100: 'Standard' };
async function setChargeLimit(_event, payload = {}) {
  if (process.platform !== 'win32') return { ok: false, message: 'This is set from Linux tune-up on Linux.' };
  const stop = Number(payload?.stop);
  const value = LIMITS[stop]; if (!value) return { ok: false, message: 'Choose 60%, 80% or 100%.' };
  const cctk = cctkPath(); if (!cctk) return { ok: false, message: 'Dell Command | Configure is not installed.' };
  const arg = `--PrimaryBattChargeCfg=${value}`;
  const run = await runOpenCrateScript((file) => `${PS_REGISTRY_HELPERS}
$r = [ordered]@{ ok = $true; output = '' }
try { $o = & ${powershellLiteral(cctk)} ${powershellLiteral(arg)} 2>&1 | Out-String; $r.output = $o.Trim(); if ($LASTEXITCODE -ne 0) { $r.ok = $false; $r.code = $LASTEXITCODE } } catch { $r.ok = $false; $r.output = $_.Exception.Message }
OCEmit $r ${file ? powershellLiteral(file) : '$null'}`, true, 120000);
  if (!run.ok) return { ok: false, declined: run.declined, message: run.message };
  const v = run.value[0] || {};
  // cctk exits with 65 or 58 when a BIOS (setup) password is set.
  if (!v.ok) return { ok: false, message: /password/i.test(v.output || '') || [58, 65].includes(Number(v.code)) ? 'Your BIOS has a setup password, so Dell Command | Configure could not change it. Use Dell Power Manager instead.' : `Dell Command | Configure did not accept the change. ${String(v.output || '').slice(0, 300)}` };
  ctx.store.preferences.chargeLimit = stop;
  saveStore();
  return { ok: true, stop, message: stop === 100 ? 'The battery charges to 100% again.' : `The battery now stops charging at ${stop}% (and starts again below 50%).` };
}
handleIpc('battery:charge-limit', async () => ({ ...(await chargeLimitStatus()), current: ctx.store.preferences?.chargeLimit || null }));
handleIpc('battery:set-charge-limit', setChargeLimit);


module.exports = { parseBatteryReportXml, readLinuxBatteries, recordLinuxReading, startBatteryRecording, vendorHelp, LIMITS };
