'use strict';
// Right-click "Uninstall with OpenCrate" (1.6.9). Off by default; the person turns it on in Settings.
//
// What it does: adds one per-user entry to the file manager's context menu. Choosing it starts
// OpenCrate with --uninstall-path <file>. The file is only a LOOKUP KEY: it is never run, never
// passed to a shell, and never deleted. OpenCrate matches it to an app it already knows is installed
// and then uses the same uninstall flow (and the same confirmation window) as the Installed tab.
// Nothing needs administrator rights: Windows uses HKEY_CURRENT_USER, Linux uses the user's own
// folders. There is no opencrate:// link for this, so a web page cannot trigger it.
const { app, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ctx = require('./context');
const { handleIpc, saveStore, lastKnownRegistryEntries } = ctx;
const { isPlainObject, powershellLiteral } = require('./util');

const MENU_TEXT = 'Uninstall with OpenCrate';
const WIN_KEYS = ['exefile', 'lnkfile'];
const WIN_VERB = 'OpenCrateUninstall';
const MARKER = 'X-OpenCrate-Managed=true';

// ---- Path checks (pure; tested on every platform) ----
function normalizeWinTarget(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 1000 || /[\u0000-\u001f]/.test(value)) return null;
  if (!path.win32.isAbsolute(value) || /^\\\\/.test(value) || /^[A-Za-z]:$/.test(value)) return null; // no UNC, device or relative paths
  const resolved = path.win32.resolve(value);
  if (!/\.(exe|lnk)$/i.test(resolved)) return null;
  return resolved;
}
function underWin(child, parent) {
  const c = child.toLowerCase(); const p = parent.toLowerCase().replace(/[\\/]+$/, '');
  return c === p || c.startsWith(`${p}\\`);
}
function protectedWinTarget(target, own = '') {
  const windir = path.win32.resolve(process.env.WINDIR || 'C:\\Windows');
  if (underWin(target, windir)) return 'Windows system files';
  if (/\\windowsapps(\\|$)/i.test(target)) return 'Microsoft Store apps';
  if (own && underWin(target, path.win32.dirname(own))) return 'OpenCrate itself';
  return null;
}
function expandEnv(value) { return String(value || '').replace(/%([^%]+)%/g, (m, k) => process.env[k] || m); }
function iconPath(value) { return expandEnv(value).replace(/,\s*-?\d+\s*$/, '').replace(/^"|"$/g, '').trim(); }
function tooBroadFolder(dir) {
  if (!path.win32.isAbsolute(dir) || /^[A-Za-z]:\\?$/.test(dir)) return true;
  const d = dir.toLowerCase().replace(/[\\/]+$/, '');
  const broad = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432, process.env.LOCALAPPDATA && path.win32.join(process.env.LOCALAPPDATA, 'Programs'), process.env.APPDATA, process.env.LOCALAPPDATA, process.env.WINDIR, process.env.USERPROFILE, 'C:\\Program Files', 'C:\\Program Files (x86)']
    .filter(Boolean).map((p) => path.win32.resolve(p).toLowerCase().replace(/[\\/]+$/, ''));
  return broad.includes(d);
}
// Best installed app for a file: its own icon file, else the longest install folder that holds it.
function matchEntryForPath(target, entries) {
  const candidates = [];
  for (const e of entries) {
    if (!e || !e.registryPath) continue;
    let score = 0;
    const icon = iconPath(e.displayIcon);
    if (icon && path.win32.isAbsolute(icon) && icon.toLowerCase() === target.toLowerCase()) score = 100000;
    const loc = expandEnv(e.installLocation).replace(/^"|"$/g, '').trim();
    if (!score && loc && path.win32.isAbsolute(loc) && !tooBroadFolder(loc) && underWin(target, loc)) score = loc.length;
    const unExe = e.uninstallExecutable ? path.win32.dirname(expandEnv(e.uninstallExecutable)) : '';
    if (!score && unExe && path.win32.isAbsolute(unExe) && !tooBroadFolder(unExe) && underWin(target, unExe)) score = unExe.length - 0.5;
    if (score) candidates.push({ e, score });
  }
  // Many apps register no install folder or a different icon file. As a last resort, match the file's own name
  // (Everything.exe -> "Everything 1.4"), and tell the person it was a name match so they can check it.
  if (!candidates.length) {
    const base = path.win32.basename(target, path.win32.extname(target)).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (base.length >= 4) {
      for (const e of entries) {
        const n = String(e && e.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (e && e.registryPath && n.length >= 4 && (n === base || n.startsWith(base) || (base.length >= 5 && n.includes(base)))) candidates.push({ e, score: 1, weak: true });
      }
    }
  }
  if (!candidates.length) return { ok: false, reason: 'unknown' };
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.filter((c) => c.score === candidates[0].score);
  if (new Set(top.map((c) => c.e.registryPath)).size > 1) return { ok: false, reason: 'ambiguous' };
  return { ok: true, entry: candidates[0].e, weak: Boolean(candidates[0].weak) };
}

const LINUX_DESKTOP_DIRS = () => [
  path.join(os.homedir(), '.local/share/applications'), '/usr/share/applications', '/usr/local/share/applications',
  '/var/lib/flatpak/exports/share/applications', path.join(os.homedir(), '.local/share/flatpak/exports/share/applications'),
  '/var/lib/snapd/desktop/applications', path.join(os.homedir(), 'Desktop')
];
function linuxLauncherInfo(raw, dirs = LINUX_DESKTOP_DIRS()) {
  const value = String(raw || '');
  if (!value || value.length > 1000 || /[\u0000-\u001f]/.test(value) || !path.posix.isAbsolute(value) || !value.endsWith('.desktop')) return null;
  let real; try { real = fs.realpathSync(value); } catch { return null; }
  const norm = (p) => p.replace(/\/+$/, '');
  const inDir = dirs.some((d) => { let rd = d; try { rd = fs.realpathSync(d); } catch { /* missing */ } return real.startsWith(`${norm(rd)}/`) || path.dirname(real) === norm(rd); });
  const viaLink = dirs.some((d) => value.startsWith(`${norm(d)}/`));
  if (!inDir && !viaLink) return null;
  let text = ''; try { text = fs.readFileSync(real, 'utf8').slice(0, 65536); } catch { return null; }
  const m = /^Name=(.+)$/m.exec(text.split(/\[Desktop Action/)[0]);
  if (!m || /^X-OpenCrate-Managed=true$/m.test(text)) return null; // OpenCrate's own launcher is not offered
  const base = path.basename(value, '.desktop');
  return { name: m[1].trim().slice(0, 200), flatpakId: /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/.test(base) ? base : null, snapName: /^[a-z0-9-]+_[A-Za-z0-9._-]+$/.test(base) && /snapd/.test(value) ? base.split('_')[0] : null };
}

// ---- Receiving the request ----
let pendingPath = null;
function argPath(argv) {
  const list = Array.isArray(argv) ? argv : [];
  const i = list.indexOf('--uninstall-path');
  return i >= 0 && typeof list[i + 1] === 'string' && list[i + 1].length <= 1000 ? list[i + 1] : null;
}
function handleShellArgs(argv) {
  const p = argPath(argv);
  if (!p) return false;
  if (ctx.store?.preferences?.shellUninstall !== true) return true; // feature is off: ignore, never act
  pendingPath = p;
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed() && !ctx.mainWindow.webContents.isLoading()) { ctx.mainWindow.webContents.send('shell-uninstall:request', { path: p }); pendingPath = null; }
  return true;
}
ctx.handleShellArgs = handleShellArgs;
handleIpc('shell-uninstall:pending', () => { const p = pendingPath; pendingPath = null; return { ok: true, path: p }; });
handleIpc('shell-uninstall:resolve', (_event, payload = {}) => {
  const raw = isPlainObject(payload) ? payload.path : '';
  if (process.platform === 'win32') {
    let target = normalizeWinTarget(raw);
    if (!target) return { ok: false, message: 'Choose a program (.exe) or its shortcut (.lnk) on a local drive.' };
    try {
      if (/\.lnk$/i.test(target)) { const link = shell.readShortcutLink(target); target = normalizeWinTarget(link?.target); if (!target) return { ok: false, message: 'That shortcut does not point to a program on a local drive.' }; }
      target = normalizeWinTarget(fs.realpathSync.native(target)) || target;
    } catch { return { ok: false, message: 'OpenCrate could not read that file.' }; }
    const why = protectedWinTarget(target, app.isPackaged ? process.execPath : '');
    if (why) return { ok: false, message: `${why} cannot be uninstalled from here.` };
    const match = matchEntryForPath(target, [...lastKnownRegistryEntries.values()]);
    if (!match.ok) return { ok: false, message: match.reason === 'ambiguous' ? 'More than one installed app claims this file, so OpenCrate did not guess. Use the Installed tab.' : 'This file does not belong to an app Windows lists as installed, so OpenCrate has nothing to uninstall.' };
    return { ok: true, kind: 'windows', name: match.entry.name, registryPath: match.entry.registryPath, weak: match.weak };
  }
  if (process.platform === 'linux') {
    const info = linuxLauncherInfo(raw);
    if (!info) return { ok: false, message: 'Choose an app launcher (.desktop file) from your applications folder.' };
    return { ok: true, kind: 'linux', ...info };
  }
  return { ok: false, message: 'This is not available on this system.' };
});

// ---- Menu entry: Windows ----
const runPs = (script, timeout) => require('./processes').runPowerShell(script, timeout);
function currentExe() { return app.isPackaged ? (process.env.APPIMAGE || process.execPath) : null; }
function isStore() { return require('./store-package').isStorePackage(); }
function winRegisterScript(exe) {
  const command = `"${exe}" --uninstall-path "%1"`;
  const lines = ['$ErrorActionPreference = "Stop"'];
  for (const k of WIN_KEYS) {
    const key = `HKCU:\\Software\\Classes\\${k}\\shell\\${WIN_VERB}`;
    lines.push(`New-Item -Force -Path ${powershellLiteral(key)} | Out-Null`,
      `Set-ItemProperty -LiteralPath ${powershellLiteral(key)} -Name '(default)' -Value ${powershellLiteral(MENU_TEXT)}`,
      `Set-ItemProperty -LiteralPath ${powershellLiteral(key)} -Name 'Icon' -Value ${powershellLiteral(`"${exe}",0`)}`,
      `Set-ItemProperty -LiteralPath ${powershellLiteral(key)} -Name 'MultiSelectModel' -Value 'Single'`,
      `New-Item -Force -Path ${powershellLiteral(`${key}\\command`)} | Out-Null`,
      `Set-ItemProperty -LiteralPath ${powershellLiteral(`${key}\\command`)} -Name '(default)' -Value ${powershellLiteral(command)}`);
  }
  return lines.join('\r\n');
}
function winRemoveScript() {
  return ['$ErrorActionPreference = "SilentlyContinue"', ...WIN_KEYS.map((k) => `Remove-Item -Recurse -Force -LiteralPath ${powershellLiteral(`HKCU:\\Software\\Classes\\${k}\\shell\\${WIN_VERB}`)}`)].join('\r\n');
}
async function winRegistered() {
  const r = await runPs(`if (Test-Path -LiteralPath ${powershellLiteral(`HKCU:\\Software\\Classes\\exefile\\shell\\${WIN_VERB}`)}) { 'yes' } else { 'no' }`, 20000);
  return /yes/.test(r.output || '');
}

// ---- Menu entry: Linux file managers (per user) ----
function which(cmd) { for (const d of String(process.env.PATH || '/usr/bin:/bin').split(':')) { try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { /* next */ } } return false; }
function sq(v) { return `'${String(v).replace(/\u0000/g, '').replace(/'/g, `'\\''`)}'`; }
function dq(v) { return `"${String(v).replace(/(["`$\\])/g, '\\$1')}"`; }
function linuxFiles(exe, icon, home = os.homedir()) {
  return [
    { manager: 'dolphin', cmd: 'dolphin', file: path.join(home, '.local/share/kio/servicemenus/opencrate-uninstall.desktop'), mode: 0o644,
      text: `[Desktop Entry]\nType=Service\nMimeType=application/x-desktop;\nActions=opencrateUninstall\nX-KDE-Priority=TopLevel\n${MARKER}\n\n[Desktop Action opencrateUninstall]\nName=${MENU_TEXT}\n${icon ? `Icon=${icon}\n` : ''}Exec=${dq(exe).replace(/%/g, '%%')} --uninstall-path %f\n` },
    { manager: 'nemo', cmd: 'nemo', file: path.join(home, '.local/share/nemo/actions/opencrate-uninstall.nemo_action'), mode: 0o644,
      text: `[Nemo Action]\nName=${MENU_TEXT}\nComment=Remove this app with OpenCrate\nExec=${dq(exe).replace(/%/g, '%%')} --uninstall-path "%F"\n${icon ? `Icon-Name=${icon}\n` : ''}Selection=s\nExtensions=desktop;\nQuote=double\n# ${MARKER}\n` },
    { manager: 'nautilus', cmd: 'nautilus', file: path.join(home, '.local/share/nautilus/scripts', MENU_TEXT), mode: 0o755,
      text: `#!/bin/sh\n# ${MARKER}\nf=$(printf '%s\\n' "$NAUTILUS_SCRIPT_SELECTED_FILE_PATHS" | head -n 1)\n[ -n "$f" ] || exit 0\nexec ${sq(exe)} --uninstall-path "$f"\n` }
  ];
}
function linuxWrite(exe, icon) {
  const written = [];
  for (const f of linuxFiles(exe, icon)) {
    if (!which(f.cmd)) continue;
    fs.mkdirSync(path.dirname(f.file), { recursive: true });
    const tmp = `${f.file}.tmp`; fs.writeFileSync(tmp, f.text, { mode: f.mode }); fs.renameSync(tmp, f.file); fs.chmodSync(f.file, f.mode);
    written.push(f.manager);
  }
  return written;
}
function linuxRemove() {
  for (const f of linuxFiles('x', '')) { try { if (fs.readFileSync(f.file, 'utf8').includes(MARKER)) fs.unlinkSync(f.file); } catch { /* not there */ } }
}
function linuxManagers() { return linuxFiles('x', '').filter((f) => which(f.cmd)).map((f) => f.manager); }

async function setShellUninstall(enabled) {
  if (isStore()) return { ok: false, message: 'The Microsoft Store version of OpenCrate cannot add right-click entries.' };
  if (!['win32', 'linux'].includes(process.platform)) return { ok: false, message: 'This is not available on this system.' };
  if (!enabled) {
    if (process.platform === 'win32') await runPs(winRemoveScript(), 30000); else linuxRemove();
    ctx.store.preferences.shellUninstall = false; saveStore();
    return { ok: true, enabled: false, message: 'The right-click entry was removed.' };
  }
  const exe = currentExe();
  if (!exe || /["\u0000-\u001f]/.test(exe)) return { ok: false, message: 'This copy of OpenCrate is not installed, so it cannot add a right-click entry. Install it first.' };
  if (process.platform === 'win32') {
    const r = await runPs(winRegisterScript(exe), 30000);
    if (!r.ok) return { ok: false, message: 'Windows did not accept the right-click entry. Nothing was changed.' };
  } else {
    let written; try { written = linuxWrite(exe, fs.existsSync(ctx.APP_ICON_PATH) ? ctx.APP_ICON_PATH : ''); } catch (error) { return { ok: false, message: `Could not write the file-manager entry: ${error.message}` }; }
    if (!written.length) return { ok: false, message: 'No supported file manager was found (Dolphin, Nemo or Files/Nautilus).' };
  }
  ctx.store.preferences.shellUninstall = true; saveStore();
  return { ok: true, enabled: true, message: process.platform === 'win32' ? 'Added. Right-click an app or its shortcut; on Windows 11 it is under “Show more options”.' : 'Added to your file manager. Right-click a launcher (.desktop file); in Files/Nautilus it is under Scripts.' };
}
// Keep the entry pointing at the current program after an update; never creates one the person did not ask for.
async function refreshShellUninstall() {
  if (ctx.store?.preferences?.shellUninstall !== true || isStore() || !currentExe()) return;
  try { await setShellUninstall(true); } catch { /* best effort */ }
}
function removeShellIntegrationSync() {
  try { if (process.platform === 'linux') linuxRemove(); } catch { /* best effort */ }
}
ctx.setShellUninstall = setShellUninstall; ctx.removeShellIntegrationSync = removeShellIntegrationSync;

handleIpc('shell-uninstall:get', async () => {
  const supported = ['win32', 'linux'].includes(process.platform) && !isStore();
  return { ok: true, supported, storeBuild: isStore(), packaged: Boolean(currentExe()), enabled: ctx.store.preferences.shellUninstall === true, registered: supported && process.platform === 'win32' ? await winRegistered() : supported, managers: process.platform === 'linux' ? linuxManagers() : [], windows11Note: process.platform === 'win32' };
});
handleIpc('shell-uninstall:set', (_event, payload = {}) => setShellUninstall(isPlainObject(payload) && payload.enabled === true));

module.exports = { normalizeWinTarget, protectedWinTarget, matchEntryForPath, linuxLauncherInfo, linuxFiles, winRegisterScript, winRemoveScript, handleShellArgs, argPath, refreshShellUninstall };
