'use strict';
// Windows → Linux migration assistant.
//
// On Windows, OpenCrate lists the installed programs and saves them as a “Crate” file: names,
// publishers, versions and catalogue/WinGet IDs only — no paths, user names or computer name.
// On Linux, the Crate is matched against the Linux catalogue: the same app, a Linux alternative,
// something Linux does not need (runtimes, drivers, Windows shell add-ons), or no equivalent —
// with a web version, Bottles or a virtual machine suggested instead. The matched apps can then
// be installed in one batch through the normal installation plan.
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog } = require('electron');
const ctx = require('./context');
const { handleIpc, IS_LINUX } = ctx;
const { isPlainObject } = require('./util');
const { buildCatalogNameIndex, catalogIdForInstalled } = require('./matching');

const CRATE_KIND = 'opencrate-crate';
const CRATE_FORMAT = 1;
const MAX_CRATE_BYTES = 2 * 1024 * 1024;
const ID = /^[a-z0-9][a-z0-9.+_-]{0,79}$/;

// Installed Windows components that exist only to support Windows programs or hardware.
/** @type {Array<[RegExp, string]>} */
const SYSTEM_COMPONENT = [
  [/redistributable|visual c\+\+|\.net (desktop |framework|runtime)|^microsoft \.net|windows desktop runtime|webview2|directx|vulkan run ?time|openal|xna framework|java(\(tm\))? .*update|microsoft (asp|windows) .*runtime/i, 'runtime'],
  [/driver|chipset|physx|realtek|intel\(r\)|amd (software|chipset|ryzen master)|nvidia (graphics|hd audio|frameview|usbc|physx|app)|synaptics|elan |dolby|waves maxx|thunderbolt|bluetooth (stack|driver)/i, 'driver'],
  [/^(update for|security update|hotfix|service pack)|windows (sdk|software development kit|pc health check|subsystem for android)|microsoft update health tools|update assistant|onedrive|microsoft edge (update|webview)|windows app runtime|microsoft gameinput|teams machine-wide installer/i, 'built-in']
];
// Popular programs that are usually not in the catalogue.
/** @type {Array<[RegExp, { linux?: string[], web?: string }]>} */
const KNOWN = [
  [/^microsoft (office|365)|^microsoft (word|excel|powerpoint|outlook|onenote)\b/i, { linux: ['libreoffice', 'onlyoffice'], web: 'https://www.office.com/' }],
  [/^microsoft teams/i, { web: 'https://teams.microsoft.com/' }],
  [/^adobe (acrobat|reader)/i, { linux: ['okular'] }],
  [/^adobe photoshop/i, { linux: ['gimp', 'krita'] }],
  [/^adobe illustrator/i, { linux: ['inkscape'] }],
  [/^adobe premiere|^adobe after effects/i, { linux: ['kdenlive', 'davinci-resolve'] }],
  [/^adobe lightroom/i, { linux: ['darktable', 'rawtherapee'] }],
  [/^itunes|^apple music/i, { web: 'https://music.apple.com/' }],
  [/^icloud/i, { web: 'https://www.icloud.com/' }],
  [/^whatsapp/i, { linux: ['zapzap'], web: 'https://web.whatsapp.com/' }]
];
const VM_LINK = 'https://apps.gnome.org/Boxes/';

// “Some Tool 3.1 (x64)” → “Some Tool” for a store search.
const searchName = (name) => name.replace(/\s*\((x64|x86|64-bit|32-bit|[a-z]{2}-[A-Z]{2})[^)]*\)/g, '').replace(/\s+v?\d+(\.\d+)+.*$/i, '').trim().slice(0, 60) || name.slice(0, 60);
const clip = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

function linuxCatalog() {
  // On Linux the live catalogue (including signed updates); on Windows the bundled Linux one.
  return IS_LINUX ? ctx.catalog : require('../catalog-linux.json');
}

