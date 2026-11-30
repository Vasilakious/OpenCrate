'use strict';
// OpenCrate 1.6.3 — Linux: where apps come from and what they may do.
//
// * Flatpak permissions, like Flatseal: shows what each Flatpak app may reach (network, files,
//   devices, display) and changes it with `flatpak override --user`. Reset removes OpenCrate's
//   and your own overrides for that app again.
// * Software sources: lists the third-party repositories and PPAs (apt .list and deb822 .sources
//   files, dnf/zypper .repo files, pacman.conf) and flags the ones that are configured twice or
//   no longer answer — the usual reason why "apt update" or "dnf upgrade" fails. A broken source
//   can be switched off (apt: the file is renamed, so it is easy to undo; dnf/zypper: their own
//   "disable" command). Arch repositories are listed only.
// * Snap → Flatpak: on Ubuntu, swaps a Snap app for its Flatpak (Firefox's and Thunderbird's
//   profiles are copied across) and removes the Snap afterwards if you want.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const FLATPAK_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/;
const SNAP_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

// ---------------------------------------------------------------- Flatpak permissions
/** The permissions OpenCrate offers to switch, grouped as Flatseal does. */
const PERMISSIONS = [
  { group: 'Network', key: 'shared', value: 'network', label: 'Internet and local network' },
  { group: 'Network', key: 'shared', value: 'ipc', label: 'Shared memory with other apps (needed by many X11 apps)' },
  { group: 'Display and sound', key: 'sockets', value: 'wayland', label: 'Wayland display' },
  { group: 'Display and sound', key: 'sockets', value: 'x11', label: 'X11 display (can see other X11 windows and keystrokes)' },
  { group: 'Display and sound', key: 'sockets', value: 'fallback-x11', label: 'X11 only when Wayland is not available' },
  { group: 'Display and sound', key: 'sockets', value: 'pulseaudio', label: 'Sound and microphone' },
  { group: 'Devices', key: 'devices', value: 'dri', label: 'Graphics acceleration (GPU)' },
  { group: 'Devices', key: 'devices', value: 'all', label: 'All devices (webcams, game controllers, USB)' },
  { group: 'Devices', key: 'sockets', value: 'cups', label: 'Printers' },
  { group: 'Devices', key: 'sockets', value: 'pcsc', label: 'Smart cards' },
  { group: 'Files', key: 'filesystems', value: 'host', label: 'All your files and the system (host)' },
  { group: 'Files', key: 'filesystems', value: 'home', label: 'Your whole home folder' },
  { group: 'Files', key: 'filesystems', value: 'xdg-documents', label: 'Documents folder' },
  { group: 'Files', key: 'filesystems', value: 'xdg-download', label: 'Downloads folder' },
  { group: 'Files', key: 'filesystems', value: 'xdg-pictures', label: 'Pictures folder' },
  { group: 'Files', key: 'filesystems', value: 'xdg-music', label: 'Music folder' },
  { group: 'Files', key: 'filesystems', value: 'xdg-videos', label: 'Videos folder' },
  { group: 'Files', key: 'filesystems', value: 'xdg-desktop', label: 'Desktop folder' }
];
const FLAG = { shared: ['share', 'unshare'], sockets: ['socket', 'nosocket'], devices: ['device', 'nodevice'], filesystems: ['filesystem', 'nofilesystem'] };

