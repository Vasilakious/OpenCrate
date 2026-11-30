'use strict';
// OpenCrate 1.6.2 — Windows boot & startup impact and the privacy dashboard.
//
// Boot impact reads Windows' own boot-performance diagnostics (the Diagnostics-Performance
// event log): event 100 records how long each boot took, and events 101–110 name the apps,
// drivers and services that made a boot slower than usual. Reading that log needs
// administrator rights on most PCs, so OpenCrate asks once when the person chooses to.
//
// The privacy dashboard reads the per-user consent store Windows keeps for the camera,
// microphone and location (CapabilityAccessManager\ConsentStore). For each app Windows records
// when it last started and stopped using the device. It is a last-use record, not a full log,
// and OpenCrate only reads it: changes are made in Windows Settings.

const CAPABILITIES = ['webcam', 'microphone', 'location'];
const SETTINGS_PAGES = { webcam: 'ms-settings:privacy-webcam', microphone: 'ms-settings:privacy-microphone', location: 'ms-settings:privacy-location' };
const DEGRADATION_KIND = { 101: 'app', 102: 'driver', 103: 'service', 104: 'cache', 105: 'core', 106: 'background', 107: 'core', 108: 'core', 109: 'device', 110: 'core' };

function createWindowsInsights(deps) {
  const { runPowerShell, runOpenCrateScript, powershellLiteral, extractPowerShellJson, shell } = deps;
  const EMIT = "function OCOut($o) { [Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject $o -Depth 6 -Compress)) }\n";

  // ---------------------------------------------------------------- boot impact
  const BOOT_SCRIPT = (resultFile) => `${EMIT}$ErrorActionPreference = 'Stop'
$r = [ordered]@{ access = 'ok'; events = @(); lastBoot = $null; fastStartup = $null }
try { $os = Get-CimInstance Win32_OperatingSystem; $r.lastBoot = $os.LastBootUpTime.ToUniversalTime().ToString('o') } catch { }
try { $r.fastStartup = [int](Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name HiberbootEnabled -ErrorAction Stop).HiberbootEnabled } catch { }
try {
  $list = Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-Diagnostics-Performance/Operational'; Id = 100,101,102,103,106,109 } -MaxEvents 300 -ErrorAction Stop
  foreach ($e in $list) {
    $x = [xml]$e.ToXml(); $d = [ordered]@{}
    foreach ($n in $x.Event.EventData.Data) { if ($n.Name -in 'BootTime','MainPathBootTime','BootPostBootTime','IsDegradation','Name','FriendlyName','FileName','TotalTime','DegradationTime','Version','CompanyName') { $d[$n.Name] = [string]$n.'#text' } }
    $r.events += [ordered]@{ id = $e.Id; at = $e.TimeCreated.ToUniversalTime().ToString('o'); data = $d }
  }
} catch [System.UnauthorizedAccessException] { $r.access = 'denied' }
catch {
  $m = $_.Exception.Message
  if ($m -match 'unauthori[sz]ed|access is denied|0x80070005') { $r.access = 'denied' }
  elseif ($m -match 'No events were found') { $r.access = 'ok' }
  else { $r.access = 'error'; $r.message = $m }
}
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject $r -Depth 6 -Compress) -Encoding UTF8` : ''}
OCOut $r`;

  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
  const exeOf = (value) => { const m = /([^\\/"]+\.exe)\b/i.exec(String(value || '')); return m ? m[1].toLowerCase() : ''; };

  /** Turns raw events into a boot summary plus per-app/service delays. */
  function summarizeBoot(raw, now = Date.now()) {
    const events = Array.isArray(raw?.events) ? raw.events : [];
    const boots = events.filter((e) => e.id === 100).map((e) => ({
      at: e.at, totalMs: num(e.data?.BootTime), mainPathMs: num(e.data?.MainPathBootTime), postBootMs: num(e.data?.BootPostBootTime), degraded: String(e.data?.IsDegradation) === 'true' || String(e.data?.IsDegradation) === '1'
    })).filter((b) => b.totalMs !== null).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 10);
    const cutoff = now - 60 * 24 * 60 * 60 * 1000; // two months
    const groups = new Map();
    for (const e of events) {
      if (e.id === 100 || Date.parse(e.at) < cutoff) continue;
      const kind = DEGRADATION_KIND[e.id] || 'other';
      const name = String(e.data?.FriendlyName || e.data?.Name || e.data?.FileName || '').trim();
      if (!name) continue;
      const file = exeOf(e.data?.FileName || e.data?.Name);
      const key = `${kind}:${(file || name).toLowerCase()}`;
      const g = groups.get(key) || { kind, name, file, service: kind === 'service' ? String(e.data?.Name || '').trim() : '', count: 0, worstMs: 0, lastMs: 0, lastAt: null, company: String(e.data?.CompanyName || '') };
      g.count++;
      const delay = num(e.data?.DegradationTime) ?? num(e.data?.TotalTime) ?? 0;
      g.worstMs = Math.max(g.worstMs, delay);
      if (!g.lastAt || Date.parse(e.at) > Date.parse(g.lastAt)) { g.lastAt = e.at; g.lastMs = delay; }
      groups.set(key, g);
    }
    const slowest = [...groups.values()].sort((a, b) => b.worstMs - a.worstMs).slice(0, 15);
    const latest = boots[0] || null;
    const average = boots.length ? Math.round(boots.reduce((s, b) => s + b.totalMs, 0) / boots.length) : null;
    const phases = latest ? [
      { key: 'main', label: 'Until the desktop', ms: latest.mainPathMs },
      { key: 'post', label: 'Desktop settling', ms: latest.postBootMs }
    ].filter((p) => p.ms !== null) : [];
    const tips = [];
    if (raw?.fastStartup === 1) tips.push('Fast Startup is on: “Shut down” keeps part of Windows in memory, so only a Restart measures a full boot.');
    if (latest && latest.postBootMs > 30000) tips.push('Windows keeps working for a while after the desktop appears. Fewer startup apps shortens this part the most.');
    return {
      ok: true, platform: 'win32', access: raw?.access || 'ok', message: raw?.message || '',
      lastBoot: raw?.lastBoot || latest?.at || null,
      totalMs: latest?.totalMs ?? null, averageMs: average, phases, boots,
      // For the startup and services lists: exe file name → delay, service name → delay.
      appImpact: Object.fromEntries(slowest.filter((g) => g.kind === 'app' && g.file).map((g) => [g.file, { ms: g.worstMs, lastMs: g.lastMs, count: g.count, lastAt: g.lastAt }])),
      // Fallback for startup entries whose command runs a launcher (Update.exe --processStart App.exe).
      appNameImpact: Object.fromEntries(slowest.filter((g) => g.kind === 'app').map((g) => [g.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), { ms: g.worstMs, lastMs: g.lastMs, count: g.count, lastAt: g.lastAt }])),
      serviceImpact: Object.fromEntries(slowest.filter((g) => g.kind === 'service' && g.service).map((g) => [g.service.toLowerCase(), { ms: g.worstMs, lastMs: g.lastMs, count: g.count, lastAt: g.lastAt }])),
      slowest: slowest.map((g) => ({ kind: g.kind, name: g.name, ms: g.worstMs, count: g.count, lastAt: g.lastAt })),
      tips,
      note: 'Measured by Windows: the time from power-on until the PC is idle after you sign in. Delays are what Windows recorded when an item made a boot slower than usual.'
    };
  }

  async function bootImpact(_event, payload = {}) {
    const elevated = payload?.elevated === true;
    let raw = null;
    if (elevated) {
      const run = await runOpenCrateScript(BOOT_SCRIPT, true, 120000);
      if (!run.ok) return { ok: false, declined: run.declined, message: run.message || 'Windows did not return the boot history.' };
      raw = run.value?.[0] || null;
    } else {
      const r = await runPowerShell(BOOT_SCRIPT(null), 90000, 4 * 1024 * 1024);
      const d = extractPowerShellJson(r); raw = d.ok ? d.value : null;
    }
    if (!raw) return { ok: false, message: 'Windows did not return the boot history.' };
    const summary = summarizeBoot(raw);
    if (summary.access === 'denied') return { ...summary, needsAdmin: true };
    return summary;
  }

  // ---------------------------------------------------------------- privacy
  const PRIVACY_SCRIPT = `${EMIT}$ErrorActionPreference = 'SilentlyContinue'
