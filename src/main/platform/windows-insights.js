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
  // 1.6.3: the log is read with .NET's EventLogReader, so "access denied" and "no events" are
  // recognised by exception type, not by the (translated) error text. Before, a Greek or Spanish
  // Windows reported "access denied" as an unknown error, so the "Read boot history" button never
  // appeared. The script also reports why Windows might not be recording boots at all (the
  // Diagnostic Policy Service or the log switched off, which some tune-up tools do), plus the
  // firmware time and the kind of the last start, which every user can read.
  const BOOT_LOG = 'Microsoft-Windows-Diagnostics-Performance/Operational';
  const BOOT_SCRIPT = (resultFile) => `${EMIT}$ErrorActionPreference = 'Stop'
$r = [ordered]@{ access = 'ok'; events = @(); lastBoot = $null; fastStartup = $null; dps = $null; dpsStart = $null; logEnabled = $null; firmwareMs = $null; bootType = $null }
try { $os = Get-CimInstance Win32_OperatingSystem; $r.lastBoot = $os.LastBootUpTime.ToUniversalTime().ToString('o') } catch { }
try { $pw = Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -ErrorAction Stop; $r.fastStartup = [int]$pw.HiberbootEnabled; if ($pw.FwPOSTTime) { $r.firmwareMs = [int64]$pw.FwPOSTTime } } catch { }
try { $s = Get-Service -Name DPS -ErrorAction Stop; $r.dps = [string]$s.Status; $r.dpsStart = [string]$s.StartType } catch { $r.dps = 'missing' }
try { $cfg = New-Object System.Diagnostics.Eventing.Reader.EventLogConfiguration(${powershellLiteral(BOOT_LOG)}); $r.logEnabled = [bool]$cfg.IsEnabled } catch { }
try {
  $kb = Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Boot'; Id = 27 } -MaxEvents 1 -ErrorAction Stop
  if ($kb) { $x = [xml]$kb.ToXml(); foreach ($n in $x.Event.EventData.Data) { if ($n.Name -eq 'BootType') { $r.bootType = [int]$n.'#text' } } }
} catch { }
try {
  $q = New-Object System.Diagnostics.Eventing.Reader.EventLogQuery(${powershellLiteral(BOOT_LOG)}, [System.Diagnostics.Eventing.Reader.PathType]::LogName, '*[System[(EventID=100 or EventID=101 or EventID=102 or EventID=103 or EventID=106 or EventID=109)]]')
  $q.ReverseDirection = $true
  $reader = New-Object System.Diagnostics.Eventing.Reader.EventLogReader($q)
  $count = 0
  while ($count -lt 300) {
    $e = $reader.ReadEvent(); if ($null -eq $e) { break }
    $x = [xml]$e.ToXml(); $d = [ordered]@{}
    foreach ($n in $x.Event.EventData.Data) { if ($n.Name -in 'BootTime','MainPathBootTime','BootPostBootTime','IsDegradation','Name','FriendlyName','FileName','TotalTime','DegradationTime','Version','CompanyName') { $d[$n.Name] = [string]$n.'#text' } }
    $r.events += [ordered]@{ id = $e.Id; at = $e.TimeCreated.ToUniversalTime().ToString('o'); data = $d }
    $e.Dispose(); $count++
  }
  $reader.Dispose()
} catch [System.UnauthorizedAccessException] { $r.access = 'denied' }
catch [System.Diagnostics.Eventing.Reader.EventLogNotFoundException] { $r.access = 'missing' }
catch {
  $ex = $_.Exception; while ($ex.InnerException) { if ($ex -is [System.UnauthorizedAccessException]) { break }; $ex = $ex.InnerException }
  if ($ex -is [System.UnauthorizedAccessException] -or $ex.HResult -eq -2147024891 -or $_.CategoryInfo.Category -eq 'PermissionDenied') { $r.access = 'denied' }
  else { $r.access = 'error'; $r.message = [string]$_.Exception.Message }
}
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject $r -Depth 6 -Compress) -Encoding UTF8` : ''}
OCOut $r`;

  // Turns boot recording back on: the Diagnostic Policy Service (automatic, started) and the log.
  const ENABLE_SCRIPT = (resultFile) => `${EMIT}$r = [ordered]@{ ok = $true; message = '' }
