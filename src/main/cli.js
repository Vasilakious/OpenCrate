'use strict';
// OpenCrate 1.6.3 — command line and headless mode.
//
//   opencrate install vlc firefox        opencrate update --all
//   opencrate apply mysetup.crate        opencrate list [--updates]
//   opencrate search editor              opencrate uninstall vlc
//   opencrate pin vlc / unpin vlc        opencrate help
//
// No window opens. The commands go through the same request handlers the interface uses, so
// they keep every check (approved catalogue entries, verified downloads, history, pins). On
// Windows the `opencrate` command is a small opencrate.cmd next to OpenCrate.exe that shows the
// output and passes on the exit code; on Linux the .deb/.rpm add /usr/bin/opencrate.
const fs = require('node:fs');
const path = require('node:path');

const COMMANDS = new Set(['install', 'uninstall', 'remove', 'update', 'upgrade', 'list', 'search', 'apply', 'pin', 'unpin', 'info', 'help', 'version']);
const FLAG_ALIASES = { '-h': '--help', '-v': '--version', '-a': '--all', '-y': '--yes', '-n': '--dry-run' };

/** Returns { command, args, flags } when OpenCrate was started as a command, otherwise null. */
function parseCliArgs(argv, isPackaged) {
  const rest = (Array.isArray(argv) ? argv : []).slice(isPackaged ? 1 : 2).filter((a) => typeof a === 'string');
  // Chromium/Electron switches and OpenCrate's own start-up flags are not commands.
  const words = rest.filter((a) => !/^--(no-sandbox|ozone|enable-|disable-|open-at-login|inspect|remote-debugging)/.test(a));
  if (!words.length) return null;
  let first = FLAG_ALIASES[words[0]] || words[0];
  if (first === '--help') first = 'help';
  if (first === '--version') first = 'version';
  if (!COMMANDS.has(first)) return null;
  const args = []; const flags = {};
  for (let i = 1; i < words.length; i++) {
    const w = FLAG_ALIASES[words[i]] || words[i];
    if (w.startsWith('--')) {
      const [k, v] = w.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (k === 'version' && words[i + 1] && !words[i + 1].startsWith('-')) flags.version = words[++i];
      else flags[k] = true;
    } else args.push(w);
  }
  return { command: first === 'remove' ? 'uninstall' : first === 'upgrade' ? 'update' : first, args, flags };
}

const HELP = `OpenCrate command line

Usage: opencrate <command> [options]

  install <app>…          Install catalogue apps by id or name (silently).
      --version <v>        Install a specific version (Windows).
  apply <file|link>       Install every app in a Crate file or collection link
                          that is not installed yet.  --dry-run shows the plan.
  update --all            Update every app with an update (pinned apps are skipped).
  update <app>…           Update the named apps.
  uninstall <app>…        Uninstall apps (by catalogue id, name or package id).
  list [--updates]        List installed apps, or only those with an update.
  search <words>          Search the catalogue.
  info <app>              Show a catalogue entry.
  pin <app> / unpin <app> Keep an app on its current version, or release it.
  help, version

Options: --json (machine-readable output), --dry-run, --include-pinned.
Exit codes: 0 done, 1 something failed, 2 wrong usage.
`;

