'use strict';
// Installed programs outside WinGet: registry and Start-menu inventory, registry uninstall, forced removal, reinstallers and launching.
const { app, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const ctx = require('./context');
const { catalog, handleIpc, lastKnownRegistryEntries, notifyRenderer, saveStore } = ctx;
const { extractPowerShellJson, powershellLiteral, describeWinGetExitCode, cleanPowerShellDiagnostics, isPlainObject, ensureWindows } = require('./util');
const { normalizeInstalledName, catalogMatchKey, isPackagedAppId, buildStorePackageIndex, catalogIdForPackage } = require('./matching');
const { runPowerShell, normalizeOperationId, cancelledOperations, runProcess } = require('./processes');
const { runOpenCrateScript } = require('./scripts');
const { leftoverNameVariants, LEFTOVER_PROTECTED_NAMES } = require('./leftovers');

// Start-menu shortcuts point either at a file path, at a Known Folder GUID + relative path, or at a Store app.
const KNOWN_FOLDER_GUIDS = {
  '{6D809377-6AF0-444B-8957-A3773F02200E}': () => process.env.ProgramW6432 || process.env.ProgramFiles,
  '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}': () => process.env['ProgramFiles(x86)'],
  '{905E63B6-C1BF-494E-B29C-65B732D3D21A}': () => process.env.ProgramFiles,
  '{F1B32785-6FBA-4FCF-9D55-7B8E7F157091}': () => process.env.LOCALAPPDATA,
  '{3EB685DB-65F9-4CF6-A03A-E3EF65729F3D}': () => process.env.APPDATA,
  '{62AB5D82-FDC1-4DC3-A9DD-070D1D495D97}': () => process.env.ProgramData,
  '{5CD7AEE2-2219-4A67-B85D-6C9CE15660CB}': () => process.env.LOCALAPPDATA && path.win32.join(process.env.LOCALAPPDATA, 'Programs')
};
function startAppTargetPath(appId) {
  const value = String(appId || '');
  if (/^[a-z]:\\/i.test(value)) return value;
  const m = value.match(/^(\{[0-9A-F-]{36}\})\\(.+)$/i);
  if (!m) return null;
  const base = KNOWN_FOLDER_GUIDS[m[1].toUpperCase()]?.();
  return base ? path.win32.join(base, m[2]) : null;
}
function splitWindowsArgumentString(value) {
  const result = [];
  let token = '';
  let quoted = false;
  for (const character of String(value || '')) {
    if (character === '"') { quoted = !quoted; continue; }
    if (/\s/.test(character) && !quoted) { if (token) result.push(token); token = ''; }
    else token += character;
  }
  if (token) result.push(token);
  return result;
}

function resolveRegistryUninstaller(entry) {
  if (Number(entry.noRemove) === 1) return { canUninstall: false, uninstallReason: 'The publisher has disabled uninstall.' };
  const original = String(entry.uninstallString || entry.quietUninstallString || '').trim();
  if (!original) return { canUninstall: false, uninstallReason: 'No registered uninstaller command.' };
  const expanded = original.replace(/%([^%]+)%/g, (match, key) => process.env[key] || match).trim();
  const guid = expanded.match(/\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}/i)?.[0]
    || String(entry.productCode || '').match(/^\{[0-9A-F-]{36}\}$/i)?.[0]
    || String(entry.registryKey || '').match(/^\{[0-9A-F-]{36}\}$/i)?.[0]
    || null;
  if (guid && (Number(entry.windowsInstaller) === 1 || /\bmsiexec(?:\.exe)?\b/i.test(expanded))) {
    return { canUninstall: true, uninstallKind: 'msi', productCode: guid, usesQuietUninstaller: false };
  }
  const match = expanded.match(/^\s*"([^"]+\.exe)"\s*(.*)$/i) || expanded.match(/^\s*(.+?\.exe)(?:\s+(.*))?$/i);
  if (!match) return { canUninstall: false, uninstallReason: 'The registered uninstaller command is not a supported executable.' };
  const executable = match[1].trim();
  if (!path.isAbsolute(executable)) return { canUninstall: false, uninstallReason: 'The registered uninstaller path is not absolute.' };
  const executablePath = path.resolve(executable);
  const executableName = path.basename(executablePath).toLowerCase();
  if (/^(cmd|powershell|pwsh|wscript|cscript|mshta|rundll32|regsvr32|wmic)\.exe$/i.test(executableName)) return { canUninstall: false, uninstallReason: 'The registered command uses a script host or command interpreter.' };
  try { if (!fs.statSync(executablePath).isFile()) return { canUninstall: false, uninstallReason: 'The registered uninstaller path is not a file.' }; } catch { return { canUninstall: false, uninstallReason: 'The registered uninstaller file is missing.' }; }
  const installLocation = String(entry.installLocation || '').replace(/%([^%]+)%/g, (match, key) => process.env[key] || match).trim();
  const windowsRoot = path.resolve(process.env.WINDIR || 'C:\\Windows').toLowerCase();
  if (executablePath.toLowerCase().startsWith(windowsRoot + path.sep.toLowerCase())) return { canUninstall: false, uninstallReason: 'The registered uninstaller points inside the Windows directory.' };
  let insideInstallLocation = false;
  if (installLocation && path.isAbsolute(installLocation)) {
    const root = path.resolve(installLocation).toLowerCase();
    const candidate = executablePath.toLowerCase();
    const relative = path.relative(root, candidate);
    insideInstallLocation = Boolean(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  }
  const recognizedUninstallerName = /^(?:unins\d*|uninstall(?:er)?|uninstaller|uninst(?:all)?(?:er)?|uninstallhelper)\.exe$/i.test(executableName);
  if (!insideInstallLocation && !recognizedUninstallerName) return { canUninstall: false, uninstallReason: 'The registered executable could not be safely associated with the app installation folder.' };
  const uninstallArgs = splitWindowsArgumentString(match[2] || '');
  const hasSilentSwitch = uninstallArgs.some((argument) => /^(?:\/S|\/SILENT|\/VERYSILENT|\/QN|\/QUIET|--silent)$/i.test(argument));
  return {
    canUninstall: true,
    uninstallKind: 'exe',
    uninstallExecutable: executablePath,
    uninstallArgs,
    usesQuietUninstaller: (!entry.uninstallString && Boolean(entry.quietUninstallString)) || hasSilentSwitch
  };
}

