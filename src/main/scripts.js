'use strict';
// Runs generated PowerShell scripts through a hash-checked stub, optionally elevated, and shares the registry helpers the scripts use.
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const os = require('node:os');
const { powershellLiteral, extractPowerShellJson, cleanPowerShellDiagnostics } = require('./util');
const { runPowerShell } = require('./processes');

// ---------------------------------------------------------------------------
// System tweaks (1.5.1) — machine-level Windows settings modelled on the
// open-source WinUtil project: HKLM policies, service start types and
// commands. Current-user (HKCU) parts always run un-elevated; machine parts
// run in ONE elevated PowerShell per batch (a single UAC prompt). Every
// registry value, key and service start type is captured before the first
// change so Undo can put it back exactly.
// ---------------------------------------------------------------------------
const HIVE_PREFIX = { HKCU: 'HKEY_CURRENT_USER', HKLM: 'HKEY_LOCAL_MACHINE', HKU: 'HKEY_USERS' };
function registryProviderPath(shortPath) {
  const match = /^(HKCU|HKLM|HKU)\\(.+)$/.exec(String(shortPath || ''));
  if (!match || /[\[\]*?`]/.test(match[2]) || match[2].includes('..')) throw new Error(`Invalid registry path: ${shortPath}`);
  return `Registry::${HIVE_PREFIX[match[1]]}\\${match[2]}`;
}
const hiveOf = (shortPath) => String(shortPath).split('\\')[0];
const isUserHive = (shortPath) => hiveOf(shortPath) === 'HKCU';
const reg = (path, name, type, value) => ({ path, name, type, value });
const regRemove = (path, name) => ({ path, name, remove: true });
const EXPLORER_ADV = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced';
const TCPIP6 = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip6\\Parameters';
const EDGE_POL = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge';
const BRAVE_POL = 'HKLM\\SOFTWARE\\Policies\\BraveSoftware\\Brave';

// Shared PowerShell helpers: read / write / delete a registry value via the Registry:: provider.
const PS_REGISTRY_HELPERS = `
function OCRead($p, $n) {
  $k = Get-Item -LiteralPath $p -ErrorAction SilentlyContinue
  if ($null -eq $k -or (@($k.GetValueNames()) -notcontains $n)) { return [pscustomobject]@{ path=$p; name=$n; exists=$false; value=$null; kind=$null } }
  $v = $k.GetValue($n, $null, 'DoNotExpandEnvironmentNames'); $kind = [string]$k.GetValueKind($n)
  if ($kind -eq 'Binary') { $v = @($v | ForEach-Object { [int]$_ }) }
  return [pscustomobject]@{ path=$p; name=$n; exists=$true; value=$v; kind=$kind }
}
function OCWrite($p, $n, $t, $v) {
  if (-not (Test-Path -LiteralPath $p)) { New-Item -Path $p -Force | Out-Null }
  switch ([string]$t) { 'Binary' { $v = [byte[]]@($v | ForEach-Object { [byte]$_ }) } 'DWord' { $v = [int]$v } 'QWord' { $v = [long]$v } 'MultiString' { $v = [string[]]@($v) } default { $v = [string]$v; $t = $(if ([string]$t -eq 'ExpandString') { 'ExpandString' } else { 'String' }) } }
  New-ItemProperty -LiteralPath $p -Name $n -PropertyType $t -Value $v -Force | Out-Null
}
function OCDelete($p, $n) { if (Test-Path -LiteralPath $p) { Remove-ItemProperty -LiteralPath $p -Name $n -Force -ErrorAction SilentlyContinue } }
function OCRun($c) {
  $global:LASTEXITCODE = 0
  & ([scriptblock]::Create($c))
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 3010 -and $null -ne $LASTEXITCODE) { throw ("Command failed with exit code " + $LASTEXITCODE + ": " + $c) }
}
function OCEmit($obj, $file) {
  $json = ConvertTo-Json -InputObject @($obj) -Depth 8 -Compress
  if ($file) { Set-Content -LiteralPath $file -Value $json -Encoding UTF8 }
  [Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
}
`;

// Run a script un-elevated, or once elevated (UAC), without ever putting the script on
// the command line (Windows caps command lines at 32,767 characters, which large tweak
// batches exceed). The script is written to a private temp folder; a short stub reads it,
// checks its SHA-256 against the value OpenCrate computed, and only then runs exactly the
// text it verified — so nothing can swap the file between writing it and running it as admin.
function scriptStub(scriptPath, sha256) {
  return `$ErrorActionPreference='Stop'; $p=${powershellLiteral(scriptPath)}; $c=[IO.File]::ReadAllText($p, [Text.Encoding]::UTF8); $sha=[Security.Cryptography.SHA256]::Create(); $h=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($c)))).Replace('-',''); if ($h -ne ${powershellLiteral(sha256.toUpperCase())}) { [Console]::Out.WriteLine('OPENCRATE_SCRIPT_TAMPERED'); exit 87 }; & ([scriptblock]::Create($c))`;
}
async function runOpenCrateScript(buildScript, elevated, timeout = 600000) {
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencrate-'));
    const resultFile = elevated ? path.join(dir, 'result.json') : null;
    const script = `$ProgressPreference='SilentlyContinue'\r\n${buildScript(resultFile)}`;
    const scriptPath = path.join(dir, 'task.ps1');
    fs.writeFileSync(scriptPath, script, { encoding: 'utf8', mode: 0o600 });
    const sha256 = createHash('sha256').update(script, 'utf8').digest('hex');
    const stub = scriptStub(scriptPath, sha256);
    if (!elevated) {
      const result = await runPowerShell(stub, timeout, 600000);
      if (/OPENCRATE_SCRIPT_TAMPERED/.test(String(result.stdout || ''))) return { ok: false, message: 'OpenCrate stopped because its temporary script was changed before it could run.' };
      const decoded = extractPowerShellJson(result);
      if (!decoded.ok) return { ok: false, message: result.message || 'Windows did not return a result.', output: cleanPowerShellDiagnostics(result.stderr || result.output) };
      return { ok: true, value: Array.isArray(decoded.value) ? decoded.value : [decoded.value] };
    }
    const stubEncoded = Buffer.from(stub, 'utf16le').toString('base64');
    // Start-Process -Verb RunAs shows the Windows approval prompt (or runs straight away if OpenCrate is already elevated).
    const launcher = `
      $ErrorActionPreference = 'Stop'
      try {
        $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',${powershellLiteral(stubEncoded)})
        [Console]::Out.WriteLine('OPENCRATE_ELEVATED_EXIT:' + $proc.ExitCode)
      } catch { [Console]::Out.WriteLine('OPENCRATE_UAC_DECLINED:' + $_.Exception.Message) }
    `;
    const launch = await runPowerShell(launcher, timeout, 60000);
    const text = String(launch.stdout || launch.output || '');
    if (/OPENCRATE_UAC_DECLINED/.test(text)) return { ok: false, declined: true, message: 'Administrator approval was declined, so nothing that needs admin rights was changed.' };
    const exit = (/OPENCRATE_ELEVATED_EXIT:(-?\d+)/.exec(text) || [])[1];
    if (exit === '87') return { ok: false, message: 'OpenCrate stopped because its temporary script was changed before it could run as administrator.' };
    if (!launch.ok && exit === undefined) return { ok: false, message: `Windows could not start the administrator step. ${launch.message || ''}`.trim(), output: cleanPowerShellDiagnostics(launch.stderr || launch.output) };
    try {
      const parsed = JSON.parse(fs.readFileSync(resultFile, 'utf8').replace(/^﻿/, ''));
      return { ok: true, value: Array.isArray(parsed) ? parsed : [parsed] };
    } catch (error) {
      return { ok: false, message: `The administrator step ran (exit code ${exit ?? 'unknown'}), but its result could not be read back. ${error.message}` };
    }
  } catch (error) {
    return { ok: false, message: `OpenCrate could not prepare the Windows script. ${error.message}` };
  } finally {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
}
// Is OpenCrate itself running elevated? fltmc.exe only succeeds for administrators. When it
// is, Start-Process -Verb RunAs runs straight away, so admin changes apply without a prompt.
let elevatedCache = null;
function isProcessElevated() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (elevatedCache !== null) return Promise.resolve(elevatedCache);
  return new Promise((resolve) => {
    let done = false; const finish = (v) => { if (!done) { done = true; elevatedCache = v; resolve(v); } };
    try {
      const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fltmc.exe'), [], { windowsHide: true, stdio: 'ignore' });
      child.once('error', () => finish(false)); child.once('exit', (code) => finish(code === 0));
      setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish(false); }, 5000);
    } catch { finish(false); }
  });
}

module.exports = { registryProviderPath, isUserHive, reg, regRemove, EXPLORER_ADV, TCPIP6, EDGE_POL, BRAVE_POL, PS_REGISTRY_HELPERS, scriptStub, runOpenCrateScript, isProcessElevated };
