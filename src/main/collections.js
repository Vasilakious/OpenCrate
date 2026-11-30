'use strict';
// OpenCrate 1.6.3 — collections: your own app sets ("Streamer setup", "Student laptop") that can be
// shared as a file or a link.
//
// A collection file is a Crate file (the same format the migration assistant uses) with a name and
// a description, so `opencrate apply mysetup.crate` works for both. A share link carries the list
// itself — opencrate://collection?d=… — so nothing is uploaded anywhere; an https link to a
// .crate file works too. Opening a collection only adds apps to the installation plan after you
// confirm; nothing installs by itself.
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { randomUUID } = require('node:crypto');
const { app, dialog, clipboard } = require('electron');
const ctx = require('./context');
const { handleIpc, saveStore, notifyRenderer, IS_LINUX } = ctx;
const { isPlainObject } = require('./util');

const ID = /^[a-z0-9][a-z0-9.+_-]{0,79}$/;
const MAX_APPS = 300;
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function store() { if (!Array.isArray(ctx.store.collections)) ctx.store.collections = []; return ctx.store.collections; }

/** Keeps only safe fields: a name, a description and catalogue ids. */
function sanitizeCollection(input = {}) {
  const apps = [...new Set((Array.isArray(input.apps) ? input.apps : []).map((x) => (typeof x === 'string' ? x : x?.catalogId)).filter((x) => typeof x === 'string' && ID.test(x)))].slice(0, MAX_APPS);
  return { id: typeof input.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(input.id) ? input.id : randomUUID(), name: clip(input.name, 60) || 'My collection', description: clip(input.description, 200), apps };
}

/** Catalogue ids for this platform: unknown Windows-only ids become their Linux alternative. */
function resolveApps(ids, catalog = ctx.catalog) {
  const known = new Set(catalog.apps.map((a) => a.id));
  const alternatives = (IS_LINUX && catalog.migration?.alternatives) || {};
  const apps = []; const unknown = [];
  for (const id of ids) {
    if (known.has(id)) apps.push(id);
    else if (alternatives[id]?.find((x) => known.has(x))) apps.push(alternatives[id].find((x) => known.has(x)));
    else unknown.push(id);
  }
  return { apps: [...new Set(apps)], unknown };
}

const toBase64Url = (text) => Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text) => Buffer.from(String(text).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

function shareLink(collection) {
  const c = sanitizeCollection(collection);
  return `opencrate://collection?d=${toBase64Url(JSON.stringify({ v: 1, n: c.name, d: c.description, a: c.apps }))}`;
}
function parseShareLink(link) {
  let url;
  try { url = new URL(String(link || '').trim()); } catch { return { ok: false, message: 'That is not an OpenCrate collection link.' }; }
  if (url.protocol !== 'opencrate:' || !/collection/.test(`${url.hostname}${url.pathname}`)) return { ok: false, message: 'That is not an OpenCrate collection link.' };
  const d = url.searchParams.get('d');
  if (!d || d.length > 20000) return { ok: false, message: 'The collection link is incomplete.' };
  let data;
  try { data = JSON.parse(fromBase64Url(d)); } catch { return { ok: false, message: 'The collection link is damaged.' }; }
  if (!isPlainObject(data) || data.v !== 1 || !Array.isArray(data.a)) return { ok: false, message: 'The collection link was made by a newer OpenCrate.' };
  return { ok: true, collection: sanitizeCollection({ name: data.n, description: data.d, apps: data.a }) };
}

function crateFromCollection(c, catalog = ctx.catalog) {
  const byId = new Map(catalog.apps.map((a) => [a.id, a]));
  return { kind: 'opencrate-crate', format: 1, createdAt: new Date().toISOString(), createdBy: `OpenCrate ${app.getVersion()}`, name: c.name, description: c.description, from: { os: IS_LINUX ? 'Linux' : 'Windows' }, apps: c.apps.map((id) => ({ catalogId: id, name: byId.get(id)?.name || id })) };
}
function collectionFromCrateText(text, fallbackName = 'Imported collection') {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, message: 'This file is not a Crate file (it is not valid JSON).' }; }
  if (!isPlainObject(data) || data.kind !== 'opencrate-crate') return { ok: false, message: 'This file is not an OpenCrate Crate file.' };
  if (data.format !== 1) return { ok: false, message: 'This Crate file was made by a newer OpenCrate. Update OpenCrate and try again.' };
  if (!Array.isArray(data.apps)) return { ok: false, message: 'The Crate file has no app list.' };
  return { ok: true, collection: sanitizeCollection({ name: data.name || fallbackName, description: data.description, apps: data.apps.slice(0, 5000) }) };
}