function createCli({ invoke, catalog, store, appVersion, out = (t) => process.stdout.write(t), err = (t) => process.stderr.write(t), readFile = fs.readFileSync, collections, platform = process.platform }) {
  const json = { enabled: false };
  const say = (text = '') => { if (!json.enabled) out(`${text}\n`); };
  const fail = (text) => { err(`opencrate: ${text}\n`); };
  let opCounter = 0;
  const opId = () => `cli-${Date.now()}-${++opCounter}-${Math.random().toString(36).slice(2, 8)}`;
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /** Catalogue app for a word: exact id, exact name, or a single partial match. */
  function resolveApp(word) {
    const apps = catalog.apps;
    const w = String(word).toLowerCase();
    let hit = apps.find((a) => a.id === w) || apps.find((a) => norm(a.name) === norm(word)) || apps.find((a) => String(a.installId || '').toLowerCase() === w);
    if (hit) return { app: hit };
    const partial = apps.filter((a) => norm(a.name).includes(norm(word)) || a.id.includes(w));
    if (partial.length === 1) return { app: partial[0] };
    return { error: partial.length ? `"${word}" matches several apps: ${partial.slice(0, 6).map((a) => a.id).join(', ')}${partial.length > 6 ? '…' : ''}` : `"${word}" is not in the catalogue. Try: opencrate search ${word}` };
  }
  async function installed() {
    const r = await invoke('installed:scan');
    if (!r?.ok) throw new Error(r?.message || 'Could not list the installed apps.');
    return r.items || [];
  }
  function findInstalled(items, word) {
    const w = String(word).toLowerCase();
    const byPackage = items.find((x) => String(x.id || '').toLowerCase() === w);
    if (byPackage) return byPackage;
    const r = resolveApp(word);
    if (r.app) return items.find((x) => x.catalogId === r.app.id) || null;
    return items.find((x) => norm(x.name) === norm(word)) || null;
  }
  const pinned = (id) => Object.keys(store().pins || {}).some((k) => k.toLowerCase() === String(id).toLowerCase());

  async function install(apps, flags, label = 'OpenCrate command line') {
    const groupId = `cli-${Date.now()}`; let failed = 0; const results = [];
    for (const appItem of apps) {
      if (!appItem.installId && !appItem.packages || appItem.manual) { say(`✗ ${appItem.name}: no one-click package; download it from ${appItem.website}`); failed++; results.push({ id: appItem.id, ok: false, manual: true }); continue; }
      say(`▶ Installing ${appItem.name}…`);
      const r = await invoke('installer:run', { appId: appItem.id, operationId: opId(), silent: true, groupId, groupName: label, ...(flags.version ? { version: String(flags.version) } : {}) });
      say(r?.ok ? `✓ ${appItem.name} installed.` : `✗ ${r?.message || `${appItem.name} failed.`}`);
      if (!r?.ok) failed++;
      results.push({ id: appItem.id, ok: Boolean(r?.ok), message: r?.message || '' });
    }
    return { failed, results };
  }

  const commands = {
    async help() { out(HELP); return 0; },
    async version() { out(json.enabled ? JSON.stringify({ version: appVersion }) + '\n' : `OpenCrate ${appVersion}\n`); return 0; },
    async search({ args }) {
      const q = norm(args.join(' '));
      if (!q) { fail('search needs some words, for example: opencrate search video editor'); return 2; }
      const hits = catalog.apps.filter((a) => norm([a.name, a.id, a.publisher, a.kind, a.description, ...(a.tags || [])].join(' ')).includes(q)).sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 40);
      if (json.enabled) out(`${JSON.stringify(hits.map((a) => ({ id: a.id, name: a.name, kind: a.kind, installable: Boolean((a.installId || a.packages) && !a.manual) })))}\n`);
      else if (!hits.length) say('Nothing found.');
      else for (const a of hits) say(`${a.id.padEnd(28)} ${a.name}${a.manual || (!a.installId && !a.packages) ? '  (publisher download)' : ''}`);
      return 0;
    },
    async info({ args }) {
      const r = resolveApp(args[0] || '');
      if (r.error) { fail(r.error); return 2; }
      const a = r.app;
      if (json.enabled) { out(`${JSON.stringify(a)}\n`); return 0; }
      say(`${a.name} (${a.id}) — ${a.publisher || ''}`); say(a.description || ''); say(`Website: ${a.website}`);
      if (a.installId) say(`Package: ${a.installId}`);
      if (a.notice) say(`Note: ${a.notice}`);
      return 0;
    },
    async list({ flags }) {
      const items = flags.updates ? ((await invoke('updates:scan'))?.items || []) : await installed();
      if (json.enabled) { out(`${JSON.stringify(items.map((x) => ({ id: x.id || null, name: x.name, version: x.version || null, available: x.available || null, catalogId: x.catalogId || null, pinned: x.id ? pinned(x.id) : false })))}\n`); return 0; }
      for (const x of items) say(`${String(x.name || '').slice(0, 40).padEnd(42)} ${String(x.version || '').padEnd(16)}${x.available ? ` → ${x.available}` : ''}${x.id && pinned(x.id) ? '  (pinned)' : ''}`);
      say(`\n${items.length} app(s).`);
      return 0;
    },
    async install({ args, flags }) {
      if (!args.length) { fail('install needs at least one app, for example: opencrate install vlc'); return 2; }
      const apps = []; let bad = 0;
      for (const word of args) { const r = resolveApp(word); if (r.error) { fail(r.error); bad++; } else apps.push(r.app); }
      if (bad && !apps.length) return 2;
      const r = await install(apps, flags);
      if (json.enabled) out(`${JSON.stringify(r.results)}\n`);
      return r.failed || bad ? 1 : 0;
    },
    async apply({ args, flags }) {
      const source = args[0];
      if (!source) { fail('apply needs a Crate file or a collection link, for example: opencrate apply mysetup.crate'); return 2; }
      let opened;
      if (/^(opencrate|https):\/\//i.test(source)) opened = await invoke('collections:import', { link: source });
      else {
        let text; try { const full = path.resolve(source); if (fs.statSync(full).size > 2 * 1024 * 1024) throw new Error('the file is too large'); text = readFile(full, 'utf8'); } catch (e) { fail(`could not read ${source}: ${e.message}`); return 2; }
        const parsed = collections.collectionFromCrateText(text, path.basename(source));
        opened = parsed.ok ? { ok: true, collection: { ...parsed.collection, apps: collections.resolveApps(parsed.collection.apps).apps }, unknown: collections.resolveApps(parsed.collection.apps).unknown } : parsed;
      }
      if (!opened?.ok) { fail(opened?.message || 'could not open it'); return 2; }
      const items = await installed().catch(() => []);
      const have = new Set(items.map((x) => x.catalogId).filter(Boolean));
      const wanted = opened.collection.apps.map((id) => catalog.apps.find((a) => a.id === id)).filter(Boolean);
      const todo = wanted.filter((a) => !have.has(a.id));
      say(`${opened.collection.name}: ${wanted.length} app(s), ${wanted.length - todo.length} already installed${opened.unknown?.length ? `, ${opened.unknown.length} not in this catalogue (${opened.unknown.slice(0, 5).join(', ')})` : ''}.`);
      if (flags['dry-run']) { for (const a of todo) say(`  would install ${a.id}`); if (json.enabled) out(`${JSON.stringify({ install: todo.map((a) => a.id), unknown: opened.unknown || [] })}\n`); return 0; }
      const r = await install(todo, {}, opened.collection.name);
      if (json.enabled) out(`${JSON.stringify(r.results)}\n`);
      return r.failed ? 1 : 0;
    },
    async update({ args, flags }) {
      if (!flags.all && !args.length) { fail('say which apps to update, or use --all'); return 2; }
      const scan = await invoke('updates:scan');
      if (!scan?.ok) { fail(scan?.message || 'could not check for updates'); return 1; }
      let targets = scan.items || [];
      if (!flags.all) {
        targets = args.map((word) => findInstalled(targets, word) || (fail(`no update for "${word}"`), null)).filter(Boolean);
      }
      const skipped = flags['include-pinned'] ? [] : targets.filter((x) => pinned(x.id));
      targets = targets.filter((x) => !skipped.includes(x));
      if (skipped.length) say(`Skipping pinned: ${skipped.map((x) => x.name).join(', ')}`);
      if (!targets.length) { say('Everything is up to date.'); return 0; }
      let failed = 0; const results = [];
      for (const x of targets) {
        say(`▶ Updating ${x.name}${x.available ? ` to ${x.available}` : ''}…`);
        const r = await invoke('package:action', { action: 'update', packageId: x.id, catalogId: x.catalogId || null, operationId: opId(), displayName: x.name });
        say(r?.ok ? `✓ ${x.name} updated.` : `✗ ${x.name}: ${r?.message || 'failed'}`);
        if (!r?.ok) failed++; results.push({ id: x.id, ok: Boolean(r?.ok) });
      }
      if (json.enabled) out(`${JSON.stringify(results)}\n`);
      return failed ? 1 : 0;
    },
    async uninstall({ args }) {
      if (!args.length) { fail('uninstall needs at least one app'); return 2; }
      const items = await installed(); let failed = 0;
      for (const word of args) {
        const x = findInstalled(items, word);
        if (!x?.id) { fail(`"${word}" is not installed (or not managed by ${platform === 'win32' ? 'WinGet' : 'a package manager'})`); failed++; continue; }
        say(`▶ Uninstalling ${x.name}…`);
        const r = await invoke('package:action', { action: 'uninstall', packageId: x.id, catalogId: x.catalogId || null, operationId: opId(), displayName: x.name, publisher: x.publisher || '' });
        say(r?.ok ? `✓ ${x.name} uninstalled.` : `✗ ${x.name}: ${r?.message || 'failed'}`);
        if (!r?.ok) failed++;
      }
      return failed ? 1 : 0;
    },
    async pin({ args }, pinnedState = true) {
      if (!args.length) { fail(`${pinnedState ? 'pin' : 'unpin'} needs an app`); return 2; }
      const items = await installed(); let failed = 0;
      for (const word of args) {
        const x = findInstalled(items, word);
        if (!x?.id) { fail(`"${word}" is not installed`); failed++; continue; }
        const r = await invoke('package:pin', { packageId: x.id, pinned: pinnedState, version: x.version || '', name: x.name });
        say(r?.ok ? `✓ ${r.message}` : `✗ ${r?.message || 'failed'}`); if (!r?.ok) failed++;
      }
      return failed ? 1 : 0;
    },
    async unpin(request) { return commands.pin(request, false); }
  };

  return async function run(request) {
    json.enabled = Boolean(request.flags.json);
    if (request.flags.help) return commands.help();
    try { return await commands[request.command](request); } catch (error) { fail(error.message); return 1; }
  };
}

module.exports = { parseCliArgs, createCli, HELP, COMMANDS };