/** Parses `flatpak info --show-permissions` or `flatpak override --show` (keyfile format). */
function parseFlatpakKeyfile(text) {
  const out = { shared: [], sockets: [], devices: [], filesystems: [], features: [] };
  let section = '';
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    const s = /^\[(.+)\]$/.exec(line); if (s) { section = s[1]; continue; }
    if (section !== 'Context') continue;
    const m = /^([a-z]+)=(.*)$/.exec(line); if (!m || !out[m[1]]) continue;
    out[m[1]] = m[2].split(';').map((x) => x.trim()).filter(Boolean);
  }
  return out;
}
/** Filesystem entries can carry ":ro"/":rw"/":create"; "!x" in an override removes x. */
const fsName = (v) => String(v).replace(/:(ro|rw|create)$/, '');
function has(list, value, key) { return list.some((x) => (key === 'filesystems' ? fsName(x) : x) === value); }
function effectivePermissions(base, override) {
  return PERMISSIONS.map((p) => {
    const def = has(base[p.key] || [], p.value, p.key);
    let on = def; let overridden = false;
    if (has(override[p.key] || [], p.value, p.key)) { on = true; overridden = true; }
    if (has(override[p.key] || [], `!${p.value}`, p.key)) { on = false; overridden = true; }
    return { ...p, id: `${p.key}:${p.value}`, default: def, on, overridden };
  });
}
function overrideArgs(appId, id, on) {
  const p = PERMISSIONS.find((x) => `${x.key}:${x.value}` === id);
  if (!p || !FLATPAK_ID.test(appId)) return null;
  const [yes, no] = FLAG[p.key];
  return ['override', '--user', `--${on ? yes : no}=${p.value}`, appId];
}