$root = 'Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore'
function FT($v) { if ($v -and [int64]$v -gt 0) { try { return [DateTime]::FromFileTimeUtc([int64]$v).ToString('o') } catch { } }; return $null }
function Entry($key, $packaged) {
  $p = Get-ItemProperty -LiteralPath $key.PSPath
  $name = $key.PSChildName; $label = $null; $exists = $null
  if (-not $packaged) {
    $path = $name -replace '#', '\\'
    $exists = Test-Path -LiteralPath $path
    if ($exists) { $vi = (Get-Item -LiteralPath $path).VersionInfo; $label = if ($vi.FileDescription) { $vi.FileDescription } elseif ($vi.ProductName) { $vi.ProductName } else { $null } }
    $name = $path
  }
  [ordered]@{ id = $name; label = $label; packaged = $packaged; exists = $exists; value = [string]$p.Value; start = (FT $p.LastUsedTimeStart); stop = (FT $p.LastUsedTimeStop) }
}
$out = [ordered]@{}
foreach ($cap in @(${CAPABILITIES.map((c) => `'${c}'`).join(', ')})) {
  $u = "HKCU:\\$root\\$cap"; $m = "HKLM:\\$root\\$cap"
  $apps = @()
  foreach ($k in (Get-ChildItem -LiteralPath $u | Where-Object { $_.PSChildName -ne 'NonPackaged' })) { $apps += (Entry $k $true) }
  foreach ($k in (Get-ChildItem -LiteralPath "$u\\NonPackaged")) { $apps += (Entry $k $false) }
  $out[$cap] = [ordered]@{ device = [string](Get-ItemProperty -LiteralPath $m).Value; user = [string](Get-ItemProperty -LiteralPath $u).Value; apps = $apps }
}
OCOut $out`;

  // “Microsoft.WindowsCamera_8wekyb3d8bbwe” → “Windows Camera”
  function packagedName(id) {
    const base = String(id).replace(/_[a-z0-9]{13}$/i, '');
    const last = base.split('.').filter(Boolean).pop() || base;
    return last.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim() || base;
  }
  function summarizePrivacy(raw, now = Date.now()) {
    const result = { ok: true, platform: 'win32', capabilities: [] };
    for (const cap of CAPABILITIES) {
      const c = raw?.[cap] || {};
      const apps = (Array.isArray(c.apps) ? c.apps : c.apps ? [c.apps] : []).map((a) => {
        const lastStart = a.start ? Date.parse(a.start) : null; const lastStop = a.stop ? Date.parse(a.stop) : null;
        const inUse = Boolean(lastStart && (!lastStop || lastStop < lastStart));
        const name = a.packaged ? packagedName(a.id) : (a.label || String(a.id).split('\\').pop());
        return { id: String(a.id), name, packaged: Boolean(a.packaged), path: a.packaged ? null : String(a.id), removed: a.packaged ? false : a.exists === false, allowed: a.value !== 'Deny', inUse, lastUsed: inUse ? now : (lastStop || lastStart || null) };
      }).sort((a, b) => Number(b.inUse) - Number(a.inUse) || (b.lastUsed || 0) - (a.lastUsed || 0) || a.name.localeCompare(b.name));
      result.capabilities.push({
        id: cap, settings: SETTINGS_PAGES[cap],
        deviceAllowed: c.device !== 'Deny', userAllowed: c.user !== 'Deny',
        inUse: apps.filter((a) => a.inUse).map((a) => a.name),
        apps: apps.slice(0, 80)
      });
    }
    result.note = 'Windows records when each app last started and stopped using these devices. It is a last-use record, not a full history, and apps that never asked Windows (for example drivers) do not appear.';
    return result;
  }
  async function privacy() {
    const r = await runPowerShell(PRIVACY_SCRIPT, 60000, 4 * 1024 * 1024);
    const d = extractPowerShellJson(r);
    if (!d.ok) return { ok: false, message: 'Windows did not return the privacy records.' };
    return summarizePrivacy(d.value);
  }
  async function openPrivacySettings(_event, payload = {}) {
    const page = SETTINGS_PAGES[String(payload?.capability || '')];
    if (!page) return { ok: false, message: 'Unknown setting.' };
    await shell.openExternal(page);
    return { ok: true };
  }

  const handlers = {
    'boot:impact': bootImpact,
    'privacy:get': async () => privacy(),
    'privacy:open-settings': openPrivacySettings,
    'privacy:revoke': async () => ({ ok: false, message: 'Change camera, microphone and location access in Windows Settings.' })
  };
  return { handlers, summarizeBoot, summarizePrivacy, packagedName, BOOT_SCRIPT, PRIVACY_SCRIPT };
}

module.exports = { createWindowsInsights };