// ---- Broken "installed" entries (1.5.8) ----
// Windows lists programs from their uninstall registry keys, not from what is on disk. When an app
// is deleted by hand, or its uninstaller fails half-way, the key stays and Settings shows an app
// that cannot be removed ("could not find the uninstaller"). For Windows Installer (MSI) programs the
// list entry can also outlive the Windows Installer record or its cached .msi in C:\Windows\Installer.
const WINDOWS_UNINSTALL_KEY = /^(HKEY_LOCAL_MACHINE|HKEY_CURRENT_USER)\\SOFTWARE\\(?:WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\\r\n"]{1,200}$/i;
const lastLaunchTargets = new Map();
const uninstallAttempts = new Set();
function msiPackedGuid(guid) {
  const h = String(guid || '').replace(/[{}-]/g, '');
  if (!/^[0-9a-f]{32}$/i.test(h)) return null;
  const rev = (x) => x.split('').reverse().join('');
  let out = rev(h.slice(0, 8)) + rev(h.slice(8, 12)) + rev(h.slice(12, 16));
  for (let i = 16; i < 32; i += 2) out += h[i + 1] + h[i];
  return out.toUpperCase();
}
function nativeRegistryPath(psPath) {
  const native = String(psPath || '').replace(/^.*?::/, '').replace(/^HKLM\\/i, 'HKEY_LOCAL_MACHINE\\').replace(/^HKCU\\/i, 'HKEY_CURRENT_USER\\');
  return WINDOWS_UNINSTALL_KEY.test(native) ? native : null;
}
function registryEntryProductCode(entry) {
  const key = String(entry.registryKey || '');
  if (!/^\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}$/i.test(key)) return null;
  const msiLike = Number(entry.windowsInstaller) === 1 || /msiexec/i.test(`${entry.uninstallString || ''} ${entry.quietUninstallString || ''}`) || entry.msiRegistered !== null && entry.msiRegistered !== undefined;
  return msiLike ? key.toUpperCase() : null;
}
// Decides whether an uninstall entry is a leftover that its own uninstaller can no longer remove.
function assessRegistryEntryHealth(entry, exists = (p) => { try { return fs.existsSync(p); } catch { return true; } }) {
  if (Number(entry.noRemove) === 1) return { broken: false };
  const expand = (v) => String(v || '').replace(/%([^%]+)%/g, (m, k) => process.env[k] || m).trim();
  const command = expand(entry.uninstallString || entry.quietUninstallString);
  const installLocation = expand(entry.installLocation).replace(/^"|"$/g, '');
  const installMissing = Boolean(installLocation && path.win32.isAbsolute(installLocation) && !/^[a-z]:\\?$/i.test(installLocation) && !exists(installLocation));
  const productCode = registryEntryProductCode(entry);
  if (productCode && (Number(entry.windowsInstaller) === 1 || /msiexec/i.test(command))) {
    if (entry.msiRegistered === false) return { broken: true, brokenReason: 'Windows Installer has no record of this program any more, so its uninstaller cannot run. Only the list entry is left.', installMissing };
    if (entry.msiLocalPackage && !exists(expand(entry.msiLocalPackage))) return { broken: true, brokenReason: 'The copy of its installer that Windows keeps for uninstalling (in C:\\Windows\\Installer) is missing, so its uninstaller cannot run.', installMissing };
    return { broken: false, installMissing };
  }
  if (!command) return { broken: true, brokenReason: 'No uninstaller is registered for this entry.', installMissing };
  const m = command.match(/^\s*"([^"]+)"/) || command.match(/^\s*(.+?\.exe)(?=\s|$)/i);
  const exe = m ? m[1].trim() : '';
  if (exe && path.win32.isAbsolute(exe) && !exists(exe)) return { broken: true, brokenReason: installMissing ? 'Both its program folder and its uninstaller are gone — the app was deleted, but Windows still lists it.' : 'Its uninstaller file is missing, so Windows cannot remove it.', installMissing };
  return { broken: false, installMissing };
}

