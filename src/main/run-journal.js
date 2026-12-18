'use strict';
// Install-run journal (1.6.9): remembers which apps of a running install plan are done, so that a
// restart (an installer that reboots the PC, a power cut, a crash) does not lose the rest of the plan.
//
// The file is treated as untrusted input every time it is read:
//   * it stores only catalogue app ids (plus the name, and the folder the person picked);
//   * on load every id is looked up in the signed catalogue again, anything else is dropped;
//   * it never starts anything by itself. OpenCrate shows "12 of 30 done - continue?" and the person
//     decides; Continue only puts the remaining apps back in the plan, the normal install dialog follows;
//   * an app is tried at most twice and a run can be resumed at most three times (no reboot loops).
const fs = require('node:fs');
const path = require('node:path');
const ctx = require('./context');
const { handleIpc } = ctx;
const { isPlainObject } = require('./util');
const { sanitizeWhenFinished } = require('./power');

const STATUSES = ['pending', 'running', 'done', 'failed', 'needs-reboot'];
const MAX_ITEMS = 200;
const MAX_TRIES = 2;
const MAX_RESUMES = 3;
const STALE_MS = 24 * 60 * 60 * 1000;

let active = null; // the run this process is currently journaling

function journalPath() { return path.join(path.dirname(ctx.storePath), 'opencrate-run-journal.json'); }
function writeAtomic(file, text) { const tmp = `${file}.tmp`; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, file); }

function catalogEntry(id) {
  const app = (ctx.catalog?.apps || []).find((a) => a.id === id);
  return app && app.installId && !app.manual ? app : null;
}
function safeDest(value) {
  if (typeof value !== 'string' || !value || value.length > 1000) return null;
  const isAbs = path.win32.isAbsolute(value) || path.posix.isAbsolute(value);
  return isAbs && !/[\u0000-\u001f]/.test(value) && !/^\\\\/.test(value) ? value : null;
}
function sanitizeJournal(raw) {
  if (!isPlainObject(raw) || raw.version !== 1 || typeof raw.id !== 'string' || !/^[A-Za-z0-9-]{6,60}$/.test(raw.id)) return null;
  const seen = new Set();
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, MAX_ITEMS).map((it) => {
    if (!isPlainObject(it) || typeof it.id !== 'string' || seen.has(it.id)) return null;
    const app = catalogEntry(it.id);
    if (!app) return null; // not a catalogue app any more: drop it
    seen.add(it.id);
    return { id: it.id, name: app.name, status: STATUSES.includes(it.status) ? it.status : 'pending', tries: Math.max(0, Math.min(9, Math.floor(Number(it.tries) || 0))), dest: safeDest(it.dest) };
  }).filter(Boolean);
  if (!items.length) return null;
  return {
    version: 1, id: raw.id,
    createdAt: Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : new Date(0).toISOString(),
    updatedAt: Number.isFinite(Date.parse(raw.updatedAt)) ? raw.updatedAt : new Date(0).toISOString(),
    resumes: Math.max(0, Math.min(9, Math.floor(Number(raw.resumes) || 0))),
    whenFinished: sanitizeWhenFinished(raw.whenFinished),
    items
  };
}
function readJournal() {
  try { return sanitizeJournal(JSON.parse(fs.readFileSync(journalPath(), 'utf8'))); } catch { return null; }
}
function removeJournal() { try { fs.unlinkSync(journalPath()); } catch { /* none */ } }
function persist() {
  if (!active) return;
  active.updatedAt = new Date().toISOString();
  try { writeAtomic(journalPath(), JSON.stringify(active)); } catch { /* the journal is a convenience; never block an install for it */ }
}

function beginRun({ items, whenFinished, resumeId }) {
  const list = (Array.isArray(items) ? items : []).slice(0, MAX_ITEMS).map((it) => ({ id: isPlainObject(it) ? it.id : null, dest: isPlainObject(it) ? it.dest : null }))
    .filter((it) => typeof it.id === 'string' && catalogEntry(it.id));
  if (!list.length) return { ok: false, message: 'Nothing to remember.' };
  const previous = typeof resumeId === 'string' ? readJournal() : null;
  const carried = previous && previous.id === resumeId ? previous : null;
  const now = new Date().toISOString();
  active = {
    version: 1, id: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: carried?.createdAt || now, updatedAt: now, resumes: carried ? carried.resumes : 0,
    whenFinished: sanitizeWhenFinished(whenFinished),
    items: list.map((it) => ({ id: it.id, name: catalogEntry(it.id).name, status: 'pending', tries: carried?.items.find((x) => x.id === it.id)?.tries || 0, dest: safeDest(it.dest) }))
  };
  persist();
  return { ok: true, id: active.id };
}
function markItem(id, status) {
  if (!active || !STATUSES.includes(status)) return { ok: false };
  const item = active.items.find((x) => x.id === id);
  if (!item) return { ok: false };
  if (status === 'running') item.tries += 1;
  item.status = status;
  persist();
  return { ok: true };
}
function finishRun() { active = null; removeJournal(); return { ok: true }; }

// What the person is asked about at start-up. Null when there is nothing worth resuming.
function pendingRun() {
  if (active) return null; // this process is still running its own plan
  const journal = readJournal();
  if (!journal) return null;
  const remaining = journal.items.filter((it) => it.status !== 'done' && it.status !== 'failed' && it.tries < MAX_TRIES);
  const done = journal.items.filter((it) => it.status === 'done').length;
  if (!remaining.length || journal.resumes >= MAX_RESUMES) { removeJournal(); return null; }
  const stale = Date.now() - Date.parse(journal.updatedAt) > STALE_MS;
  return { id: journal.id, startedAt: journal.createdAt, updatedAt: journal.updatedAt, stale, resumes: journal.resumes, done, total: journal.items.length, whenFinished: journal.whenFinished, remaining: remaining.map((it) => ({ id: it.id, name: it.name, tries: it.tries, dest: it.dest })) };
}
function resumeRun(id) {
  const info = pendingRun();
  if (!info || info.id !== id) return { ok: false, message: 'That run is no longer available.' };
  const journal = readJournal();
  journal.resumes += 1; journal.updatedAt = new Date().toISOString();
  try { writeAtomic(journalPath(), JSON.stringify(journal)); } catch { /* best effort */ }
  return { ok: true, run: { ...info, resumes: journal.resumes } };
}

handleIpc('journal:begin', (_event, payload = {}) => beginRun(isPlainObject(payload) ? payload : {}));
handleIpc('journal:mark', (_event, payload = {}) => (isPlainObject(payload) ? markItem(String(payload.id || ''), String(payload.status || '')) : { ok: false }));
handleIpc('journal:finish', () => finishRun());
handleIpc('journal:pending', () => ({ ok: true, run: pendingRun() }));
handleIpc('journal:resume', (_event, payload = {}) => resumeRun(isPlainObject(payload) ? String(payload.id || '') : ''));
handleIpc('journal:discard', () => { removeJournal(); return { ok: true }; });

function _forgetActiveForTest() { active = null; }
module.exports = { _forgetActiveForTest, sanitizeJournal, beginRun, markItem, finishRun, pendingRun, resumeRun, readJournal, MAX_TRIES, MAX_RESUMES };
