'use strict';
// OpenCrate 1.6.3 — looking after installed apps: pin an app to its version, read what is new
// in an update before installing it, and spot apps that have not been opened for months.
//
// Windows: pins use `winget pin` (WinGet 1.5+), so `winget upgrade --all` respects them too; with
// an older WinGet the pin is kept by OpenCrate only. Release notes come from the WinGet manifest.
// App usage comes from the UserAssist registry key, where Explorer counts each program started
// from the Start menu, taskbar or desktop and stores the last start time.
// On Linux the Linux backend answers these requests (see platform/linux-apps.js).
const path = require('node:path');
const ctx = require('./context');
const { handleIpc, saveStore, IS_LINUX } = ctx;
const { isPlainObject, extractPowerShellJson, powershellLiteral, releaseNotesText } = require('./util');
const { runProcess, runPowerShell } = require('./processes');
const { packageIdAllowed } = require('./matching');
const { KNOWN_FOLDER_GUIDS } = require('./installed-apps');

const PACKAGE_ID = /^[A-Za-z0-9][A-Za-z0-9._+\-]{0,159}$/;
const UNUSED_DAYS = 180;

function pins() {
  if (!isPlainObject(ctx.store.pins)) ctx.store.pins = {};
  return ctx.store.pins;
}

async function setPin(_event, payload = {}) {
  const id = String(payload?.packageId || '');
  if (!PACKAGE_ID.test(id) || (!IS_LINUX && !packageIdAllowed(id))) return { ok: false, message: 'Only installed WinGet packages can be pinned.' };
  const pinned = payload.pinned !== false;
  const common = ['--id', id, '--exact', '--accept-source-agreements', '--disable-interactivity'];
  const r = await runProcess('winget.exe', ['pin', pinned ? 'add' : 'remove', ...common], { timeout: 60000 });
  const text = `${r.output || ''} ${r.message || ''}`;
  // WinGet before 1.5 has no "pin" command: OpenCrate still keeps the pin itself.
  const wingetKnows = r.ok || /already|exists|no pin|not found/i.test(text);
  if (pinned) pins()[id] = { version: String(payload.version || '').slice(0, 60), name: String(payload.name || id).slice(0, 120), at: new Date().toISOString(), winget: Boolean(r.ok || /already/i.test(text)) };
  else delete pins()[id];
  saveStore();
  return { ok: true, pinned, pins: pins(), message: pinned
    ? `${payload.name || id} stays on ${payload.version ? `version ${payload.version}` : 'its current version'}${wingetKnows ? '' : ' (OpenCrate skips its updates; update WinGet so “winget upgrade --all” skips it too)'}.`
    : `${payload.name || id} will be offered updates again.` };
}

// ---------------------------------------------------------------- release notes
function parseManifestNotes(text) {
  const lines = String(text || '').split(/\r?\n/);
  let notes = ''; let url = '';
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*Release Notes(?: Url)?:\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    if (/Url:/i.test(lines[i])) { url = m[1].trim(); continue; }
    const body = [m[1]];
    for (let j = i + 1; j < lines.length && (/^\s{2,}\S/.test(lines[j]) || lines[j].trim() === ''); j++) body.push(lines[j].trim());
    notes = body.join('\n').trim();
  }
  return { notes: notes.slice(0, 6000), url: /^https:\/\//.test(url) ? url : '' };
}
async function releaseNotes(_event, payload = {}) {
  const id = String(payload?.packageId || '');
  if (!PACKAGE_ID.test(id)) return { ok: false, message: 'Unknown package.' };
  const version = String(payload.version || '');
  const args = ['show', '--id', id, '--exact', '--accept-source-agreements', '--disable-interactivity', ...(/^[A-Za-z0-9._+\-]{1,60}$/.test(version) ? ['--version', version] : [])];
  const r = await runProcess('winget.exe', args, { timeout: 90000, maxOutput: 250000 });
  if (!r.ok) return { ok: false, message: 'WinGet could not read this package’s details.' };
  const parsed = parseManifestNotes(r.output);
  if (!parsed.notes && !parsed.url) return { ok: true, notes: '', url: '', message: 'The publisher did not include release notes for this version.' };
  return { ok: true, ...parsed };
}