/** @param {any} item Inventory entry or Crate entry. */
function crateEntry(item) {
  return {
    name: clip(item.name, 200),
    publisher: clip(item.publisher, 200),
    version: clip(item.version && item.version !== 'Unknown' ? item.version : '', 60),
    catalogId: typeof item.catalogId === 'string' && ID.test(item.catalogId) ? item.catalogId : null,
    packageId: clip(item.packageId || item.id || '', 160) || null,
    // 1.6.4: the Linux app picked on Windows instead of the suggestion (kept only when valid).
    ...(typeof item.prefer === 'string' && ID.test(item.prefer) ? { prefer: item.prefer } : {})
  };
}
const rowKey = (entry) => entry.catalogId || String(entry.name || '').toLowerCase();

function summarizeApp(item) {
  const installable = Boolean(item.installId) && !item.manual;
  return { id: item.id, name: item.name, publisher: item.publisher || '', kind: item.kind || '', source: item.source || (item.installId ? 'flatpak' : 'manual'), installable, website: item.website };
}

/**
 * Sorts one Windows program into: same | alternative | not-needed | none.
 * @param {ReturnType<typeof crateEntry>} entry
 * @param {any} lin Linux catalogue
 * @param {Map<string, any>} byId
 * @param {any} nameIndex
 */
function classify(entry, lin, byId, nameIndex) {
  const m = lin.migration || {};
  const row = { name: entry.name, publisher: entry.publisher, version: entry.version, catalogId: entry.catalogId, status: 'none', reason: null, candidates: [], suggestions: [] };
  const candidates = (ids) => ids.map((id) => byId.get(id)).filter(Boolean).map(summarizeApp);
  if (/^opencrate$/i.test(entry.name)) { row.status = 'same'; row.reason = 'opencrate'; return row; }
  if (entry.catalogId) {
    if (byId.has(entry.catalogId)) { row.status = 'same'; row.candidates = candidates([entry.catalogId]); return row; }
    if (m.alternatives?.[entry.catalogId]?.length) { row.status = 'alternative'; row.candidates = candidates(m.alternatives[entry.catalogId]); }
    else if (m.notNeeded?.[entry.catalogId]) { row.status = 'not-needed'; row.reason = m.notNeeded[entry.catalogId]; return row; }
  }
  const component = row.status === 'none' && SYSTEM_COMPONENT.find(([re]) => re.test(entry.name));
  if (component) { row.status = 'not-needed'; row.reason = component[1]; return row; }
  if (row.status === 'none') {
    const known = KNOWN.find(([re]) => re.test(entry.name));
    if (known?.[1].linux) { row.status = 'alternative'; row.candidates = candidates(known[1].linux); }
    if (known?.[1].web) row.suggestions.push({ type: 'web', url: known[1].web });
  }
  if (row.status === 'none') {
    const match = catalogIdForInstalled({ name: entry.name, publisher: entry.publisher }, nameIndex);
    if (match && byId.has(match)) { row.status = 'same'; row.candidates = candidates([match]); return row; }
  }
  const web = entry.catalogId && m.web?.[entry.catalogId];
  if (web && !row.suggestions.some((s) => s.url === web)) row.suggestions.unshift({ type: 'web', url: web });
  if (row.status === 'none' || row.status === 'alternative') {
    if (row.status === 'none') {
      if (byId.has('bottles')) row.suggestions.push({ type: 'app', id: 'bottles', name: byId.get('bottles').name });
      row.suggestions.push({ type: 'vm', url: VM_LINK });
    }
    row.suggestions.push({ type: 'search', url: `https://flathub.org/apps/search?q=${encodeURIComponent(searchName(entry.name))}` });
  }
  return row;
}