// Start-menu apps (desktop shortcuts and Store apps) give a reliable way to launch an installed app.
async function scanStartApps() {
  if (process.platform !== 'win32') return { ok: false, items: [] };
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$list = @(Get-StartApps | ForEach-Object { [pscustomobject]@{ name = [string]$_.Name; appId = [string]$_.AppID } })
$json = if ($list.Count) { ConvertTo-Json -InputObject $list -Compress } else { '[]' }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)`;
  try {
    const result = await runPowerShell(script, 60000, 2 * 1024 * 1024);
    if (!result.ok) return { ok: false, items: [] };
    const decoded = extractPowerShellJson(result);
    if (!decoded.ok) return { ok: false, items: [] };
    const values = Array.isArray(decoded.value) ? decoded.value : (decoded.value ? [decoded.value] : []);
    return { ok: true, items: values.filter((x) => x && x.name && x.appId && /^[^"\r\n\0]{1,400}$/.test(String(x.appId))).map((x) => ({ name: String(x.name), appId: String(x.appId) })) };
  } catch { return { ok: false, items: [] }; }
}
const NOT_THE_APP = /\b(uninstall|uninstaller|readme|read me|help|manual|documentation|website|web site|release notes|license|changelog|support|repair|updater|update)\b/i;
function launchMatchName(value) {
  return normalizeInstalledName(String(value || '').replace(/\(.*?\)/g, ' ').replace(/\b(x64|x86|64-bit|32-bit|arm64|en-us)\b/gi, ' ').replace(/\bv?\d+(\.\d+)+\b/g, ' '));
}
function matchStartApp(entry, startApps, installLocation = '') {
  const want = launchMatchName(entry?.name);
  if (!want || want.length < 2 || !Array.isArray(startApps)) return null;
  const root = String(installLocation || '').toLowerCase().replace(/[\\/]+$/, '');
  let best = null; let bestScore = 0;
  for (const app of startApps) {
    if (NOT_THE_APP.test(app.name)) continue;
    const have = launchMatchName(app.name);
    if (!have) continue;
    let score = 0;
    if (have === want) score = 100;
    else if (have.length >= 4 && (` ${want} `).includes(` ${have} `)) score = 70 - Math.min(20, want.length - have.length);
    else if (want.length >= 4 && (` ${have} `).includes(` ${want} `)) score = 60 - Math.min(20, have.length - want.length);
    const appIdPath = app.appId.toLowerCase();
    if (root && root.length > 3 && appIdPath.startsWith(`${root}\\`)) score = Math.max(score, 55) + 25;
    if (score > bestScore) { best = app; bestScore = score; }
  }
  return bestScore >= 50 ? best : null;
}
// Portable copies have no uninstall entry; a Start-menu shortcut whose program file exists still shows them.
// Microsoft Store apps have neither an uninstall entry nor an .exe shortcut: their Start AppID names the package
// ("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"), which is matched by its package name or the app's name.
function startMenuOnlyEntries(found, index, exists = (p) => { try { return fs.existsSync(p); } catch { return false; } }, startApps = ctx.lastStartApps.items, storeIndex = buildStorePackageIndex(catalog.apps)) {
  const have = new Set(found.map((x) => x.catalogId).filter(Boolean));
  const out = [];
  for (const start of startApps || []) {
    if (NOT_THE_APP.test(start.name)) continue;
    const packaged = isPackagedAppId(start.appId);
    const id = (packaged && catalogIdForPackage(start.appId, storeIndex)) || index.get(catalogMatchKey(start.name));
    if (!id || have.has(id)) continue;
    let target = null;
    if (!packaged) {
      target = startAppTargetPath(start.appId);
      if (!target || !/\.exe$/i.test(target) || !exists(target)) continue;
    }
    const app = catalog.apps.find((a) => a.id === id);
    if (!app) continue;
    have.add(id);
    const key = `L${lastLaunchTargets.size + 1}`; lastLaunchTargets.set(key, { appId: start.appId, name: start.name });
    out.push({ name: start.name, version: 'Unknown', publisher: app.publisher || '', id: null, source: packaged ? 'Microsoft Store' : 'Start menu', startMenuOnly: true, storeApp: packaged || undefined, packageFamily: packaged ? start.appId.split('!')[0] : undefined, installLocation: target ? path.win32.dirname(target) : null, catalogId: id, catalogName: app.name, launchKey: key, launchName: start.name });
  }
  return out;
}
function installedExtras(item, installLocation) {
  const out = {};
  const start = matchStartApp(item, ctx.lastStartApps.items, installLocation || item.installLocation);
  if (start) { const key = `L${lastLaunchTargets.size + 1}`; lastLaunchTargets.set(key, { appId: start.appId, name: start.name }); out.launchKey = key; out.launchName = start.name; }
  const removed = (ctx.store.forceRemoved || []).find((x) => (item.registryKey && x.key && x.key.toLowerCase() === String(item.registryKey).toLowerCase()) || (x.name && normalizeInstalledName(x.name) === normalizeInstalledName(item.name)));
  if (removed) { out.reappeared = true; out.removedAt = removed.at; }
  return out;
}

// Known uninstall blockers. Autodesk Genuine Service's uninstaller refuses to run while two licensing
// files exist; Autodesk's own tools then reinstall it as long as any other Autodesk product is present.
const UNINSTALL_QUIRKS = [{
  id: 'autodesk-genuine-service',
  match: (entry) => /^autodesk genuine service\b/i.test(String(entry.name || '').trim()),
  blockers: (env = process.env) => [path.win32.join(env.ProgramData || 'C:\\ProgramData', 'Autodesk', 'Adlm', 'ProductInformation.pit'), env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Autodesk', 'Genuine Autodesk Service', 'id.dat') : null].filter(Boolean),
  others: (entries) => entries.filter((e) => /autodesk/i.test(`${e.publisher} ${e.name}`) && !/genuine (autodesk )?service|licensing|autodesk access|single sign|odis|identity manager|desktop app|material library|featured apps|save to web|desktop connector|app manager/i.test(e.name)),
  note: 'Autodesk reinstalls Genuine Service while any other Autodesk product is installed, and its uninstaller refuses to run while two licensing files exist. OpenCrate moves those two files to the Recycle Bin first.'
}];
function uninstallQuirkFor(entry) { return UNINSTALL_QUIRKS.find((q) => q.match(entry)) || null; }

function buildForceRemoveScript(items, backupFile, resultFile) {
  return `$ErrorActionPreference = 'Stop'