// ---------------------------------------------------------------- app usage (UserAssist)
const USAGE_SCRIPT = `$ErrorActionPreference = 'SilentlyContinue'
function Rot13([string]$s) { -join ($s.ToCharArray() | ForEach-Object { $c = [int]$_; if ($c -ge 65 -and $c -le 90) { [char](65 + (($c - 65 + 13) % 26)) } elseif ($c -ge 97 -and $c -le 122) { [char](97 + (($c - 97 + 13) % 26)) } else { $_ } }) }
$out = @()
$key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\UserAssist\\{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}\\Count'
$k = Get-Item -LiteralPath $key
if ($k) {
  foreach ($n in $k.GetValueNames()) {
    $d = $k.GetValue($n)
    if (-not ($d -is [byte[]]) -or $d.Length -lt 68) { continue }
    $name = Rot13 $n
    if ($name -notmatch '\\.exe$') { continue }
    $ft = [BitConverter]::ToInt64($d, 60)
    $out += [ordered]@{ path = $name; count = [BitConverter]::ToInt32($d, 4); last = $(if ($ft -gt 0) { [DateTime]::FromFileTimeUtc($ft).ToString('o') } else { $null }) }
  }
}
[Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject @($out) -Depth 3 -Compress))`;
const EXTRA_FOLDERS = {
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}': () => process.env.SystemRoot && path.win32.join(process.env.SystemRoot, 'System32'),
  '{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}': () => process.env.SystemRoot && path.win32.join(process.env.SystemRoot, 'SysWOW64'),
  '{F38BF404-1D43-42F2-9305-67DE0B28FC23}': () => process.env.SystemRoot
};
/** "{6D809377-…}\\Mozilla Firefox\\firefox.exe" → "C:\\Program Files\\Mozilla Firefox\\firefox.exe" */
function expandKnownFolder(value) {
  const m = /^(\{[0-9A-F-]{36}\})(\\.*)?$/i.exec(String(value || ''));
  if (!m) return String(value || '');
  const base = (KNOWN_FOLDER_GUIDS[m[1].toUpperCase()] || EXTRA_FOLDERS[m[1].toUpperCase()])?.();
  return base ? path.win32.join(base, m[2] || '') : '';
}
function summarizeUsage(raw, now = Date.now()) {
  const items = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((x) => {
    const full = expandKnownFolder(x.path);
    const last = x.last ? Date.parse(x.last) : null;
    return full ? { path: full, exe: path.win32.basename(full).toLowerCase(), count: Number(x.count) || 0, lastRun: Number.isFinite(last) ? last : null } : null;
  }).filter((x) => x && !/\\windows\\/i.test(x.path));
  return { ok: true, supported: true, items, unusedDays: UNUSED_DAYS, now };
}
async function usage() {
  const r = await runPowerShell(USAGE_SCRIPT, 60000, 4 * 1024 * 1024);
  const d = extractPowerShellJson(r);
  if (!d.ok) return { ok: false, supported: true, items: [], message: 'Windows did not return app usage.' };
  return summarizeUsage(d.value);
}

// ---------------------------------------------------------------- the `opencrate` command
const fs = require('node:fs');
const os = require('node:os');
const { app } = require('electron');
function cliCommandStatus() {
  if (!app.isPackaged) return { ok: true, available: false, kind: 'source', message: 'Running from source: use “npx electron . help”.' };
  if (process.platform === 'win32') {
    const dir = path.dirname(process.execPath);
    const userPath = String(process.env.Path || process.env.PATH || '');
    const inPath = (ctx.store.preferences?.cliOnPath === true) || userPath.toLowerCase().split(';').some((p) => p.replace(/\\+$/, '').toLowerCase() === dir.toLowerCase());
    return { ok: true, available: fs.existsSync(path.join(dir, 'opencrate.cmd')), kind: 'windows', inPath, folder: dir };
  }
  const kind = IS_LINUX ? ctx.linuxBackend()?.installKind?.() : 'other';
  if (kind === 'deb' || kind === 'rpm') return { ok: true, available: true, kind, inPath: true, managed: true };
  const link = path.join(os.homedir(), '.local', 'bin', 'opencrate');
  let inPath = false; try { inPath = fs.readlinkSync(link) === process.env.APPIMAGE; } catch { /* no link */ }
  return { ok: true, available: Boolean(process.env.APPIMAGE), kind: 'appimage', inPath, link };
}
async function setCliOnPath(_event, enabled) {
  const st = cliCommandStatus();
  if (!st.available || st.managed) return { ...st, ok: st.managed === true };
  if (st.kind === 'windows') {
    // The user PATH only (no administrator rights); new terminals pick it up.
    const script = `$dir = ${powershellLiteral(st.folder)}
$cur = [Environment]::GetEnvironmentVariable('Path', 'User'); if (-not $cur) { $cur = '' }
$parts = @($cur -split ';' | Where-Object { $_ -and ($_.TrimEnd('\') -ine $dir.TrimEnd('\')) })
if (${enabled ? '$true' : '$false'}) { $parts += $dir }
[Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
[Console]::Out.WriteLine('OPENCRATE_JSON:{"ok":true}')`;
    const r = await runPowerShell(script, 30000);
    if (!extractPowerShellJson(r).ok) return { ok: false, message: 'Windows did not accept the change to your PATH.' };
    ctx.store.preferences.cliOnPath = enabled === true; saveStore();
    return { ...cliCommandStatus(), ok: true, inPath: enabled === true, message: enabled ? 'Open a new terminal and type: opencrate help' : 'The opencrate command was removed from your PATH.' };
  }
  try {
    if (enabled) { fs.mkdirSync(path.dirname(st.link), { recursive: true }); try { fs.unlinkSync(st.link); } catch { /* none */ } fs.symlinkSync(process.env.APPIMAGE, st.link); }
    else if (st.inPath) fs.unlinkSync(st.link);
  } catch (error) { return { ok: false, message: error.message }; }
  return { ...cliCommandStatus(), ok: true, message: enabled ? 'Open a new terminal and type: opencrate help (~/.local/bin must be on your PATH).' : 'The opencrate command was removed.' };
}
handleIpc('cli:status', () => cliCommandStatus());
handleIpc('cli:set-path', setCliOnPath);

handleIpc('package:pins', () => ({ ok: true, pins: pins() }));
handleIpc('package:pin', setPin);
handleIpc('package:release-notes', releaseNotes);
handleIpc('installed:usage', async () => (process.platform === 'win32' ? usage() : { ok: true, supported: false, items: [] }));

module.exports = { parseManifestNotes, summarizeUsage, expandKnownFolder, releaseNotesText, USAGE_SCRIPT, UNUSED_DAYS };

// Linux-only features (answered by platform/linux-sources.js on Linux).
const linuxOnly = () => ({ ok: false, supported: false, items: [], message: 'This is available on Linux.' });
for (const channel of ['flatpak:permissions', 'flatpak:set-permission', 'sources:list', 'sources:set', 'snap:swap', 'snap:swap-candidates']) handleIpc(channel, linuxOnly);