// 1.6.4 — “Other options”: when the suggested Linux app isn't to someone's taste, list other Linux
// apps that do the same job. Ranked by what they do (kind), category and shared tags, then popularity.
const KIND_STOP = new Set(['and', 'the', 'for', 'app', 'apps', 'client', 'tool', 'tools', 'manager', '&', 'with', 'of']);
const NO_OPTIONS_CATEGORIES = new Set(['distributions', 'drivers']);
const MAX_OPTIONS = 6;
const kindWords = (app) => new Set(String(app?.kind || '').toLowerCase().split(/[^a-z0-9+]+/).filter((w) => w.length > 2 && !KIND_STOP.has(w)));
const tagSet = (app) => new Set((Array.isArray(app?.tags) ? app.tags : []).map((t) => String(t).toLowerCase()));
const overlap = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };
/**
 * @param {any[]} refs apps describing the job: the suggested Linux apps and/or the Windows catalogue entry
 * @param {any[]} linuxApps
 * @param {Set<string>} exclude
 */
function otherOptions(refs, linuxApps, exclude) {
  refs = refs.filter(Boolean);
  if (!refs.length) return [];
  const kinds = new Set(refs.map((r) => String(r.kind || '').toLowerCase()).filter(Boolean));
  const categories = new Set(refs.map((r) => r.category).filter(Boolean));
  const words = new Set(refs.flatMap((r) => [...kindWords(r)]));
  const tags = new Set(refs.flatMap((r) => [...tagSet(r)]));
  const scored = [];
  for (const app of linuxApps) {
    if (exclude.has(app.id) || NO_OPTIONS_CATEGORIES.has(app.category) || app.id === 'bottles') continue;
    const sameKind = kinds.has(String(app.kind || '').toLowerCase());
    const sameCategory = categories.has(app.category);
    const sharedWords = overlap(kindWords(app), words);
    const sharedTags = overlap(tagSet(app), tags);
    // The same kind counts anywhere; similar kind words or shared tags only inside the same category.
    if (!(sameKind || (sameCategory && (sharedWords >= 1 || sharedTags >= 2)))) continue;
    scored.push({ app, score: (sameKind ? 6 : 0) + sharedWords * 3 + (sameCategory ? 2 : 0) + sharedTags + (Number(app.popularity) || 0) / 100 });
  }
  scored.sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name));
  return scored.slice(0, MAX_OPTIONS).map(({ app }) => summarizeApp(app));
}
function windowsCatalogApps() {
  try { return IS_LINUX ? require('../catalog.json').apps : ctx.catalog.apps; } catch { return []; }
}

function buildReport(entries, source) {
  const lin = linuxCatalog();
  /** @type {Map<string, any>} */
  const byId = new Map(lin.apps.map((a) => /** @type {[string, any]} */ ([a.id, a])));
  const nameIndex = buildCatalogNameIndex(lin.apps);
  /** @type {Map<string, any>} */
  const winById = new Map(windowsCatalogApps().map((a) => /** @type {[string, any]} */ ([a.id, a])));
  const seen = new Set();
  const rows = [];
  for (const raw of entries) {
    const entry = crateEntry(raw);
    if (!entry.name) continue;
    const key = rowKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    const row = classify(entry, lin, byId, nameIndex);
    if (['same', 'alternative', 'none'].includes(row.status) && row.reason !== 'opencrate') {
      const winApp = entry.catalogId ? winById.get(entry.catalogId) : null;
      const refs = [...row.candidates.map((c) => byId.get(c.id)), row.status === 'same' ? null : winApp];
      row.options = otherOptions(refs, lin.apps, new Set(row.candidates.map((c) => c.id)));
    } else row.options = [];
    // A choice made on Windows: pre-selected on Linux, and listed first among the options.
    if (entry.prefer && byId.has(entry.prefer) && row.status !== 'not-needed') {
      row.preferred = entry.prefer;
      if (!row.candidates.some((c) => c.id === entry.prefer) && !row.options.some((c) => c.id === entry.prefer)) row.options.unshift(summarizeApp(byId.get(entry.prefer)));
    }
    rows.push(row);
  }
  const order = { same: 0, alternative: 1, none: 2, 'not-needed': 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  const counts = { same: 0, alternative: 0, none: 0, 'not-needed': 0 };
  for (const r of rows) counts[r.status]++;
  return { ok: true, source, rows, counts, total: rows.length };
}

/** Parses and checks a Crate file's contents. */
function parseCrate(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, message: 'This file is not a Crate file (it is not valid JSON).' }; }
  if (!isPlainObject(data) || data.kind !== CRATE_KIND) return { ok: false, message: 'This file is not an OpenCrate Crate file.' };
  if (data.format !== CRATE_FORMAT) return { ok: false, message: 'This Crate file was made by a newer OpenCrate. Update OpenCrate and try again.' };
  if (!Array.isArray(data.apps) || data.apps.length > 5000) return { ok: false, message: 'The Crate file has no app list.' };
  const apps = data.apps.filter(isPlainObject).map(crateEntry).filter((a) => a.name);
  return { ok: true, apps, createdAt: clip(data.createdAt, 40), createdBy: clip(data.createdBy, 60), from: clip(data.from?.os, 80) };
}