$items = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(items))}
$backup = ${powershellLiteral(backupFile)}
$resultFile = ${resultFile ? powershellLiteral(resultFile) : '$null'}
function Save-Key([string]$native) {
  $tmp = [IO.Path]::GetTempFileName()
  & reg.exe export $native $tmp /y | Out-Null
  if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; throw ('Could not back up ' + $native + ', so nothing was removed.') }
  $text = [IO.File]::ReadAllText($tmp)
  if (-not (Test-Path -LiteralPath $backup)) { [IO.File]::WriteAllText($backup, $text, [Text.Encoding]::Unicode) } else { [IO.File]::AppendAllText($backup, ([Environment]::NewLine + ($text -replace '^Windows Registry Editor Version 5\\.00\\s*', '')), [Text.Encoding]::Unicode) }
  Remove-Item -LiteralPath $tmp -Force
}
function Remove-KeyWithBackup([string]$native) {
  if (-not (Test-Path -LiteralPath ('Registry::' + $native))) { return }
  Save-Key $native
  Remove-Item -LiteralPath ('Registry::' + $native) -Recurse -Force
}
$out = New-Object System.Collections.Generic.List[object]
foreach ($it in $items) {
  try {
    Remove-KeyWithBackup ([string]$it.key)
    if ($it.packed) {
      $pk = [string]$it.packed
      # Windows Installer's own record of the product, as the Microsoft Program Install and Uninstall troubleshooter cleans it.
      foreach ($k in @('HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Installer\\Products\\' + $pk, 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Installer\\Features\\' + $pk, 'HKEY_CURRENT_USER\\Software\\Microsoft\\Installer\\Products\\' + $pk, 'HKEY_CURRENT_USER\\Software\\Microsoft\\Installer\\Features\\' + $pk)) { if ($it.machine -or $k -like 'HKEY_CURRENT_USER*') { Remove-KeyWithBackup $k } }
      if ($it.machine) {
        foreach ($sid in @(Get-ChildItem -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Installer\\UserData' -ErrorAction SilentlyContinue)) { Remove-KeyWithBackup ($sid.Name + '\\Products\\' + $pk) }
        foreach ($uc in @(Get-ChildItem -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Installer\\UpgradeCodes' -ErrorAction SilentlyContinue)) {
          if ($null -ne $uc.GetValue($pk, $null)) { Save-Key $uc.Name; Remove-ItemProperty -LiteralPath ('Registry::' + $uc.Name) -Name $pk -Force; if ((Get-Item -LiteralPath ('Registry::' + $uc.Name)).ValueCount -eq 0) { Remove-Item -LiteralPath ('Registry::' + $uc.Name) -Force } }
        }
      }
    }
    $still = Test-Path -LiteralPath ('Registry::' + [string]$it.key)
    $out.Add([pscustomobject]@{ id = $it.id; ok = (-not $still); message = $(if ($still) { 'The entry is still there.' } else { '' }) })
  } catch { $out.Add([pscustomobject]@{ id = $it.id; ok = $false; message = $_.Exception.Message }) }
}
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 3 -Compress
if ($resultFile) { [IO.File]::WriteAllText($resultFile, $json, [Text.Encoding]::UTF8) }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function buildRecycleFilesScript(files, resultFile) {
  return `$ErrorActionPreference = 'Stop'
$files = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(files))}
$resultFile = ${resultFile ? powershellLiteral(resultFile) : '$null'}
Add-Type -AssemblyName Microsoft.VisualBasic
$out = New-Object System.Collections.Generic.List[object]
foreach ($f in @($files)) {
  try { if (Test-Path -LiteralPath $f -PathType Leaf) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile([string]$f, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin) }; $out.Add([pscustomobject]@{ path = $f; ok = $true }) }
  catch { $out.Add([pscustomobject]@{ path = $f; ok = $false; message = $_.Exception.Message }) }
}
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 3 -Compress
if ($resultFile) { [IO.File]::WriteAllText($resultFile, $json, [Text.Encoding]::UTF8) }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
// Read-only: services, scheduled tasks and start-up entries that mention the app or its publisher,
// i.e. the usual suspects when a removed program comes back after a restart.
function buildReinstallerScanScript(tokens) {
  return `$ErrorActionPreference = 'SilentlyContinue'
$tokens = @(ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(tokens))})
function Hit([string]$text) { foreach ($t in $tokens) { if ($text -and $text.IndexOf([string]$t, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true } }; return $false }
$out = New-Object System.Collections.Generic.List[object]
foreach ($s in @(Get-CimInstance Win32_Service)) { if ((Hit $s.DisplayName) -or (Hit $s.PathName)) { $out.Add([pscustomobject]@{ kind = 'service'; name = [string]$s.DisplayName; detail = [string]$s.PathName; state = ([string]$s.State + ' · ' + [string]$s.StartMode) }) } }
foreach ($t in @(Get-ScheduledTask)) { $exec = (@($t.Actions | ForEach-Object { [string]$_.Execute + ' ' + [string]$_.Arguments }) -join ' ; '); if ((Hit $t.TaskName) -or (Hit $t.TaskPath) -or (Hit $exec)) { $out.Add([pscustomobject]@{ kind = 'task'; name = ([string]$t.TaskPath + [string]$t.TaskName); detail = $exec; state = [string]$t.State }) } }
foreach ($k in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run')) { $p = Get-ItemProperty -Path $k; if ($p) { foreach ($v in $p.PSObject.Properties) { if ($v.Name -notlike 'PS*' -and ((Hit $v.Name) -or (Hit ([string]$v.Value)))) { $out.Add([pscustomobject]@{ kind = 'startup'; name = [string]$v.Name; detail = [string]$v.Value; state = $k }) } } } }
$json = ConvertTo-Json -InputObject @($out.ToArray() | Select-Object -First 40) -Depth 3 -Compress
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function reinstallerTokens(entry) {
  const tokens = new Set();
  for (const n of leftoverNameVariants({ name: entry.name, packageId: entry.id || '' })) if (n.length >= 5) tokens.add(n);
  const publisher = String(entry.publisher || '').replace(/,?\s*\b(inc|incorporated|corp|corporation|llc|ltd|limited|gmbh|co|s\.?a\.?|b\.?v\.?)\.?$/i, '').trim();
  if (publisher.length >= 4 && !/^microsoft\b/i.test(publisher)) tokens.add(publisher.split(/\s+/)[0]);
  const loc = String(entry.installLocation || '').replace(/[\\/]+$/, '');
  if (loc && path.win32.isAbsolute(loc) && loc.split('\\').length > 2) tokens.add(loc);
  return [...tokens].filter((t) => !LEFTOVER_PROTECTED_NAMES.has(t.toLowerCase())).slice(0, 8);
}

async function scanRegistryInstalledApps(operationId = null) {
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$paths=@('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
function Get-PackedGuid([string]$g) { $h = $g.Trim('{}').Replace('-', ''); if ($h.Length -ne 32) { return $null }; $r = ''; foreach ($seg in @(@(0,8),@(8,4),@(12,4))) { $c = $h.Substring($seg[0], $seg[1]).ToCharArray(); [array]::Reverse($c); $r += -join $c }; for ($i = 16; $i -lt 32; $i += 2) { $r += $h[$i + 1]; $r += $h[$i] }; return $r }
$apps=@(foreach($p in $paths){ Get-ItemProperty -Path $p -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 -and $_.ParentKeyName -eq $null } | ForEach-Object {
  $msiRegistered = $null; $msiLocalPackage = ''
  if ([string]$_.PSChildName -match '^\\{[0-9A-Fa-f-]{36}\\}$') {
    $pk = Get-PackedGuid ([string]$_.PSChildName)
    if ($pk) {
      $msiRegistered = (Test-Path ('HKLM:\\SOFTWARE\\Classes\\Installer\\Products\\' + $pk)) -or (Test-Path ('HKCU:\\Software\\Microsoft\\Installer\\Products\\' + $pk))
      $ip = Get-ItemProperty -Path ('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Installer\\UserData\\*\\Products\\' + $pk + '\\InstallProperties') -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($ip) { $msiLocalPackage = [string]$ip.LocalPackage }
    }
  }
  [pscustomobject]@{ name=[string]$_.DisplayName; version=[string]$_.DisplayVersion; publisher=[string]$_.Publisher; key=[string]$_.PSChildName; registryPath=[string]$_.PSPath; installLocation=[string]$_.InstallLocation; uninstallString=[string]$_.UninstallString; quietUninstallString=[string]$_.QuietUninstallString; windowsInstaller=[int]$_.WindowsInstaller; noRemove=[int]$_.NoRemove; displayIcon=[string]$_.DisplayIcon; msiRegistered=$msiRegistered; msiLocalPackage=$msiLocalPackage } } })
$sortedApps = @($apps | Sort-Object name,key -Unique)
if ($sortedApps.Count -eq 0) { $json = '[]' } else { $json = ConvertTo-Json -InputObject $sortedApps -Depth 4 -Compress }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)`;
  const result = await runPowerShell(script, 90000, 2 * 1024 * 1024, operationId);
  if (!result.ok) {
    const diagnostic = describeWinGetExitCode(result.code) || result.message;
    return { ok: false, items: [], message: cleanPowerShellDiagnostics(result.stderr || result.output) || diagnostic || 'Windows uninstall registry scan failed.' };
  }
  const decoded = extractPowerShellJson(result);
  if (!decoded.ok) return { ok: false, items: [], message: 'Windows completed the uninstall-registry scan but did not return a valid structured inventory. PowerShell diagnostics were excluded from the JSON channel.' };
  const parsed = decoded.value;
  const values = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
  return {
    ok: true,
    items: values.filter((x) => x && x.name).map((x) => ({
      name: String(x.name).trim(),
      version: String(x.version || '').trim() || 'Unknown',
      publisher: String(x.publisher || '').trim(),
      registryKey: String(x.key || ''),
      registryPath: String(x.registryPath || ''),
      installLocation: String(x.installLocation || ''),
      uninstallString: String(x.uninstallString || ''),
      quietUninstallString: String(x.quietUninstallString || ''),
      windowsInstaller: Number(x.windowsInstaller || 0),
      noRemove: Number(x.noRemove || 0),
      displayIcon: String(x.displayIcon || ''),
      msiRegistered: typeof x.msiRegistered === 'boolean' ? x.msiRegistered : null,
      msiLocalPackage: String(x.msiLocalPackage || '')
    }))
  };
}

handleIpc('installed:uninstall-registry', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  ensureWindows();
  const registryPath = typeof payload.registryPath === 'string' ? payload.registryPath : '';
  const cachedEntry = lastKnownRegistryEntries.get(registryPath);
  if (cachedEntry?.broken) return { ok: false, broken: true, message: cachedEntry.brokenReason || 'This entry is broken.' };
  if (!cachedEntry || !cachedEntry.canUninstall) return { ok: false, message: 'A safe registered uninstaller was not found. Use Windows Settings to remove this application.' };
  const operationId = typeof payload.operationId === 'string' ? payload.operationId : null;
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled.' };
  const freshRegistry = await scanRegistryInstalledApps(operationId);
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled while re-checking the registered uninstaller.' };
  if (!freshRegistry.ok) return { ok: false, message: 'Could not re-verify the registered uninstaller. Use Windows Settings instead.' };
  const freshEntry = freshRegistry.items.find((candidate) => candidate.registryPath === registryPath);
  if (!freshEntry) return { ok: true, alreadyGone: true, message: `${cachedEntry.name} is no longer listed by Windows.`, appName: cachedEntry.name };
  const freshUninstaller = resolveRegistryUninstaller(freshEntry);
  const freshHealth = assessRegistryEntryHealth(freshEntry);
  if (freshHealth.broken) { lastKnownRegistryEntries.set(registryPath, { ...freshEntry, ...freshUninstaller, ...freshHealth }); return { ok: false, broken: true, message: freshHealth.brokenReason }; }
  const entry = freshUninstaller?.canUninstall ? { ...freshEntry, ...freshUninstaller } : null;
  if (!entry?.canUninstall) return { ok: false, message: 'The registered uninstaller changed or is no longer safe to launch. Use Windows Settings instead.' };
  lastKnownRegistryEntries.set(registryPath, entry);
  uninstallAttempts.add(registryPath);
  const log = (text) => notifyRenderer('package-action:log', { packageId: entry.name, action: 'uninstall', stream: 'system', text: `${text}\n` });
  // Known blockers (for example Autodesk Genuine Service).
  const quirk = uninstallQuirkFor(entry);
  if (quirk) {
    const others = quirk.others([...lastKnownRegistryEntries.values()].filter((e) => e.registryPath !== registryPath));
    if (others.length) return { ok: false, quirkBlocked: true, appName: entry.name, message: `${entry.name} is kept — and put back — by Autodesk while other Autodesk software is installed: ${others.slice(0, 4).map((e) => e.name).join(', ')}${others.length > 4 ? '…' : ''}. Remove those first, then remove ${entry.name}.` };
    const files = quirk.blockers().filter((f) => { try { return fs.existsSync(f); } catch { return false; } });
    if (files.length) {
      log(`${quirk.note}\nMoving to the Recycle Bin: ${files.join(', ')}`);
      const moved = await runOpenCrateScript((resultFile) => buildRecycleFilesScript(files, resultFile), true, 120000);
      if (!moved.ok) return { ok: false, appName: entry.name, message: moved.declined ? 'Administrator approval was declined, so the files that block this uninstaller were left in place.' : `Could not move the files that block this uninstaller: ${moved.message || 'unknown error'}` };
    }
  }
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled.' };
  log(entry.uninstallKind === 'msi' ? `Starting Windows Installer: msiexec /x ${entry.productCode}` : `Starting the publisher's uninstaller: ${entry.uninstallExecutable}`);
  log('The uninstaller may open behind OpenCrate. Follow it to finish.');
  // Shown, not hidden: the uninstaller's own window and Windows Installer prompts must be visible.
  const result = entry.uninstallKind === 'msi'
    ? await runProcess('msiexec.exe', ['/x', entry.productCode, '/norestart'], { timeout: 45 * 60 * 1000, channel: 'package-action:log', payload: { packageId: entry.name, action: 'uninstall' }, operationId, visible: true })
    : await runProcess(entry.uninstallExecutable, entry.uninstallArgs || [], { timeout: 45 * 60 * 1000, channel: 'package-action:log', payload: { packageId: entry.name, action: 'uninstall' }, operationId, visible: true });
  const rebootCode = [3010, 1641].includes(result.code);
  const unknownProduct = entry.uninstallKind === 'msi' && result.code === 1605;
  // Several uninstallers start a second copy of themselves and exit at once; give them a moment.
  let stillListed = false;
  if (!result.cancelled) {
    for (let i = 0; i < 4; i += 1) {
      const after = await scanRegistryInstalledApps(null);
      stillListed = Boolean(after.ok && after.items.some((x) => x.registryPath === registryPath));
      if (!stillListed || i === 3) break;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  const success = (result.ok || rebootCode) && !stillListed;
  let message;
  if (unknownProduct) message = `Windows Installer says ${entry.name} is not installed (error 1605), but it is still listed. The entry is a leftover.`;
  else if (success) message = `${entry.name} uninstaller finished.${rebootCode ? ' Windows may need a restart to complete removal.' : ''}`;
  else if ((result.ok || rebootCode) && stillListed) message = `The uninstaller finished, but ${entry.name} is still listed by Windows.`;
  else message = `${entry.name}: ${result.message || 'The registered uninstaller did not complete.'}`;
  if (success) {
    uninstallAttempts.delete(registryPath);
    ctx.store.forceRemoved = [{ key: entry.registryKey, name: entry.name, publisher: entry.publisher || '', at: new Date().toISOString() }, ...(ctx.store.forceRemoved || []).filter((x) => x.key !== entry.registryKey)].slice(0, 100);
    saveStore();
  }
  return { ...result, ok: success, restartRequired: rebootCode, stillListed: stillListed && !result.cancelled, broken: unknownProduct, message, appName: entry.name, publisher: entry.publisher, installLocation: entry.installLocation, registryKey: entry.registryKey };
});

// Removes broken "installed" entries: the Windows uninstall key and, for MSI programs, Windows
// Installer's own record. Each key is exported to a .reg backup first. Only for entries that are
// broken, or whose uninstaller was already tried in this session and left the entry behind.
handleIpc('installed:force-remove', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  const wanted = [...new Set((Array.isArray(input.registryPaths) ? input.registryPaths : []).filter((x) => typeof x === 'string'))].slice(0, 60);
  /** @type {any[]} */ const items = []; /** @type {Array<{ registryPath: any, name?: string, ok: boolean, message: string }>} */ const refused = [];
  for (const registryPath of wanted) {
    const entry = lastKnownRegistryEntries.get(registryPath);
    const key = entry ? nativeRegistryPath(entry.registryPath) : null;
    if (!entry || !key) { refused.push({ registryPath, ok: false, message: 'Scan installed apps again first.' }); continue; }
    if (!entry.broken && !uninstallAttempts.has(registryPath)) { refused.push({ registryPath, ok: false, message: `${entry.name} still has a working uninstaller. Use Remove so it can clean up properly.` }); continue; }
    const productCode = registryEntryProductCode(entry);
    const machine = /^HKEY_LOCAL_MACHINE\\/i.test(key);
    items.push({ id: `fr${items.length}`, registryPath, entry, script: { id: `fr${items.length}`, key, packed: productCode ? msiPackedGuid(productCode) : null, machine } });
  }
  if (!items.length) return { ok: false, results: refused, message: refused[0]?.message || 'Nothing to remove.' };
  const dir = path.join(app.getPath('userData'), 'leftover-backups'); fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const label = items.length === 1 ? String(items[0].entry.name).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) : `${items.length}-entries`;
  /** @type {Array<{ registryPath: any, name?: string, ok: boolean, message: string }>} */
  const results = [...refused];
  for (const elevated of [false, true]) {
    const group = items.filter((x) => x.script.machine === elevated);
    if (!group.length) continue;
    const backupFile = path.join(dir, `entry-${label}-${stamp}-${elevated ? 'machine' : 'user'}.reg`);
    const run = await runOpenCrateScript((resultFile) => buildForceRemoveScript(group.map((x) => x.script), backupFile, resultFile), elevated, 180000);
    for (const x of group) {
      const r = run.ok ? run.value.find((v) => v && v.id === x.id) : null;
      results.push({ registryPath: x.registryPath, name: x.entry.name, ok: Boolean(r?.ok), message: r ? String(r.message || '').slice(0, 300) : (run.declined ? 'Administrator approval was declined.' : (run.message || 'Could not remove the entry.')) });
    }
  }
  const removed = results.filter((r) => r.ok);
  if (removed.length) {
    const now = new Date().toISOString();
    for (const r of removed) {
      const entry = items.find((x) => x.registryPath === r.registryPath).entry;
      lastKnownRegistryEntries.delete(r.registryPath); uninstallAttempts.delete(r.registryPath);
      ctx.store.forceRemoved = [{ key: entry.registryKey, name: entry.name, publisher: entry.publisher || '', at: now }, ...(ctx.store.forceRemoved || []).filter((x) => x.key !== entry.registryKey)].slice(0, 100);
      ctx.store.recentUninstalls = [{ packageId: entry.name.slice(0, 160), name: entry.name.slice(0, 120), publisher: String(entry.publisher || '').slice(0, 120), catalogId: null, installLocation: entry.installLocation ? String(entry.installLocation).slice(0, 260) : null, at: now }, ...(ctx.store.recentUninstalls || []).filter((x) => x.name !== entry.name)].slice(0, 25);
    }
    saveStore();
  }
  return { ok: removed.length > 0, removed: removed.length, failed: results.length - removed.length, results, backupsFolder: dir, message: removed.length ? (removed.length === 1 ? 'Removed 1 broken entry from the installed list. A .reg backup was saved first.' : `Removed ${removed.length} broken entries from the installed list. A .reg backup was saved first.`) : (results[0]?.message || 'No entries could be removed.') };
});

function isBrokenIgnored(registryPath) {
  const key = String(registryPath || '').toLowerCase();
  return Boolean(key) && (ctx.store.brokenIgnored || []).some((x) => x.path.toLowerCase() === key);
}
// Marks (or un-marks) a broken entry as a false positive. Remembered across scans and restarts.
handleIpc('installed:set-broken-ignored', (_event, payload = {}) => {
  const registryPath = typeof payload?.registryPath === 'string' ? payload.registryPath : '';
  const entry = lastKnownRegistryEntries.get(registryPath);
  if (!entry) return { ok: false, message: 'Scan installed apps again first.' };
  const ignored = payload.ignored === true;
  ctx.store.brokenIgnored = (ctx.store.brokenIgnored || []).filter((x) => x.path.toLowerCase() !== registryPath.toLowerCase());
  if (ignored) ctx.store.brokenIgnored.unshift({ path: registryPath, name: String(entry.name || '').slice(0, 160), at: new Date().toISOString() });
  ctx.store.brokenIgnored = ctx.store.brokenIgnored.slice(0, 300);
  saveStore();
  const wasBroken = Boolean(entry.broken || entry.brokenIgnored);
  const updated = { ...entry, broken: wasBroken && !ignored, brokenIgnored: wasBroken && ignored };
  lastKnownRegistryEntries.set(registryPath, updated);
  return { ok: true, registryPath, broken: updated.broken, brokenIgnored: updated.brokenIgnored, message: ignored ? `${entry.name} is marked as not broken. You can undo this any time.` : `${entry.name} is treated as a broken entry again.` };
});

handleIpc('installed:find-reinstallers', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  const known = typeof input.registryPath === 'string' ? lastKnownRegistryEntries.get(input.registryPath) : null;
  const entry = known || { name: String(input.name || '').slice(0, 120), publisher: String(input.publisher || '').slice(0, 120), installLocation: typeof input.installLocation === 'string' ? input.installLocation.slice(0, 260) : '' };
  const tokens = reinstallerTokens(entry);
  if (!tokens.length) return { ok: true, items: [], tokens };
  const run = await runOpenCrateScript(() => buildReinstallerScanScript(tokens), false, 120000);
  if (!run.ok) return { ok: false, items: [], message: run.message || 'Could not check services and scheduled tasks.' };
  const items = run.value.filter((x) => x && x.name).map((x) => ({ kind: ['service', 'task', 'startup'].includes(x.kind) ? x.kind : 'other', name: String(x.name).slice(0, 200), detail: String(x.detail || '').slice(0, 300), state: String(x.state || '').slice(0, 120) }));
  return { ok: true, items, tokens };
});

handleIpc('installed:launch', async (_event, payload = {}) => {
  ensureWindows();
  const key = typeof payload?.launchKey === 'string' ? payload.launchKey : '';
  const target = lastLaunchTargets.get(key);
  if (!target) return { ok: false, message: 'OpenCrate could not find how to start this app. Scan installed apps again.' };
  try {
    const child = spawn('explorer.exe', [`shell:AppsFolder\\${target.appId}`], { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.on('error', () => {});
    child.unref();
    return { ok: true, message: `Starting ${target.name}…` };
  } catch (error) { return { ok: false, message: `Could not start ${target.name}: ${error.message}` }; }
});

handleIpc('system:open-tool', async (_event, tool) => {
  ensureWindows();
  const tools = { services: ['mmc.exe', ['services.msc']], tasks: ['mmc.exe', ['taskschd.msc']] };
  if (tool === 'startup') { await shell.openExternal('ms-settings:startupapps'); return { ok: true }; }
  const t = tools[tool]; if (!t) return { ok: false, message: 'Unknown tool.' };
  const child = spawn(t[0], t[1], { detached: true, stdio: 'ignore', windowsHide: false, shell: false }); child.on('error', () => {}); child.unref();
  return { ok: true };
});

module.exports = { KNOWN_FOLDER_GUIDS, startAppTargetPath, resolveRegistryUninstaller, lastLaunchTargets, uninstallAttempts, msiPackedGuid, nativeRegistryPath, registryEntryProductCode, assessRegistryEntryHealth, scanStartApps, matchStartApp, startMenuOnlyEntries, installedExtras, uninstallQuirkFor, buildForceRemoveScript, buildReinstallerScanScript, reinstallerTokens, scanRegistryInstalledApps, isBrokenIgnored };