// ---------------------------------------------------------------- software sources
const stripComment = (l) => l.replace(/\s+#.*$/, '');
/** One-line apt format: "deb [opts] uri suite comp…" (a leading "#" means switched off). */
function parseAptList(text, file) {
  const out = [];
  String(text || '').split('\n').forEach((raw, i) => {
    let line = raw.trim(); let enabled = true;
    if (/^#\s*deb(-src)?\s/.test(line)) { enabled = false; line = line.replace(/^#\s*/, ''); } else if (!line || line.startsWith('#')) return;
    const m = /^(deb|deb-src)\s+(?:\[([^\]]*)\]\s+)?(\S+)\s+(\S+)\s*(.*)$/.exec(stripComment(line));
    if (!m) return;
    out.push({ kind: 'apt', file, line: i + 1, type: m[1], options: m[2] || '', uri: m[3].replace(/\/+$/, ''), suite: m[4], components: m[5].split(/\s+/).filter(Boolean), enabled });
  });
  return out;
}
/** deb822 format (*.sources): stanzas separated by blank lines. */
function parseDeb822(text, file) {
  const out = [];
  const stanzas = String(text || '').split(/\n\s*\n/);
  let lineNo = 1;
  for (const st of stanzas) {
    const fields = {}; let last = null;
    for (const raw of st.split('\n')) {
      if (/^\s*#/.test(raw)) continue;
      const m = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(raw);
      if (m) { last = m[1].toLowerCase(); fields[last] = m[2].trim(); } else if (last && /^\s+\S/.test(raw)) fields[last] += ` ${raw.trim()}`;
    }
    if (fields.uris && fields.suites) {
      const enabled = !/^no$/i.test(fields.enabled || 'yes');
      for (const type of (fields.types || 'deb').split(/\s+/).filter(Boolean)) {
        for (const uri of fields.uris.split(/\s+/).filter(Boolean)) {
          for (const suite of fields.suites.split(/\s+/).filter(Boolean)) out.push({ kind: 'apt', file, line: lineNo, type, options: fields['signed-by'] ? 'signed-by' : '', uri: uri.replace(/\/+$/, ''), suite, components: (fields.components || '').split(/\s+/).filter(Boolean), enabled });
        }
      }
    }
    lineNo += st.split('\n').length + 1;
  }
  return out;
}
/** dnf and zypper .repo files (INI). */
function parseRepoIni(text, file, kind = 'dnf') {
  const out = []; let cur = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const s = /^\[([^\]]+)\]$/.exec(line);
    if (s) { cur = { kind, file, id: s[1], name: s[1], baseurl: [], metalink: '', mirrorlist: '', enabled: true }; out.push(cur); continue; }
    if (!cur) continue;
    const m = /^([A-Za-z_]+)\s*=\s*(.*)$/.exec(line); if (!m) continue;
    const k = m[1].toLowerCase(); const v = m[2].trim();
    if (k === 'name') cur.name = v;
    else if (k === 'baseurl') cur.baseurl = v.split(/[\s,]+/).filter(Boolean);
    else if (k === 'metalink') cur.metalink = v;
    else if (k === 'mirrorlist') cur.mirrorlist = v;
    else if (k === 'enabled') cur.enabled = !/^(0|no|false)$/i.test(v);
  }
  return out;
}
function parsePacmanConf(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const s = /^\s*\[([^\]]+)\]\s*$/.exec(raw);
    if (s && s[1] !== 'options') out.push({ kind: 'pacman', file: '/etc/pacman.conf', id: s[1], name: s[1], enabled: true, listOnly: true });
  }
  return out;
}
const OFFICIAL = [/(^|[/.])(archive|security|ports|[a-z]{2}\.archive)\.ubuntu\.com/i, /(^|[/.])deb\.debian\.org/i, /(^|[/.])security\.debian\.org/i, /(^|[/.])(ftp\.[a-z]{2}\.)?debian\.org\/debian/i, /\/\/mirrors?\./i, /packages\.linuxmint\.com/i, /download\.opensuse\.org\/(distribution|update)\//i, /(^|[/.])fedoraproject\.org/i];
function isOfficial(s) { const u = s.uri || s.baseurl?.[0] || s.metalink || s.mirrorlist || ''; return OFFICIAL.some((re) => re.test(u)) || /^(fedora|updates|updates-testing|fedora-cisco-openh264)(-source|-debuginfo)?$/.test(s.id || ''); }
function sourceLabel(s) {
  if (s.kind === 'apt') {
    const ppa = /ppa\.launchpad(content)?\.net\/([^/]+)\/([^/]+)/.exec(s.uri);
    return ppa ? `PPA: ${ppa[2]}/${ppa[3]}` : `${s.uri.replace(/^https?:\/\//, '')} ${s.suite}`;
  }
  return s.name || s.id;
}
/** Marks entries that are configured more than once (apt warns "configured multiple times"). */
function markDuplicates(sources) {
  const seen = new Map();
  for (const s of sources) {
    if (!s.enabled) continue;
    const keys = s.kind === 'apt' ? s.components.length ? s.components.map((c) => `${s.type}|${s.uri}|${s.suite}|${c}`) : [`${s.type}|${s.uri}|${s.suite}`] : s.baseurl?.length ? s.baseurl.map((u) => `${s.kind}|${u.replace(/\/+$/, '')}`) : [];
    for (const k of keys) {
      if (seen.has(k) && seen.get(k) !== s) { s.duplicateOf = sourceLabel(seen.get(k)); s.duplicateFile = seen.get(k).file; }
      else seen.set(k, s);
    }
  }
  return sources;
}
/** The URL that shows whether a source still works. */
function probeUrl(s, vars = {}) {
  if (s.kind === 'apt') return /^https?:/.test(s.uri) ? (s.suite.endsWith('/') ? `${s.uri}/${s.suite}InRelease` : `${s.uri}/dists/${s.suite}/InRelease`) : null;
  if (s.kind === 'dnf' || s.kind === 'zypper') {
    const u = s.baseurl?.[0]; if (!u || !/^https?:/.test(u)) return null;
    const url = u.replace(/\$releasever/g, vars.releasever || '').replace(/\$basearch/g, vars.basearch || 'x86_64').replace(/\$arch/g, vars.basearch || 'x86_64').replace(/\/+$/, '');
    return /\$/.test(url) ? null : `${url}/repodata/repomd.xml`;
  }
  return null;
}
function headStatus(url, timeout = 10000, redirects = 3) {
  return new Promise((resolve) => {
    let done = false; const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const lib = url.startsWith('https:') ? https : http;
      const req = lib.request(url, { method: 'HEAD', timeout, headers: { 'User-Agent': 'OpenCrate (source check)' } }, (res) => {
        res.resume();
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) { finish(headStatus(new URL(res.headers.location, url).toString(), timeout, redirects - 1)); return; }
        finish({ status: res.statusCode });
      });
      req.on('timeout', () => { req.destroy(); finish({ status: 0, error: 'timeout' }); });
      req.on('error', (/** @type {NodeJS.ErrnoException} */ e) => finish({ status: 0, error: e.code || e.message }));
      req.end();
    } catch (e) { finish({ status: 0, error: e.message }); }
  });
}
/** An apt source whose release name belongs to another release (left over after an upgrade). */
function wrongRelease(s, codename) {
  if (s.kind !== 'apt' || !codename || !/ppa\.launchpad/.test(s.uri)) return false;
  return s.suite.split('-')[0] !== codename;
}