let lastReport = null;

function reportMarkdown(report) {
  const label = { same: 'The same app on Linux', alternative: 'Linux alternatives', none: 'No Linux version found', 'not-needed': 'Not needed on Linux' };
  const reasons = { runtime: 'a Windows runtime; Linux apps bring what they need', codecs: 'codecs come with your media players', driver: 'drivers are part of Linux or set up by your distribution', 'built-in': 'Linux has this built in', 'windows-tweak': 'it changes Windows itself', 'package-manager': 'your package manager removes apps cleanly', opencrate: 'OpenCrate covers this (Tune-up → Startup & services)' };
  const lines = ['# Migrating from Windows to Linux', '', `OpenCrate migration report, ${new Date().toISOString().slice(0, 10)}${report.createdAt ? ` · Crate made ${report.createdAt.slice(0, 10)}` : ''}.`, ''];
  for (const status of ['same', 'alternative', 'none', 'not-needed']) {
    const rows = report.rows.filter((r) => r.status === status);
    if (!rows.length) continue;
    lines.push(`## ${label[status]} (${rows.length})`, '');
    for (const r of rows) {
      let line = `- **${r.name}**`;
      if (r.candidates.length) line += ` → ${r.candidates.map((c) => c.name).join(' or ')}`;
      if (r.status === 'not-needed') line += ` — ${reasons[r.reason] || 'not needed'}`;
      const tips = r.suggestions.map((s) => s.type === 'web' ? `web version: ${s.url}` : s.type === 'app' ? `try the Windows version with ${s.name}` : s.type === 'vm' ? `a Windows virtual machine (${s.url})` : `search Flathub: ${s.url}`);
      if (r.status === 'none' && tips.length) line += ` — ${tips.join('; ')}`;
      const chosen = r.preferred && [...r.candidates, ...(r.options || [])].find((c) => c.id === r.preferred);
      if (chosen) line += ` — your choice: ${chosen.name}`;
      if (r.options?.length) line += `${r.candidates.length ? ' — other options' : ' — similar Linux apps'}: ${r.options.map((c) => c.name).join(', ')}`;
      lines.push(line);
    }
    lines.push('');
  }
  return lines.join('\n');
}

handleIpc('migration:preview', async () => {
  if (IS_LINUX) return { ok: false, unsupported: true, message: 'Make the Crate file on your Windows PC, then open it here.' };
  const inventory = await ctx.scanWingetShared('installed');
  if (!inventory.ok) return { ok: false, message: inventory.message || 'Could not list the installed apps.' };
  lastReport = { ...buildReport(inventory.items.map((x) => ({ ...x, packageId: x.id })), 'scan'), inventory: inventory.items.map((x) => crateEntry({ ...x, packageId: x.id })) };
  const { inventory: _omit, ...publicReport } = lastReport;
  return publicReport;
});