function fetchCrate(link, redirects = 0) {
  return new Promise((resolve) => {
    let url; try { url = new URL(link); } catch { resolve({ ok: false, message: 'That link is not valid.' }); return; }
    if (url.protocol !== 'https:') { resolve({ ok: false, message: 'Only https:// links can be opened.' }); return; }
    const req = https.get(url, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()} (collection)` }, timeout: 20000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 4) { res.resume(); fetchCrate(new URL(res.headers.location, url).toString(), redirects + 1).then(resolve); return; }
      if (res.statusCode !== 200) { res.resume(); resolve({ ok: false, message: `The link returned HTTP ${res.statusCode}.` }); return; }
      let body = ''; res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 1024 * 1024) req.destroy(new Error('too large')); });
      res.on('end', () => resolve(collectionFromCrateText(body, decodeURIComponent(path.basename(url.pathname)).replace(/\.crate$|\.json$/i, '') || 'Shared collection')));
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', (e) => resolve({ ok: false, message: e.message === 'too large' ? 'The linked file is too large to be a Crate file.' : `Could not open the link: ${e.message}` }));
  });
}

/** Opened collection, with the apps this platform knows. Not saved until the person confirms. */
function withResolution(result) {
  if (!result.ok) return result;
  const r = resolveApps(result.collection.apps);
  return { ok: true, collection: { ...result.collection, apps: r.apps }, unknown: r.unknown };
}

let pendingIncoming = null;
function handleProtocolArgs(argv = []) {
  const link = (Array.isArray(argv) ? argv : []).find((a) => typeof a === 'string' && a.toLowerCase().startsWith('opencrate://'));
  if (!link) return false;
  const result = withResolution(parseShareLink(link));
  pendingIncoming = result;
  notifyRenderer('collections:incoming', result);
  return true;
}

ctx.handleProtocolArgs = handleProtocolArgs; // links clicked while OpenCrate starts or runs (main.js)
handleIpc('collections:list', () => ({ ok: true, items: store() }));
handleIpc('collections:save', (_event, payload = {}) => {
  const c = sanitizeCollection(isPlainObject(payload) ? payload : {});
  if (!c.apps.length) return { ok: false, message: 'Add at least one app to the collection.' };
  const list = store(); const i = list.findIndex((x) => x.id === c.id);
  const saved = { ...c, createdAt: i >= 0 ? list[i].createdAt : new Date().toISOString(), updatedAt: new Date().toISOString() };
  if (i >= 0) list[i] = saved; else list.unshift(saved);
  ctx.store.collections = list.slice(0, 100);
  saveStore();
  return { ok: true, collection: saved, items: ctx.store.collections };
});
handleIpc('collections:delete', (_event, payload = {}) => {
  ctx.store.collections = store().filter((x) => x.id !== String(payload?.id || ''));
  saveStore();
  return { ok: true, items: ctx.store.collections };
});
handleIpc('collections:share-link', (_event, payload = {}) => {
  const c = store().find((x) => x.id === String(payload?.id || ''));
  if (!c) return { ok: false, message: 'Collection not found.' };
  const link = shareLink(c);
  try { clipboard.writeText(link); } catch { /* clipboard unavailable */ }
  return { ok: true, link };
});
handleIpc('collections:export', async (_event, payload = {}) => {
  const c = store().find((x) => x.id === String(payload?.id || ''));
  if (!c) return { ok: false, message: 'Collection not found.' };
  const safe = c.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'collection';
  const result = await dialog.showSaveDialog(ctx.mainWindow, { title: 'Save collection', defaultPath: path.join(app.getPath('documents'), `${safe}.crate`), filters: [{ name: 'OpenCrate Crate', extensions: ['crate'] }] });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(result.filePath, `${JSON.stringify(crateFromCollection(c), null, 2)}\n`, 'utf8');
  return { ok: true, file: result.filePath };
});
handleIpc('collections:import', async (_event, payload = {}) => {
  const link = typeof payload?.link === 'string' ? payload.link.trim() : '';
  if (link.toLowerCase().startsWith('opencrate://')) return withResolution(parseShareLink(link));
  if (link) return withResolution(await fetchCrate(link));
  const result = await dialog.showOpenDialog(ctx.mainWindow, { title: 'Open a collection', properties: ['openFile'], filters: [{ name: 'OpenCrate Crate', extensions: ['crate', 'json'] }] });
  if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
  try {
    const stat = fs.statSync(result.filePaths[0]);
    if (stat.size > 2 * 1024 * 1024) return { ok: false, message: 'This file is too large to be a Crate file.' };
    return withResolution(collectionFromCrateText(fs.readFileSync(result.filePaths[0], 'utf8'), path.basename(result.filePaths[0]).replace(/\.crate$|\.json$/i, '')));
  } catch (error) { return { ok: false, message: `Could not read the file: ${error.message}` }; }
});
handleIpc('collections:pending', () => { const p = pendingIncoming; pendingIncoming = null; return p || { ok: false, none: true }; });

module.exports = { sanitizeCollection, resolveApps, shareLink, parseShareLink, crateFromCollection, collectionFromCrateText, handleProtocolArgs };