// ---------------------------------------------------------------- Snap → Flatpak
const SNAP_TO_FLATPAK = {
  firefox: 'org.mozilla.firefox', thunderbird: 'org.mozilla.Thunderbird', chromium: 'org.chromium.Chromium', vlc: 'org.videolan.VLC', spotify: 'com.spotify.Client', discord: 'com.discordapp.Discord', 'telegram-desktop': 'org.telegram.desktop', 'obs-studio': 'com.obsproject.Studio', gimp: 'org.gimp.GIMP', inkscape: 'org.inkscape.Inkscape', libreoffice: 'org.libreoffice.LibreOffice', kdenlive: 'org.kde.kdenlive', blender: 'org.blender.Blender', signal: 'org.signal.Signal', 'signal-desktop': 'org.signal.Signal', slack: 'com.slack.Slack', 'zoom-client': 'us.zoom.Zoom', bitwarden: 'com.bitwarden.desktop', 'steam': 'com.valvesoftware.Steam', audacity: 'org.audacityteam.Audacity', krita: 'org.kde.krita', 'onlyoffice-desktopeditors': 'org.onlyoffice.desktopeditors', remmina: 'org.remmina.Remmina', postman: 'com.getpostman.Postman', 'brave': 'com.brave.Browser'
};
/** Profiles that can be copied so the Flatpak opens with your bookmarks and settings. */
const PROFILE_COPY = {
  firefox: { from: ['snap', 'firefox', 'common', '.mozilla'], to: ['.var', 'app', 'org.mozilla.firefox', '.mozilla'] },
  thunderbird: { from: ['snap', 'thunderbird', 'common', '.thunderbird'], to: ['.var', 'app', 'org.mozilla.Thunderbird', '.thunderbird'] }
};
function swapCandidates(installed, catalog) {
  const byId = new Map((catalog?.apps || []).map((a) => [a.id, a]));
  const flatpaks = new Set(installed.filter((x) => String(x.id || '').startsWith('flatpak:')).map((x) => x.flatpakId || String(x.id).split(':')[1]));
  const out = [];
  for (const e of installed) {
    if (!String(e.id || '').startsWith('snap:')) continue;
    const name = e.id.slice(5);
    if (!SNAP_NAME.test(name) || /^(core\d*|snapd|bare|gnome-\d|gtk-common-themes|kde-frameworks|snap-store|firmware-updater|snapd-desktop-integration|mesa-)/.test(name)) continue;
    const app = e.catalogId ? byId.get(e.catalogId) : null;
    const flatpakId = app?.source === 'flatpak' && FLATPAK_ID.test(app.installId || '') ? app.installId : SNAP_TO_FLATPAK[name];
    if (!flatpakId) continue;
    out.push({ snap: name, name: app?.name || e.name, flatpakId, catalogId: app?.id || null, alreadyFlatpak: flatpaks.has(flatpakId), copiesProfile: Boolean(PROFILE_COPY[name]) });
  }
  return out;
}