// The Linux apps picked instead of the suggestions: { [catalogId or lower-case name]: linuxAppId }.
function applyChoices(payload) {
  if (!lastReport || !isPlainObject(payload) || !isPlainObject(payload.choices)) return;
  const lin = linuxCatalog(); const known = new Set(lin.apps.map((a) => a.id));
  const choices = new Map(Object.entries(payload.choices).slice(0, 2000).filter(([k, v]) => typeof k === 'string' && k.length <= 200 && typeof v === 'string' && ID.test(v) && known.has(v)));
  for (const row of lastReport.rows) { const v = choices.get(rowKey(row)); if (v) row.preferred = v; else delete row.preferred; }
  for (const entry of lastReport.inventory || []) { const v = choices.get(rowKey(entry)); if (v) entry.prefer = v; else delete entry.prefer; }
}

handleIpc('migration:export', async (_event, payload) => {
  if (IS_LINUX) return { ok: false, message: 'Crate files are made on Windows.' };
  if (!lastReport?.inventory) return { ok: false, message: 'Scan this PC first.' };
  applyChoices(payload);
  const result = await dialog.showSaveDialog(ctx.mainWindow, {
    title: 'Save your Crate file',
    defaultPath: path.join(app.getPath('documents'), `My apps ${new Date().toISOString().slice(0, 10)}.crate`),
    filters: [{ name: 'OpenCrate Crate', extensions: ['crate'] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  const crate = { kind: CRATE_KIND, format: CRATE_FORMAT, createdAt: new Date().toISOString(), createdBy: `OpenCrate ${app.getVersion()}`, from: { os: 'Windows' }, apps: lastReport.inventory };
  fs.writeFileSync(result.filePath, `${JSON.stringify(crate, null, 2)}\n`, 'utf8');
  return { ok: true, file: result.filePath, count: crate.apps.length };
});

handleIpc('migration:import', async () => {
  const result = await dialog.showOpenDialog(ctx.mainWindow, { title: 'Open a Crate file', properties: ['openFile'], filters: [{ name: 'OpenCrate Crate', extensions: ['crate', 'json'] }] });
  if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
  const filePath = result.filePaths[0];
  let text;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_CRATE_BYTES) return { ok: false, message: 'This file is too large to be a Crate file.' };
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) { return { ok: false, message: `Could not read the file: ${error.message}` }; }
  const crate = parseCrate(text);
  if (!crate.ok) return crate;
  lastReport = { ...buildReport(crate.apps, 'crate'), createdAt: crate.createdAt, createdBy: crate.createdBy, file: path.basename(filePath) };
  return lastReport;
});

handleIpc('migration:save-report', async (_event, payload) => {
  if (!lastReport) return { ok: false, message: 'There is no report yet.' };
  applyChoices(payload);
  const result = await dialog.showSaveDialog(ctx.mainWindow, {
    title: 'Save the migration report',
    defaultPath: path.join(app.getPath('documents'), 'Migrating to Linux - OpenCrate report.md'),
    filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(result.filePath, reportMarkdown(lastReport), 'utf8');
  return { ok: true, file: result.filePath };
});

// Distributions to try (the Linux catalogue's list, also shown on Windows).
handleIpc('migration:distros', () => {
  const lin = linuxCatalog();
  const pick = (a) => ({ id: a.id, name: a.name, publisher: a.publisher, kind: a.kind, description: a.description, strength: a.strength, website: a.website, tags: a.tags || [], mark: a.mark, iconUrl: a.iconUrl, popularity: a.popularity || 0 });
  return { ok: true, distros: lin.apps.filter((a) => a.category === 'distributions' && a.kind === 'Distribution').map(pick), helpers: lin.apps.filter((a) => a.category === 'distributions' && a.kind !== 'Distribution').map(pick) };
});
// Quickemu runs on Linux only; the Linux backend answers these there.
handleIpc('vm:status', () => ({ ok: true, supported: false, installed: false, vms: [], distros: [] }));
for (const channel of ['vm:create', 'vm:start', 'vm:remove']) handleIpc(channel, () => ({ ok: false, message: 'Virtual machines with Quickemu are available in OpenCrate on Linux.' }));

module.exports = { buildReport, parseCrate, crateEntry, reportMarkdown, classify, CRATE_KIND, CRATE_FORMAT };