try { Set-Service -Name DPS -StartupType Automatic -ErrorAction Stop; Start-Service -Name DPS -ErrorAction SilentlyContinue } catch { $r.ok = $false; $r.message = [string]$_.Exception.Message }
try { $cfg = New-Object System.Diagnostics.Eventing.Reader.EventLogConfiguration(${powershellLiteral(BOOT_LOG)}); if (-not $cfg.IsEnabled) { $cfg.IsEnabled = $true; $cfg.SaveChanges() } } catch { $r.ok = $false; $r.message = [string]$_.Exception.Message }
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject $r -Compress) -Encoding UTF8` : ''}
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
    const firmwareMs = num(raw?.firmwareMs) && raw.firmwareMs < 10 * 60 * 1000 ? raw.firmwareMs : null;
    const phases = latest ? [
      { key: 'firmware', label: 'Firmware (BIOS/UEFI)', ms: firmwareMs },
      { key: 'main', label: 'Until the desktop', ms: latest.mainPathMs },
      { key: 'post', label: 'Desktop settling', ms: latest.postBootMs }
    ].filter((p) => p.ms !== null) : [];
    // Why there may be no measurement at all.
    const dpsOff = raw?.dps === 'missing' || /disabled/i.test(String(raw?.dpsStart || '')) || (raw?.dps && !/running/i.test(String(raw.dps)));
    const recordingOff = Boolean(dpsOff || raw?.logEnabled === false || raw?.access === 'missing');
    const lastBootMs = raw?.lastBoot ? Date.parse(raw.lastBoot) : null;
    const newestAt = latest ? Date.parse(latest.at) : null;
    // Event 100 is written once the PC has settled after sign-in, which can take several minutes.
    const pendingSinceBoot = Boolean(lastBootMs && (!newestAt || newestAt < lastBootMs));
    const tips = [];
    if (raw?.bootType === 1) tips.push('Your last start was a Fast Startup (Shut down, then power on). Use Restart for a full, measured boot.');
    else if (raw?.fastStartup === 1) tips.push('Fast Startup is on: “Shut down” keeps part of Windows in memory, so only a Restart measures a full boot.');
    if (latest && latest.postBootMs > 30000) tips.push('Windows keeps working for a while after the desktop appears. Fewer startup apps shortens this part the most.');
    return {
      ok: true, platform: 'win32', access: raw?.access || 'ok', message: raw?.message || '',
      recordingOff, dpsState: raw?.dps || null, dpsStart: raw?.dpsStart || null, logEnabled: raw?.logEnabled ?? null, pendingSinceBoot,
      lastBootType: raw?.bootType === 1 ? 'fast-startup' : raw?.bootType === 0 ? 'full' : raw?.bootType === 2 ? 'resume' : null, firmwareMs,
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

  // The last reading made with administrator approval is kept, so the card does not ask again
  // until Windows has recorded something newer than it.
  const cacheGet = () => { try { return deps.getStore?.()?.bootCache || null; } catch { return null; } };
  const cacheSet = (raw) => { try { const st = deps.getStore?.(); if (st) { st.bootCache = { at: new Date().toISOString(), raw }; deps.saveStore?.(); } } catch { /* optional */ } };
  async function bootImpact(_event, payload = {}) {
    const elevated = payload?.elevated === true;
    let raw = null;
    if (elevated) {
      const run = await runOpenCrateScript(BOOT_SCRIPT, true, 120000);
      if (!run.ok) return { ok: false, declined: run.declined, message: run.message || 'Windows did not return the boot history.' };
      raw = run.value?.[0] || null;
      if (raw && raw.access === 'ok') cacheSet(raw);
    } else {
      const r = await runPowerShell(BOOT_SCRIPT(null), 90000, 4 * 1024 * 1024);
      const d = extractPowerShellJson(r); raw = d.ok ? d.value : null;
    }
    if (!raw) return { ok: false, message: 'Windows did not return the boot history.' };
    if (raw.access === 'ok' && !elevated) cacheSet(raw);
    if (raw.access === 'denied') {
      const cached = cacheGet();
      // Show the saved reading (with today's service and boot details) instead of asking again.
      if (cached?.raw?.events?.length) {
        const merged = summarizeBoot({ ...cached.raw, lastBoot: raw.lastBoot, fastStartup: raw.fastStartup, dps: raw.dps, dpsStart: raw.dpsStart, logEnabled: raw.logEnabled, firmwareMs: raw.firmwareMs, bootType: raw.bootType, access: 'ok' });
        return { ...merged, fromCache: true, cachedAt: cached.at, needsRefresh: merged.pendingSinceBoot };
      }
      return { ...summarizeBoot(raw), needsAdmin: true };
    }
    return summarizeBoot(raw);
  }
  async function enableBootRecording() {
    const run = await runOpenCrateScript(ENABLE_SCRIPT, true, 120000);
    if (!run.ok) return { ok: false, declined: run.declined, message: run.message || 'Windows did not accept the change.' };
    const v = run.value?.[0] || {};
    return v.ok ? { ok: true, message: 'Boot recording is on. Restart the PC, wait a few minutes after signing in, then check again.' } : { ok: false, message: `Windows did not accept the change. ${String(v.message || '').slice(0, 200)}` };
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
    'boot:enable-recording': async () => enableBootRecording(),
    'privacy:get': async () => privacy(),
    'privacy:open-settings': openPrivacySettings,
    'privacy:revoke': async () => ({ ok: false, message: 'Change camera, microphone and location access in Windows Settings.' })
  };
  return { handlers, summarizeBoot, summarizePrivacy, packagedName, BOOT_SCRIPT, ENABLE_SCRIPT, PRIVACY_SCRIPT };
}

module.exports = { createWindowsInsights };
