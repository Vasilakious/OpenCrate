'use strict';
// Small pure helpers shared by the main-process modules: value checks, PowerShell quoting, version comparison, WinGet exit codes and JSON extraction.
const path = require('node:path');
const fs = require('node:fs');

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sleepSync(milliseconds) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds); } catch { /* best-effort pause */ }
}

function ensureWindows() {
  if (process.platform !== 'win32') throw new Error('This feature is currently available on Windows only.');
}

function normalizeWingetSource(source) {
  const value = String(source || '').trim().toLowerCase();
  if (value === 'winget' || value.includes('winget')) return 'winget';
  if (value === 'msstore' || value.includes('microsoft store')) return 'msstore';
  return null;
}

function safePackageVersion(version) {
  const value = String(version || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/.test(value) || value.toLowerCase() === 'unknown') return null;
  return value;
}

function isInsideWindowsDirectory(value) {
  const windowsRoot = path.resolve(process.env.WINDIR || 'C:\\Windows').toLowerCase();
  const candidate = path.resolve(String(value || '')).toLowerCase();
  const relative = path.relative(windowsRoot, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function safeRecoveryInstallLocation(value) {
  if (typeof value !== 'string' || value.length > 1000 || !path.isAbsolute(value)) return null;
  const resolved = path.resolve(value);
  if (resolved === path.parse(resolved).root) return null;
  if (isInsideWindowsDirectory(resolved)) return null;
  return resolved;
}

function parseSemver(value) {
  const match = String(value || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return { core: match.slice(1, 4).map(Number), prerelease: match[4] ? match[4].split('.') : [] };
}

function compareVersions(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  for (let i = 0; i < 3; i++) {
    if (left.core[i] > right.core[i]) return 1;
    if (left.core[i] < right.core[i]) return -1;
  }
  if (!left.prerelease.length && right.prerelease.length) return 1;
  if (left.prerelease.length && !right.prerelease.length) return -1;
  for (let i = 0; i < Math.max(left.prerelease.length, right.prerelease.length); i++) {
    const l = left.prerelease[i]; const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const ln = /^\d+$/.test(l); const rn = /^\d+$/.test(r);
    if (ln && rn) return Number(l) > Number(r) ? 1 : -1;
    if (ln !== rn) return ln ? -1 : 1;
    return l.localeCompare(r, undefined, { sensitivity: 'base' }) > 0 ? 1 : -1;
  }
  return 0;
}

function cleanPowerShellDiagnostics(value) {
  const raw = String(value || '');
  if (!raw.includes('#< CLIXML') && !/<Objs\b/i.test(raw)) return raw.trim();
  const decode = (text) => String(text || '')
    .replace(/_x([0-9a-f]{4})_/gi, (_match, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, value) => String.fromCodePoint(Number(value)))
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const errors = [...raw.matchAll(/<S\b[^>]*\bS=["']Error["'][^>]*>([\s\S]*?)<\/S>/gi)]
    .map((match) => decode(match[1])).filter(Boolean);
  if (errors.length) return [...new Set(errors)].join('\n').slice(-12000);
  return raw.replace(/#< CLIXML[\s\S]*?<\/Objs>/gi, '').replace(/<Objs\b[\s\S]*?<\/Objs>/gi, '').trim().slice(-12000);
}

function extractPowerShellJson(result, marker = 'OPENCRATE_JSON:') {
  // Only parse the explicit marker payload. Do not try to JSON.parse merged
  // stdout/stderr: PowerShell errors/progress diagnostics are not data.
  const sources = [result?.stdout, result?.output].filter((value) => typeof value === 'string');
  for (const source of sources) {
    const markerIndex = source.lastIndexOf(marker);
    if (markerIndex < 0) continue;
    const payload = source.slice(markerIndex + marker.length).split(/\r?\n/, 1)[0].trim();
    if (!payload) continue;
    try { return { ok: true, value: JSON.parse(payload) }; } catch { /* try merged stream / next source */ }
  }
  return { ok: false, value: null };
}

function winGetExitCodeUnsigned(code) {
  if (typeof code !== 'number' || !Number.isFinite(code)) return null;
  return code >>> 0;
}

function describeWinGetExitCode(code) {
  const unsigned = winGetExitCodeUnsigned(code);
  if (unsigned === 0x8A150002) return 'WinGet rejected a command-line option (0x8A150002: invalid command-line arguments). Update App Installer, or let OpenCrate retry with compatible options.';
  if (unsigned === 0x8A15000B) return 'WinGet reports that its configured sources are invalid (0x8A15000B). Repair or reset WinGet sources, then scan again.';
  if (unsigned === 0x8A15000A) return 'WinGet reports that its local package index is corrupt (0x8A15000A). Update App Installer and repair the WinGet source index.';
  return code === null || code === undefined ? '' : `Process exited with code ${code}${unsigned === null ? '' : ` (0x${unsigned.toString(16).toUpperCase().padStart(8, '0')})`}.`;
}

function isWinGetInvalidArguments(result) {
  return winGetExitCodeUnsigned(result?.code) === 0x8A150002;
}

function validGroupId(groupId) {
  return typeof groupId === 'string' && /^[A-Za-z0-9_-]{6,100}$/.test(groupId);
}

function powershellLiteral(value) {
  // PowerShell also accepts the typographic quotes ‘ ’ ‚ ‛ as single quotes, so a program name
  // such as "Bob’s Tool" could otherwise close the literal early. Each one is doubled, and
  // NUL characters (which can truncate a command line) are dropped.
  return `'${String(value).replace(/\u0000/g, '').replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
}

// OpenCrate's own release notes
// Plain text from the GitHub release body (Markdown), for the update dialog.
function releaseNotesText(markdown) {
  return String(markdown || '').replace(/\r/g, '').replace(/<[^>]+>/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#{1,6}\s*/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\n{3,}/g, '\n\n').trim().slice(0, 8000);
}

// Creates a folder the user chose (for example E:\Apps\7-Zip) and any missing parent folders.
// Unlike fs.mkdirSync(..., { recursive: true }), it never asks Windows to create a folder that
// already exists, such as the drive root itself: Windows can refuse that with EPERM (seen in the
// Microsoft Store version), even though the drive is perfectly usable.
/** @param {string} target @param {typeof fs} [fsApi] */
function ensureDirectory(target, fsApi = fs) {
  const full = path.resolve(target);
  const missing = [];
  let current = full;
  for (;;) {
    let stat = null;
    try { stat = fsApi.statSync(current); } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(/** @type {any} */ (error).code)) throw error; }
    if (stat) {
      if (!stat.isDirectory()) throw new Error(`${current} exists but is not a folder.`);
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`The drive ${current} is not available.`);
    missing.unshift(current);
    current = parent;
  }
  for (const folder of missing) {
    try { fsApi.mkdirSync(folder); }
    catch (error) {
      if (/** @type {any} */ (error).code !== 'EEXIST' || !fsApi.statSync(folder).isDirectory()) throw error;
    }
  }
  return full;
}

module.exports = { ensureDirectory, releaseNotesText, isPlainObject, sleepSync, ensureWindows, normalizeWingetSource, safePackageVersion, isInsideWindowsDirectory, safeRecoveryInstallLocation, parseSemver, compareVersions, cleanPowerShellDiagnostics, extractPowerShellJson, describeWinGetExitCode, isWinGetInvalidArguments, validGroupId, powershellLiteral };