function createLinuxSources(deps) {
  const { run, runRoot, sys, homePath, logAction, getCatalog, root = '' } = deps;
  const rp = (p) => path.join(root || '/', p);
  const read = (p) => { try { return fs.readFileSync(rp(p), 'utf8'); } catch { return null; } };
  const list = (dir, re) => { try { return fs.readdirSync(rp(dir)).filter((f) => re.test(f)).sort().map((f) => path.posix.join(dir, f)); } catch { return []; } };

  // ---- Flatpak permissions ----
  async function flatpakPermissions(_event, payload = {}) {
    const appId = String(payload?.appId || '');
    if (!FLATPAK_ID.test(appId)) return { ok: false, message: 'Unknown Flatpak app.' };
    if (!sys().tools.flatpak) return { ok: false, message: 'Flatpak is not installed.' };
    const base = await run('flatpak', ['info', '--show-permissions', appId], { timeout: 30000 });
    if (!base.ok) return { ok: false, message: 'Flatpak could not read this app’s permissions.' };
    const over = await run('flatpak', ['override', '--user', '--show', appId], { timeout: 30000 });
    const b = parseFlatpakKeyfile(base.stdout || base.output); const o = parseFlatpakKeyfile(over.ok ? (over.stdout || over.output) : '');
    const extra = (b.filesystems || []).filter((f) => !PERMISSIONS.some((p) => p.key === 'filesystems' && p.value === fsName(f)));
    return { ok: true, appId, permissions: effectivePermissions(b, o), otherFiles: extra, hasOverrides: Object.values(o).some((x) => x.length) };
  }
  async function setFlatpakPermission(_event, payload = {}) {
    const appId = String(payload?.appId || '');
    if (payload?.reset) {
      if (!FLATPAK_ID.test(appId)) return { ok: false, message: 'Unknown Flatpak app.' };
      const r = await run('flatpak', ['override', '--user', '--reset', appId], { timeout: 30000 });
      return r.ok ? { ok: true, message: 'Permissions are back to what the app asks for.' } : { ok: false, message: 'Flatpak did not reset the permissions.' };
    }
    const args = overrideArgs(appId, String(payload?.id || ''), payload?.on === true);
    if (!args) return { ok: false, message: 'Unknown permission.' };
    const r = await run('flatpak', args, { timeout: 30000 });
    return r.ok ? { ok: true, message: 'Saved. Restart the app for the change to take effect.' } : { ok: false, message: 'Flatpak did not accept the change.' };
  }

  // ---- software sources ----
  function readSources() {
    const s = sys(); let out = [];
    if (s.family === 'debian') {
      const main = read('etc/apt/sources.list'); if (main) out.push(...parseAptList(main, '/etc/apt/sources.list'));
      for (const f of list('/etc/apt/sources.list.d', /\.list$/)) out.push(...parseAptList(read(f), f));
      for (const f of list('/etc/apt/sources.list.d', /\.sources$/)) out.push(...parseDeb822(read(f), f));
      for (const f of list('/etc/apt/sources.list.d', /\.opencrate-off$/)) {
        const text = read(f); const parsed = /\.sources\.opencrate-off$/.test(f) ? parseDeb822(text, f) : parseAptList(text, f);
        out.push(...parsed.map((x) => ({ ...x, enabled: false, offByOpenCrate: true })));
      }
    } else if (s.family === 'fedora') {
      for (const f of list('/etc/yum.repos.d', /\.repo$/)) out.push(...parseRepoIni(read(f), f, 'dnf'));
    } else if (s.family === 'suse') {
      for (const f of list('/etc/zypp/repos.d', /\.repo$/)) out.push(...parseRepoIni(read(f), f, 'zypper'));
    } else if (s.family === 'arch') {
      out = parsePacmanConf(read('etc/pacman.conf'));
    }
    return out;
  }
  async function sources(_event, payload = {}) {
    const s = sys();
    if (!['debian', 'fedora', 'suse', 'arch'].includes(s.family)) return { ok: true, supported: false, items: [] };
    const items = markDuplicates(readSources());
    const vars = { releasever: s.version.split('.')[0], basearch: process.arch === 'arm64' ? 'aarch64' : 'x86_64' };
    if (payload?.check !== false) {
      const queue = items.filter((x) => x.enabled && !isOfficial(x));
      const seen = new Map();
      await Promise.all(queue.map(async (x) => {
        const url = probeUrl(x, vars); if (!url) return;
        if (!seen.has(url)) seen.set(url, headStatus(url));
        const r = await seen.get(url);
        x.checked = true; x.status = r.status;
        if (r.status === 404 || r.status === 410) x.broken = 'The repository answers, but has nothing for this release any more.';
        else if (r.status >= 400 && r.status !== 403) x.broken = `The repository answered with an error (HTTP ${r.status}).`;
        else if (r.status === 0) x.broken = r.error === 'timeout' ? 'The repository did not answer in time.' : 'The repository could not be reached (the address may be gone).';
      }));
    }
    for (const x of items) {
      x.official = isOfficial(x); x.label = sourceLabel(x);
      if (wrongRelease(x, s.codename)) x.otherRelease = `Made for ${x.suite.split('-')[0]}, but this is ${s.codename}.`;
      // apt sources are switched per file, so never a file that also holds the distribution's own sources.
      x.canToggle = !x.listOnly && !x.official && (x.kind !== 'apt' || (x.file.startsWith('/etc/apt/sources.list.d/') && items.filter((y) => y.file === x.file).every((y) => !isOfficial(y))));
      if (x.kind === 'apt') x.sharesFile = items.filter((y) => y.file === x.file).length;
    }
    return { ok: true, supported: true, family: s.family, items, problems: items.filter((x) => x.enabled && (x.broken || x.duplicateOf || x.otherRelease)).length };
  }
  async function setSource(_event, payload = {}) {
    const s = sys(); const file = String(payload?.file || ''); const enable = payload?.enabled === true;
    const current = readSources().find((x) => x.file === file && (x.kind === 'apt' || x.id === String(payload?.id || '')));
    if (!current) return { ok: false, message: 'This source is no longer there. Refresh the list.' };
    const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
    let script;
    if (s.family === 'debian') {
      if (!/^\/etc\/apt\/sources\.list\.d\/[A-Za-z0-9_.:+-]+$/.test(file)) return { ok: false, message: 'OpenCrate only switches sources in /etc/apt/sources.list.d. Use Software & Updates for the main list.' };
      if (enable && !file.endsWith('.opencrate-off')) return { ok: true, message: 'Already on.' };
      if (!enable && file.endsWith('.opencrate-off')) return { ok: true, message: 'Already off.' };
      const target = enable ? file.replace(/\.opencrate-off$/, '') : `${file}.opencrate-off`;
      script = `[ -e ${q(target)} ] && { echo "exists"; exit 3; }; mv -- ${q(file)} ${q(target)}`;
    } else if (s.family === 'fedora') {
      const id = String(current.id);
      if (!/^[A-Za-z0-9_.:+-]+$/.test(id)) return { ok: false, message: 'Unknown repository.' };
      script = `if dnf --version 2>/dev/null | grep -q '^dnf5'; then dnf config-manager setopt ${q(`${id}.enabled=${enable ? 1 : 0}`)}; else dnf config-manager ${enable ? '--set-enabled' : '--set-disabled'} ${q(id)}; fi`;
    } else if (s.family === 'suse') {
      const id = String(current.id);
      if (!/^[A-Za-z0-9_.:+-]+$/.test(id)) return { ok: false, message: 'Unknown repository.' };
      script = `zypper --non-interactive modifyrepo ${enable ? '-e' : '-d'} ${q(id)}`;
    } else return { ok: false, message: 'OpenCrate lists these repositories only; edit /etc/pacman.conf to change them.' };
    const r = await runRoot(script, { timeout: 120000 });
    if (r.declined) return { ok: false, declined: true, message: r.message };
    if (!r.ok) return { ok: false, message: /exists/.test(r.output || '') ? 'A file with that name already exists, so nothing was changed.' : 'The change did not go through.' };
    return { ok: true, message: enable ? 'Source switched on. Check for updates again.' : 'Source switched off. Updates from it stop until you switch it on again.' };
  }

  // ---- Snap → Flatpak ----
  function copyDir(from, to) { fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: false, preserveTimestamps: true, filter: (src) => !/\/(lock|\.parentlock|cache2)$/.test(src) }); }
  async function swapSnap(_event, payload = {}) {
    const snap = String(payload?.snap || ''); const flatpakId = String(payload?.flatpakId || '');
    const removeSnap = payload?.removeSnap !== false; const operationId = payload?.operationId || null;
    if (!SNAP_NAME.test(snap) || !FLATPAK_ID.test(flatpakId)) return { ok: false, message: 'Unknown app.' };
    const s = sys(); if (!s.tools.flatpak) return { ok: false, message: 'Flatpak is not installed yet. Add Flatpak and Flathub first (Linux tune-up → Optional settings → Add the Flathub app store).' };
    const say = (text) => logAction(`snap:${snap}`, `${text}\n`);
    say(`▶ Installing ${flatpakId} from Flathub…`);
    await run('flatpak', ['remote-add', '--user', '--if-not-exists', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo'], { timeout: 120000 });
    const inst = await run('flatpak', ['install', '--user', '-y', '--noninteractive', 'flathub', flatpakId], { timeout: 45 * 60 * 1000, downloadIdleTimeout: 10 * 60 * 1000, channel: 'package-action:log', payload: { packageId: `snap:${snap}`, action: 'swap' }, operationId });
    if (!inst.ok) return { ok: false, message: `The Flatpak could not be installed, so the Snap was left as it is. ${inst.message || ''}`.trim(), output: inst.output };
    let copied = false;
    const pc = PROFILE_COPY[snap];
    if (pc) {
      const from = homePath(...pc.from); const to = homePath(...pc.to);
      if (fs.existsSync(from) && !fs.existsSync(to)) {
        try { fs.mkdirSync(path.dirname(to), { recursive: true }); copyDir(from, to); copied = true; say(`✓ Copied your profile to ${to}`); }
        catch (e) { say(`! Your profile could not be copied (${e.message}). It is still in ${from}.`); }
      } else if (fs.existsSync(to)) say('• The Flatpak already has a profile, so OpenCrate left both as they are.');
    }
    let removed = false;
    if (removeSnap) {
      say(`▶ Removing the ${snap} Snap…`);
      const r = await runRoot(`snap remove ${`'${snap}'`}`, { timeout: 10 * 60 * 1000, channel: 'package-action:log', payload: { packageId: `snap:${snap}`, action: 'swap' }, operationId });
      removed = r.ok;
      if (!r.ok) say(r.declined ? '• The Snap was kept (password prompt cancelled).' : '! The Snap could not be removed; you can remove it later from Installed.');
    }
    return { ok: true, copied, removed, message: `${flatpakId} is installed${copied ? ' with your profile' : ''}${removeSnap ? (removed ? ' and the Snap was removed' : '; the Snap is still installed') : '; the Snap is still installed'}.` };
  }

  const handlers = {
    'snap:swap-candidates': (_event, payload = {}) => ({ ok: true, items: sys().tools.snap ? swapCandidates((Array.isArray(payload?.installed) ? payload.installed : []).slice(0, 3000).map((x) => ({ id: String(x?.id || ''), name: String(x?.name || ''), catalogId: x?.catalogId ? String(x.catalogId) : null, flatpakId: x?.flatpakId ? String(x.flatpakId) : null })), getCatalog()) : [] }),
    'flatpak:permissions': flatpakPermissions,
    'flatpak:set-permission': setFlatpakPermission,
    'sources:list': sources,
    'sources:set': setSource,
    'snap:swap': swapSnap
  };
  return { handlers, readSources, sources };
}

module.exports = { createLinuxSources, parseFlatpakKeyfile, effectivePermissions, overrideArgs, parseAptList, parseDeb822, parseRepoIni, parsePacmanConf, markDuplicates, probeUrl, wrongRelease, isOfficial, sourceLabel, swapCandidates, PERMISSIONS, SNAP_TO_FLATPAK };
