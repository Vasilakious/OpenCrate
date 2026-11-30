'use strict';
// Leftover scan and removal after an uninstall, with backups.
const { app, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const ctx = require('./context');
const { handleIpc } = ctx;
const { powershellLiteral, ensureWindows, isPlainObject } = require('./util');
const { runOpenCrateScript } = require('./scripts');

// ---- Leftovers after uninstalling an app (1.5.8) ----
// WinGet runs the publisher's uninstaller, which often leaves settings folders and registry keys.
// The scan is read-only and only looks for EXACT names derived from the app (its name, package ID
// and publisher\app) in AppData, ProgramData, Program Files and the Software registry keys —
// never broad wildcards. Removal only accepts items from OpenCrate's own last scan: folders go to
// the Recycle Bin and registry keys are exported to a .reg backup before they are deleted.
const LEFTOVER_PROTECTED_NAMES = new Set(['windows', 'microsoft', 'common files', 'windowsapps', 'microsoft shared', 'packages', 'temp', 'tmp', 'programs', 'system32', 'syswow64', 'users', 'public', 'default', 'microsoft.net', 'windows defender', 'windows nt', 'windowspowershell', 'internet explorer', 'application data', 'opencrate', 'classes', 'policies', 'wow6432node', 'clients', 'registeredapplications', 'intel', 'nvidia', 'nvidia corporation', 'amd', 'realtek', 'dell', 'hp', 'lenovo', 'app', 'apps', 'data', 'cache', 'config', 'settings', 'update', 'updater', 'installer', 'setup', 'tools', 'common', 'shared', 'local', 'roaming', 'locallow', 'appdata', 'programdata', 'program files', 'package cache', 'crashdumps', 'd3dscache', 'fonts', 'start menu']);
let lastLeftoverScan = null;
function leftoverNameVariants(info) {
  const out = new Set();
  const add = (value) => {
    const v = String(value || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (v.length < 3 || v.length > 80 || LEFTOVER_PROTECTED_NAMES.has(v.toLowerCase())) return;
    out.add(v);
  };
  const name = String(info.name || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+v?\d+(\.\d+)+.*$/i, '').trim();
  add(name); add(name.replace(/\s+/g, ''));
  const idParts = String(info.packageId || '').split('.').filter(Boolean);
  if (idParts.length >= 2) { add(idParts.slice(1).join('.')); add(idParts[idParts.length - 1]); }
  if (info.catalogId && !/^[a-z0-9]{1,3}$/.test(info.catalogId)) add(info.catalogId);
  return [...out].slice(0, 8);
}
function leftoverPublisherVariants(info) {
  const out = new Set();
  const add = (value) => { const v = String(value || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim(); if (v.length >= 2 && v.length <= 80) out.add(v); };
  add(info.publisher); add(String(info.publisher || '').replace(/,?\s+(inc|llc|ltd|gmbh|corp|corporation|co)\.?$/i, ''));
  const first = String(info.packageId || '').split('.')[0]; if (first && first.length >= 2) add(first);
  // Publishers are only ever used as the parent folder (publisher\\app), never removed themselves.
  return [...out].slice(0, 4);
}
function buildLeftoverScanScript(config) {
  return `$ErrorActionPreference = 'SilentlyContinue'
$cfg = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(config))}
$items = New-Object System.Collections.Generic.List[object]
$seen = @{}
$stillInstalled = $false
$roots = @(
  @{ path = [Environment]::GetFolderPath('ApplicationData'); admin = $false; label = 'AppData (Roaming)' },
  @{ path = [Environment]::GetFolderPath('LocalApplicationData'); admin = $false; label = 'AppData (Local)' },
  @{ path = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs'); admin = $false; label = 'Local Programs' },
  @{ path = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) '..\\LocalLow'); admin = $false; label = 'AppData (LocalLow)' },
  @{ path = [Environment]::GetFolderPath('CommonApplicationData'); admin = $true; label = 'ProgramData' },
  @{ path = $env:ProgramFiles; admin = $true; label = 'Program Files' },
  @{ path = \${env:ProgramFiles(x86)}; admin = $true; label = 'Program Files (x86)' }
)
# Folders another installed program still uses are never offered.
$inUse = New-Object System.Collections.Generic.List[string]
foreach ($u in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')) {
  foreach ($e in @(Get-ItemProperty -Path $u)) { if ($e.InstallLocation -and $e.DisplayName -and ($cfg.names -notcontains [string]$e.DisplayName)) { $inUse.Add(([string]$e.InstallLocation).TrimEnd('\\')) } }
}
function UsedByOther([string]$p) { foreach ($l in $inUse) { if ($l -and ($l.StartsWith($p, [StringComparison]::OrdinalIgnoreCase) -or $p.StartsWith($l + '\\', [StringComparison]::OrdinalIgnoreCase) -or $p -ieq $l)) { return $true } }; return $false }
function AddFolder([string]$full, [bool]$admin, [string]$where) {
  if (-not $full -or $seen.ContainsKey($full.ToLowerInvariant())) { return }
  if (-not (Test-Path -LiteralPath $full -PathType Container)) { return }
  $full = (Resolve-Path -LiteralPath $full).ProviderPath
  if (UsedByOther $full) { return }
  $seen[$full.ToLowerInvariant()] = $true
  $bytes = 0; $files = 0
  foreach ($f in @(Get-ChildItem -LiteralPath $full -Recurse -Force -File -ErrorAction SilentlyContinue | Select-Object -First 200000)) { $bytes += $f.Length; $files++ }
  $items.Add([pscustomobject]@{ kind = 'folder'; path = $full; where = $where; admin = $admin; bytes = $bytes; files = $files })
}
foreach ($r in $roots) {
  if (-not $r.path) { continue }
  foreach ($n in $cfg.names) {
    AddFolder (Join-Path $r.path $n) $r.admin $r.label
    foreach ($pub in $cfg.publishers) { AddFolder (Join-Path (Join-Path $r.path $pub) $n) $r.admin $r.label }
  }
}
if ($cfg.installLocation) { AddFolder ([string]$cfg.installLocation) ([string]$cfg.installLocation -notlike ([Environment]::GetFolderPath('UserProfile') + '*')) 'Install folder' }
function AddKey([string]$key, [bool]$admin, [string]$where) {
  if ($seen.ContainsKey($key.ToLowerInvariant())) { return }
  if (-not (Test-Path -LiteralPath ('Registry::' + $key))) { return }
  $seen[$key.ToLowerInvariant()] = $true
  $count = @(Get-ChildItem -LiteralPath ('Registry::' + $key) -Recurse -ErrorAction SilentlyContinue).Count
  $items.Add([pscustomobject]@{ kind = 'registry'; path = $key; where = $where; admin = $admin; bytes = 0; files = $count })
}
$hives = @(@{ k = 'HKEY_CURRENT_USER\\Software'; a = $false; w = 'Registry (your user)' }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE'; a = $true; w = 'Registry (this PC)' }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node'; a = $true; w = 'Registry (this PC, 32-bit)' })
foreach ($h in $hives) {
  foreach ($n in $cfg.names) {
    AddKey ($h.k + '\\' + $n) $h.a $h.w
    foreach ($pub in $cfg.publishers) { AddKey ($h.k + '\\' + $pub + '\\' + $n) $h.a $h.w }
  }
}
# Uninstall entries left behind for this app (their program is gone).
foreach ($u in @(@{ k = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; a = $false }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; a = $true }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; a = $true })) {
  foreach ($sub in @(Get-ChildItem -LiteralPath ('Registry::' + $u.k))) {
    $p = Get-ItemProperty -LiteralPath $sub.PSPath
    if (-not $p.DisplayName) { continue }
    $match = $false; foreach ($n in $cfg.names) { if ([string]$p.DisplayName -ieq $n -or ([string]$p.DisplayName).StartsWith($n + ' ', [StringComparison]::OrdinalIgnoreCase)) { $match = $true } }
    if (-not $match) { continue }
    $exe = ([string]$p.UninstallString) -replace '^"([^"]+)".*$', '$1' -replace '^(\\S+\\.exe).*$', '$1'
    $gone = (-not $p.InstallLocation -or -not (Test-Path -LiteralPath ([string]$p.InstallLocation))) -and (-not $exe -or -not (Test-Path -LiteralPath $exe))
    if ($gone) { AddKey ($u.k + '\\' + $sub.PSChildName) $u.a 'Uninstall entry (program is gone)' } else { $stillInstalled = $true }
  }
}
$json = ConvertTo-Json -InputObject ([pscustomobject]@{ installed = $stillInstalled; items = @($items.ToArray()) }) -Depth 5 -Compress
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function buildLeftoverRemoveScript(items, backupFile, resultFile) {
  return `$ErrorActionPreference = 'Stop'
$items = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(items))}
$backup = ${powershellLiteral(backupFile)}
$resultFile = ${resultFile ? powershellLiteral(resultFile) : '$null'}
Add-Type -AssemblyName Microsoft.VisualBasic
$out = New-Object System.Collections.Generic.List[object]
foreach ($it in $items) {
  try {
    if ($it.kind -eq 'registry') {
      $tmp = [IO.Path]::GetTempFileName()
      & reg.exe export ([string]$it.path) $tmp /y | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'The registry key could not be backed up, so it was left in place.' }
      $text = [IO.File]::ReadAllText($tmp)
      if (-not (Test-Path -LiteralPath $backup)) { [IO.File]::WriteAllText($backup, $text, [Text.Encoding]::Unicode) } else { [IO.File]::AppendAllText($backup, ([Environment]::NewLine + ($text -replace '^Windows Registry Editor Version 5\\.00\\s*', '')), [Text.Encoding]::Unicode) }
      Remove-Item -LiteralPath $tmp -Force
      Remove-Item -LiteralPath ('Registry::' + [string]$it.path) -Recurse -Force
    } else {
      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory([string]$it.path, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
    }
    $out.Add([pscustomobject]@{ id = $it.id; ok = $true })
  } catch { $out.Add([pscustomobject]@{ id = $it.id; ok = $false; message = $_.Exception.Message }) }
}
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 3 -Compress
if ($resultFile) { [IO.File]::WriteAllText($resultFile, $json, [Text.Encoding]::UTF8) }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function newToken() { return createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 24); }
async function scanOneApp(payload = {}) {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  const info = { name: String(input.name || '').slice(0, 120), publisher: String(input.publisher || '').slice(0, 120), packageId: typeof input.packageId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+\-]{0,159}$/.test(input.packageId) ? input.packageId : '', catalogId: typeof input.catalogId === 'string' ? input.catalogId.slice(0, 80) : '' };
  const names = leftoverNameVariants(info);
  if (!names.length) return { ok: false, message: 'OpenCrate cannot look for leftovers of this app safely — its name is too short or too generic.' };
  const installLocation = typeof input.installLocation === 'string' && path.win32.isAbsolute(input.installLocation) && input.installLocation.length < 260 && !/^[a-z]:\\?$/i.test(input.installLocation.trim()) ? input.installLocation : '';
  const run = await runOpenCrateScript(() => buildLeftoverScanScript({ names, publishers: leftoverPublisherVariants(info), installLocation }), false, 180000);
  if (!run.ok) return { ok: false, message: run.message || 'The leftover scan could not run.' };
  const report = run.value[0] || {};
  if (report.installed) { return { ok: false, stillInstalled: true, message: `${info.name || 'This app'} still appears to be installed, so OpenCrate will not look for leftovers. Uninstall it first.` }; }
  const found = Array.isArray(report.items) ? report.items : (report.items ? [report.items] : []);
  const items = found.filter((x) => x && typeof x.path === 'string' && ['folder', 'registry'].includes(x.kind))
    .filter((x) => { const leaf = x.path.split('\\').pop().toLowerCase(); return !LEFTOVER_PROTECTED_NAMES.has(leaf); })
    .map((x, i) => ({ id: `lo${i}`, kind: x.kind, path: x.path, where: String(x.where || ''), admin: Boolean(x.admin), bytes: Number(x.bytes) || 0, files: Number(x.files) || 0 }));
  return { ok: true, app: info.name || info.packageId, items, names };
}
handleIpc('leftovers:scan', async (_event, payload = {}) => {
  ensureWindows();
  const r = await scanOneApp(payload);
  if (!r.ok) { if (r.stillInstalled) lastLeftoverScan = null; return r; }
  lastLeftoverScan = { token: newToken(), app: r.app, items: r.items };
  return { ...r, token: lastLeftoverScan.token };
});
// Several apps at once (bulk uninstall, 1.6.3): one combined list and one token.
handleIpc('leftovers:scan-many', async (_event, payload = {}) => {
  ensureWindows();
  const apps = (Array.isArray(payload?.apps) ? payload.apps : []).filter(isPlainObject).slice(0, 50);
  const items = []; const seen = new Set(); const skipped = [];
  for (const info of apps) {
    const r = await scanOneApp(info);
    if (!r.ok) { skipped.push({ name: String(info.name || '').slice(0, 120), message: r.message }); continue; }
    for (const x of r.items) { const key = x.path.toLowerCase(); if (seen.has(key)) continue; seen.add(key); items.push({ ...x, id: `lo${items.length}`, app: r.app }); }
  }
  lastLeftoverScan = { token: newToken(), app: `${apps.length} apps`, items };
  return { ok: true, token: lastLeftoverScan.token, app: lastLeftoverScan.app, items, skipped };
});
handleIpc('leftovers:remove', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  if (!lastLeftoverScan || input.token !== lastLeftoverScan.token) return { ok: false, message: 'Scan again before removing leftovers.' };
  const wanted = new Set(Array.isArray(input.ids) ? input.ids.map(String) : []);
  const chosen = lastLeftoverScan.items.filter((x) => wanted.has(x.id));
  if (!chosen.length) return { ok: false, message: 'Nothing was selected.' };
  const dir = path.join(app.getPath('userData'), 'leftover-backups'); fs.mkdirSync(dir, { recursive: true });
  const safeApp = String(lastLeftoverScan.app || 'app').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'app';
  const backupFile = path.join(dir, `${safeApp}-${new Date().toISOString().replace(/[:.]/g, '-')}.reg`);
  const results = [];
  for (const elevated of [false, true]) {
    const group = chosen.filter((x) => x.admin === elevated);
    if (!group.length) continue;
    const run = await runOpenCrateScript((resultFile) => buildLeftoverRemoveScript(group, backupFile.replace(/\.reg$/, elevated ? '-machine.reg' : '-user.reg'), resultFile), elevated, 300000);
    if (!run.ok) { for (const x of group) results.push({ id: x.id, ok: false, message: run.declined ? 'Administrator approval was declined.' : (run.message || 'Could not remove.') }); continue; }
    for (const r of run.value) if (r && r.id) results.push({ id: String(r.id), ok: Boolean(r.ok), message: r.message ? String(r.message).slice(0, 300) : '' });
  }
  const removed = results.filter((r) => r.ok).length;
  lastLeftoverScan.items = lastLeftoverScan.items.filter((x) => !results.some((r) => r.ok && r.id === x.id));
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith(path.basename(backupFile, '.reg'))).map((f) => path.join(dir, f));
  return { ok: removed > 0, removed, failed: results.length - removed, results, backups, message: removed ? `Removed ${removed} leftover item(s).` : 'No leftovers could be removed.' };
});
handleIpc('leftovers:recent', () => ({ ok: true, items: Array.isArray(ctx.store.recentUninstalls) ? ctx.store.recentUninstalls : [] }));

handleIpc('leftovers:open-backups', async () => {
  const dir = path.join(app.getPath('userData'), 'leftover-backups'); fs.mkdirSync(dir, { recursive: true });
  const error = await shell.openPath(dir);
  return { ok: !error, message: error || '' };
});

module.exports = { LEFTOVER_PROTECTED_NAMES, leftoverNameVariants, leftoverPublisherVariants, buildLeftoverScanScript, buildLeftoverRemoveScript };
