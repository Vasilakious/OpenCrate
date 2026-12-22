'use strict';
// OpenCrate for Linux (1.6.0): the Linux implementations of the main-process requests.
// main.js keeps one IPC surface; on Linux, handleIpc() routes the channels listed in
// createLinuxBackend().handlers here instead of to the Windows (WinGet/PowerShell) code.
//
// Design rules
// - Desktop apps come from Flathub as Flatpaks (per-user, no password). Tools, drivers and
//   services come from the distribution's own package manager (apt, dnf, pacman, zypper).
// - Anything that needs root runs through polkit's pkexec as ONE /bin/sh script per action,
//   so the user sees one password prompt. Values inserted into scripts are validated and
//   single-quoted; nothing from the outside is ever evaluated by a shell unquoted.
// - The distribution is detected from /etc/os-release. Options that only exist on some
//   families/distributions/desktops are listed only where they apply; image-based systems
//   (Silverblue, Bazzite, SteamOS…) and unknown families get the Flatpak-only feature set.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createLinuxSystemTools } = require('./linux-system.js');
const { createLinuxInsights } = require('./linux-insights.js');
const { createLinuxVms } = require('./linux-vms.js');
const { createLinuxApps } = require('./linux-apps.js');
const { createLinuxSources } = require('./linux-sources.js');

const HOME = os.homedir();
const FLATHUB_URL = 'https://dl.flathub.org/repo/flathub.flatpakrepo';
const PKG_NAME = /^[A-Za-z0-9][A-Za-z0-9+._-]{0,99}$/;
const FLATPAK_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/;
const cEnv = () => ({ ...process.env, LC_ALL: 'C', LANG: 'C' });

// ---------- small helpers ----------
function sq(value) { return `'${String(value).replace(/\u0000/g, '').replace(/'/g, `'\\''`)}'`; }
function which(command, extraDirs = []) {
  const dirs = [...String(process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(':'), '/usr/sbin', '/sbin', '/usr/local/sbin', ...extraDirs];
  for (const dir of dirs) {
    if (!dir) continue;
    const file = path.join(dir, command);
    try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch { /* not here */ }
  }
  return null;
}
function readText(file, limit = 1024 * 1024) {
  try { const st = fs.statSync(file); if (!st.isFile() || st.size > limit) return null; return fs.readFileSync(file, 'utf8'); } catch { return null; }
}
function parseKeyValue(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v.replace(/\\(["$`\\])/g, '$1');
  }
  return out;
}
function homePath(...parts) { return path.join(HOME, ...parts); }
function insideHome(p) { const r = path.resolve(p); return r.startsWith(HOME + path.sep); }

// ---------- distribution detection ----------
const FAMILY_BY_ID = {
  ubuntu: 'debian', debian: 'debian', linuxmint: 'debian', pop: 'debian', zorin: 'debian', elementary: 'debian', kali: 'debian', neon: 'debian', raspbian: 'debian', mx: 'debian', lmde: 'debian', deepin: 'debian', parrot: 'debian', kubuntu: 'debian', xubuntu: 'debian', lubuntu: 'debian', 'ubuntu-budgie': 'debian', peppermint: 'debian', bodhi: 'debian', tuxedo: 'debian', pureos: 'debian',
  fedora: 'fedora', nobara: 'fedora', ultramarine: 'fedora', rhel: 'fedora', centos: 'fedora', rocky: 'fedora', almalinux: 'fedora', ol: 'fedora',
  arch: 'arch', manjaro: 'arch', endeavouros: 'arch', cachyos: 'arch', garuda: 'arch', artix: 'arch', arcolinux: 'arch', archcraft: 'arch', biglinux: 'arch', rebornos: 'arch', mabox: 'arch',
  'opensuse-tumbleweed': 'suse', 'opensuse-leap': 'suse', 'opensuse-slowroll': 'suse', opensuse: 'suse', sles: 'suse', sled: 'suse', gecko: 'suse'
};
const FAMILY_LABEL = { debian: 'Debian/Ubuntu family (apt)', fedora: 'Fedora family (dnf)', arch: 'Arch family (pacman)', suse: 'openSUSE family (zypper)' };
const PM_BY_FAMILY = { debian: 'apt-get', fedora: 'dnf', arch: 'pacman', suse: 'zypper' };
// Distributions OpenCrate has tuned and tested its Linux tune-up for (everything in the same family also works).
const SUPPORTED_DISTROS = ['Ubuntu', 'Linux Mint', 'Pop!_OS', 'Zorin OS', 'elementary OS', 'Debian', 'Fedora', 'Nobara', 'Arch Linux', 'Manjaro', 'EndeavourOS', 'CachyOS', 'Garuda', 'openSUSE Tumbleweed', 'openSUSE Leap'];

function familyFor(id, idLike) {
  if (FAMILY_BY_ID[id]) return FAMILY_BY_ID[id];
  for (const like of idLike) {
    if (['debian', 'ubuntu'].includes(like)) return 'debian';
    if (['fedora', 'rhel', 'centos'].includes(like)) return 'fedora';
    if (like === 'arch') return 'arch';
    if (['suse', 'opensuse'].includes(like) || like.startsWith('opensuse')) return 'suse';
  }
  return null;
}
function desktopFor(env = process.env) {
  const raw = `${env.XDG_CURRENT_DESKTOP || ''}:${env.XDG_SESSION_DESKTOP || ''}:${env.DESKTOP_SESSION || ''}`.toLowerCase();
  const order = [['kde', 'kde'], ['plasma', 'kde'], ['cinnamon', 'cinnamon'], ['xfce', 'xfce'], ['mate', 'mate'], ['budgie', 'budgie'], ['pantheon', 'pantheon'], ['cosmic', 'cosmic'], ['lxqt', 'lxqt'], ['unity', 'unity'], ['gnome', 'gnome'], ['ubuntu', 'gnome']];
  for (const [needle, value] of order) if (raw.includes(needle)) return value;
  return raw.replace(/:/g, '').trim() ? 'other' : 'unknown';
}
const DESKTOP_LABEL = { gnome: 'GNOME', kde: 'KDE Plasma', cinnamon: 'Cinnamon', xfce: 'Xfce', mate: 'MATE', budgie: 'Budgie', pantheon: 'Pantheon', cosmic: 'COSMIC', lxqt: 'LXQt', unity: 'Unity', other: 'another desktop', unknown: 'an unknown desktop' };

function detectSystem(options = {}) {
  const osRelease = parseKeyValue(readText(options.osReleasePath || '/etc/os-release') || readText('/usr/lib/os-release') || '');
  const id = String(osRelease.ID || 'linux').toLowerCase();
  const idLike = String(osRelease.ID_LIKE || '').toLowerCase().split(/\s+/).filter(Boolean);
  const variant = String(osRelease.VARIANT_ID || '').toLowerCase();
  const family = familyFor(id, idLike);
  const exists = options.exists || ((p) => fs.existsSync(p));
  const find = options.which || which;
  let immutable = null;
  if (exists('/run/ostree-booted')) immutable = 'ostree';
  else if (id === 'steamos') immutable = 'steamos';
  else if (/microos|aeon|kalpa/.test(`${id} ${variant}`)) immutable = 'transactional';
  else if (id === 'nixos') immutable = 'nixos';
  const pmName = family ? PM_BY_FAMILY[family] : null;
  const packageManager = pmName && find(pmName) ? pmName : null;
  const tools = {};
  for (const t of ['flatpak', 'pkexec', 'snap', 'gsettings', 'nmcli', 'powerprofilesctl', 'timeshift', 'snapper', 'gtk-launch', 'gio', 'xdg-open', 'journalctl', 'systemctl', 'checkupdates', 'paccache', 'ufw', 'firewall-cmd', 'kwriteconfig6', 'kreadconfig6', 'kwriteconfig5', 'kreadconfig5', 'plasma-apply-colorscheme', 'pro', 'dnf5', 'apt-cache', 'dpkg-query', 'rpm']) tools[t] = Boolean(find(t));
  const supportLevel = family && packageManager && !immutable ? 'full' : (tools.flatpak ? 'flatpak' : 'none');
  const desktop = desktopFor(options.env || process.env);
  return {
    id, idLike, family, familyLabel: family ? FAMILY_LABEL[family] : null, variant,
    codename: osRelease.VERSION_CODENAME || osRelease.UBUNTU_CODENAME || '',
    name: osRelease.NAME || 'Linux', prettyName: osRelease.PRETTY_NAME || osRelease.NAME || 'Linux', version: osRelease.VERSION_ID || '',
    packageManager, immutable, supportLevel, desktop, desktopLabel: DESKTOP_LABEL[desktop] || desktop,
    sessionType: String((options.env || process.env).XDG_SESSION_TYPE || '').toLowerCase() || null,
    tools, supportedDistros: SUPPORTED_DISTROS
  };
}

function supportSummary(sys) {
  if (sys.supportLevel === 'full') return `${sys.prettyName} · ${sys.desktopLabel}. Apps install from Flathub${sys.tools.flatpak ? '' : ' (Flatpak needs to be added first)'} and from your distribution (${sys.packageManager}).`;
  if (sys.immutable) return `${sys.prettyName} is an image-based system, so OpenCrate installs apps as Flatpaks only and leaves the system image to its own updater. System tweaks for it are not available.`;
  if (sys.supportLevel === 'flatpak') return `Sorry — ${sys.prettyName} is not in OpenCrate's supported list yet, so system tweaks and distribution packages are not available. Flatpak apps from Flathub still work.`;
  return `Sorry — ${sys.prettyName} is not in OpenCrate's supported list yet, and Flatpak is not installed, so OpenCrate cannot install apps here.`;
}

// ---------- .desktop files ----------
function parseDesktopEntry(text) {
  const entry = {}; let inMain = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) { inMain = line === '[Desktop Entry]'; continue; }
    if (!inMain) continue;
    const i = line.indexOf('='); if (i < 1) continue;
    const key = line.slice(0, i).trim(); const value = line.slice(i + 1).trim();
    if (!(key in entry)) entry[key] = value;
  }
  return entry;
}
// First token of Exec (handles quotes and "env VAR=x prog" / flatpak run).
function execProgram(exec) {
  const tokens = []; let cur = ''; let quote = null;
  for (const ch of String(exec || '')) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = ''; } continue; }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  let i = 0;
  if (tokens[i] === 'env') { i++; while (tokens[i] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++; }
  return tokens[i] || '';
}
function programExists(program) {
  if (!program) return false;
  if (program.includes('/')) { try { fs.accessSync(program, fs.constants.X_OK); return true; } catch { return false; } }
  return Boolean(which(program));
}
const DESKTOP_DIRS_SYSTEM = ['/usr/share/applications', '/usr/local/share/applications'];
const DESKTOP_DIR_USER = homePath('.local', 'share', 'applications');
function listDesktopFiles(dir) {
  const out = [];
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.desktop')) continue;
      const file = path.join(dir, name);
      try { const st = fs.lstatSync(file); if (st.isFile()) out.push(file); } catch { /* unreadable */ }
    }
  } catch { /* missing dir */ }
  return out;
}

// ---------- catalogue matching ----------
function normalizeName(value) { return String(value || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }

function createLinuxBackend(ctx) {
  const { runProcess, notifyRenderer, catalog } = ctx;
  let system = null;
  const sys = () => { if (!system) system = detectSystem(); return system; };
  const launchTargets = new Map();
  let lastLeftoverScan = null;

  // ---- process helpers ----
  const run = (cmd, args, opts = {}) => runProcess(cmd, args, { env: cEnv(), ...opts });
  function log(appId, text, channel = 'installer:log') { notifyRenderer(channel, { appId, stream: 'system', text }); }
  async function runRoot(script, opts = {}) {
    if (!sys().tools.pkexec) return { ok: false, message: 'This needs administrator rights, but polkit (pkexec) is not installed. Install the polkit package for your distribution, or run the command yourself with sudo.', code: null, output: '' };
    const full = `export LC_ALL=C LANG=C DEBIAN_FRONTEND=noninteractive PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n${script}`;
    const result = await runProcess('pkexec', ['/bin/sh', '-c', full], { timeout: opts.timeout || 60 * 60 * 1000, channel: opts.channel || null, payload: opts.payload || {}, operationId: opts.operationId || null, maxOutput: opts.maxOutput || 200000, downloadIdleTimeout: opts.idle || 0 });
    if (result.code === 126) return { ...result, ok: false, declined: true, message: 'The password prompt was cancelled, so nothing was changed.' };
    if (result.code === 127 && !/OPENCRATE_STEP/.test(result.output || '')) return { ...result, ok: false, declined: true, message: 'Administrator approval was not granted (polkit refused or no authentication agent is running), so nothing was changed.' };
    return result;
  }
  function stepResults(output) {
    const steps = {};
    for (const m of String(output || '').matchAll(/OPENCRATE_STEP:([A-Za-z0-9_.:-]+):(\d+)/g)) steps[m[1]] = Number(m[2]);
    return steps;
  }

  // ---- native package manager ----
  const pm = {
    available: async (names) => {
      const s = sys(); const ok = []; const missing = [];
      for (const name of names) {
        if (!PKG_NAME.test(name)) { missing.push(name); continue; }
        let r;
        if (s.family === 'debian') { r = await run('apt-cache', ['show', '--no-all-versions', name], { timeout: 60000 }); r.ok = r.ok && /^Package:/m.test(r.output || ''); }
        else if (s.family === 'fedora') r = await run('dnf', ['-q', 'info', name], { timeout: 180000 });
        else if (s.family === 'arch') r = await run('pacman', ['-Si', name], { timeout: 60000 });
        else if (s.family === 'suse') { r = await run('zypper', ['--non-interactive', '--no-refresh', 'info', name], { timeout: 120000 }); r.ok = r.ok && /Information for package/i.test(r.output || '') && !/not found/i.test(r.output || ''); }
        else r = { ok: false };
        (r.ok ? ok : missing).push(name);
      }
      return { ok, missing };
    },
    installScript: (names) => {
      const list = names.map(sq).join(' '); const f = sys().family;
      if (f === 'debian') return `apt-get install -y ${list}`;
      if (f === 'fedora') return `dnf install -y ${list}`;
      if (f === 'arch') return `pacman -S --needed --noconfirm ${list}`;
      if (f === 'suse') return `zypper --non-interactive install --auto-agree-with-licenses ${list}`;
      return 'exit 2';
    },
    // Refuses (exit 3) when removing the package would also remove packages that depend on it.
    removeScript: (name) => {
      const n = sq(name); const f = sys().family;
      if (f === 'debian') return `count=$(apt-get -s remove ${n} 2>/dev/null | grep -c '^Remv '); if [ "$count" -gt 1 ]; then echo "OPENCRATE_DEPENDENTS"; apt-get -s remove ${n} | grep '^Remv ' | cut -d' ' -f2 | head -20; exit 3; fi\napt-get remove -y ${n}`;
      if (f === 'fedora') return `if dnf remove --assumeno ${n} 2>&1 | grep -qi 'removing dependent packages'; then echo "OPENCRATE_DEPENDENTS"; exit 3; fi\ndnf remove -y ${n}`;
      if (f === 'arch') return `pacman -Rs --noconfirm ${n}`;
      if (f === 'suse') return `if zypper --non-interactive remove --dry-run ${n} 2>&1 | grep -Eq 'following [0-9]+ packages are going to be REMOVED'; then echo "OPENCRATE_DEPENDENTS"; exit 3; fi\nzypper --non-interactive remove ${n}`;
      return 'exit 2';
    },
    reinstallScript: (name) => {
      const n = sq(name); const f = sys().family;
      if (f === 'debian') return `apt-get install --reinstall -y ${n}`;
      if (f === 'fedora') return `dnf reinstall -y ${n}`;
      if (f === 'arch') return `pacman -S --noconfirm ${n}`;
      if (f === 'suse') return `zypper --non-interactive install --force ${n}`;
      return 'exit 2';
    },
    systemUpgradeScript: () => {
      const s = sys();
      if (s.family === 'debian') return 'apt-get update && apt-get -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade -y --with-new-pkgs';
      if (s.family === 'fedora') return 'dnf upgrade -y --refresh';
      if (s.family === 'arch') return 'pacman -Syu --noconfirm';
      if (s.family === 'suse') return /tumbleweed|slowroll/.test(s.id) ? 'zypper --non-interactive refresh && zypper --non-interactive dist-upgrade --auto-agree-with-licenses' : 'zypper --non-interactive refresh && zypper --non-interactive update --auto-agree-with-licenses';
      return 'exit 2';
    },
    listUpdates: async () => {
      const s = sys();
      if (s.family === 'debian') {
        const r = await run('apt', ['list', '--upgradable'], { timeout: 120000, maxOutput: 2 * 1024 * 1024 });
        return parseAptUpgradable(r.output);
      }
      if (s.family === 'fedora') {
        const r = await run('dnf', ['check-update', '-q'], { timeout: 300000, maxOutput: 2 * 1024 * 1024 });
        return parseDnfUpdates(r.output);
      }
      if (s.family === 'arch') {
        const r = s.tools.checkupdates ? await run('checkupdates', [], { timeout: 300000, maxOutput: 1024 * 1024 }) : await run('pacman', ['-Qu'], { timeout: 60000, maxOutput: 1024 * 1024 });
        return parsePacmanUpdates(r.output);
      }
      if (s.family === 'suse') {
        const r = await run('zypper', ['--non-interactive', '--no-refresh', 'list-updates'], { timeout: 300000, maxOutput: 1024 * 1024 });
        return parseZypperUpdates(r.output);
      }
      return [];
    },
    owners: async (files) => {
      const s = sys(); const map = new Map();
      if (!files.length) return map;
      if (s.family === 'debian' && s.tools['dpkg-query']) {
        const r = await run('dpkg-query', ['-S', ...files], { timeout: 60000, maxOutput: 2 * 1024 * 1024 });
        for (const line of String(r.stdout || r.output || '').split('\n')) {
          const m = /^([^:]+(?::[a-z0-9]+)?(?:,\s*[^:]+)*):\s(\/.+)$/.exec(line.trim());
          if (!m || line.startsWith('diversion')) continue;
          const pkg = m[1].split(',')[0].trim().replace(/:[a-z0-9]+$/, '');
          map.set(m[2], pkg);
        }
      } else if ((s.family === 'fedora' || s.family === 'suse') && s.tools.rpm) {
        for (const file of files) {
          const r = await run('rpm', ['-qf', '--qf', '%{NAME}\n', file], { timeout: 20000 });
          const name = String(r.stdout || '').trim().split('\n')[0];
          if (r.ok && PKG_NAME.test(name)) map.set(file, name);
        }
      } else if (s.family === 'arch') {
        const r = await run('pacman', ['-Qo', ...files], { timeout: 60000, maxOutput: 2 * 1024 * 1024 });
        for (const line of String(r.stdout || r.output || '').split('\n')) {
          const m = /^(\/.+) is owned by (\S+) \S+$/.exec(line.trim());
          if (m) map.set(m[1], m[2]);
        }
      }
      return map;
    },
    versions: async (names) => {
      const s = sys(); const map = new Map(); const list = names.filter((n) => PKG_NAME.test(n));
      if (!list.length) return map;
      if (s.family === 'debian') {
        const r = await run('dpkg-query', ['-W', '-f=${Package}\t${Version}\n', ...list], { timeout: 60000, maxOutput: 1024 * 1024 });
        for (const line of String(r.stdout || '').split('\n')) { const [n, v] = line.split('\t'); if (n && v) map.set(n, v); }
      } else if (s.family === 'fedora' || s.family === 'suse') {
        const r = await run('rpm', ['-q', '--qf', '%{NAME}\t%{VERSION}-%{RELEASE}\n', ...list], { timeout: 60000, maxOutput: 1024 * 1024 });
        for (const line of String(r.stdout || '').split('\n')) { const [n, v] = line.split('\t'); if (n && v) map.set(n, v); }
      } else if (s.family === 'arch') {
        const r = await run('pacman', ['-Q', ...list], { timeout: 60000, maxOutput: 1024 * 1024 });
        for (const line of String(r.stdout || '').split('\n')) { const [n, v] = line.trim().split(/\s+/); if (n && v) map.set(n, v); }
      }
      return map;
    },
    installed: async (name) => (await pm.versions([name])).has(name)
  };

  // ---- Flatpak ----
  const flatpak = {
    present: () => sys().tools.flatpak,
    ensureFlathub: async (appId) => {
      const r = await run('flatpak', ['remote-add', '--user', '--if-not-exists', 'flathub', FLATHUB_URL], { timeout: 120000, channel: appId ? 'installer:log' : null, payload: appId ? { appId } : {} });
      return r;
    },
    list: async () => {
      const r = await run('flatpak', ['list', '--app', '--columns=application,name,version,installation,origin'], { timeout: 60000, maxOutput: 1024 * 1024 });
      if (!r.ok) return [];
      return String(r.stdout || '').split('\n').map((l) => l.split('\t')).filter((c) => c.length >= 4 && FLATPAK_ID.test(c[0]))
        .map(([application, name, version, installation, origin]) => ({ application, name: name || application, version: version || '', installation: installation === 'system' ? 'system' : 'user', origin: origin || 'flathub' }));
    },
    updates: async () => {
      const out = [];
      for (const scope of ['user', 'system']) {
        const r = await run('flatpak', ['remote-ls', `--${scope}`, '--updates', '--app', '--columns=application,version,name'], { timeout: 180000, maxOutput: 1024 * 1024 });
        if (!r.ok) continue;
        for (const line of String(r.stdout || '').split('\n')) {
          const [application, version, name] = line.split('\t');
          if (FLATPAK_ID.test(application || '')) out.push({ application, version: version || '', name: name || application, installation: scope });
        }
      }
      return out;
    }
  };

  // ---- snaps ----
  async function snapApps() {
    if (!sys().tools.snap) return [];
    const r = await run('snap', ['list'], { timeout: 60000, maxOutput: 512 * 1024 });
    if (!r.ok) return [];
    const withDesktop = new Set();
    try { for (const f of fs.readdirSync('/var/lib/snapd/desktop/applications')) { const m = /^([a-z0-9-]+)_/.exec(f); if (m) withDesktop.add(m[1]); } } catch { /* none */ }
    return String(r.stdout || '').split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 3 && withDesktop.has(c[0]))
      .map(([name, version, , , publisher]) => ({ name, version, publisher: String(publisher || '').replace(/[*✓✪]/g, '') }));
  }

  // ---- catalogue lookup ----
  // Lookup tables over the catalogue; rebuilt when a signed catalogue update replaces it.
  let appsById, byFlatpak, byPackage, byName;
  function indexCatalog() {
    appsById = new Map(catalog.apps.map((a) => [a.id, a]));
    byFlatpak = new Map(catalog.apps.filter((a) => a.installId).map((a) => [a.installId.toLowerCase(), a]));
    byPackage = new Map();
    for (const a of catalog.apps) for (const list of Object.values(a.packages || {})) for (const p of String(list).split(/\s+/)) if (p && !byPackage.has(p)) byPackage.set(p, a);
    byName = new Map(catalog.apps.map((a) => [normalizeName(a.name), a]));
  }
  indexCatalog();
  /** @param {{ flatpakId?: string, pkg?: string, name?: string }} hint */
  function catalogFor({ flatpakId, pkg, name }) {
    return (flatpakId && byFlatpak.get(flatpakId.toLowerCase())) || (pkg && byPackage.get(pkg)) || byName.get(normalizeName(name)) || null;
  }

  // ---- inventory ----
  async function scanInstalled() {
    const s = sys(); const items = []; launchTargets.clear();
    let n = 0; const launchKey = (target) => { const key = `L${++n}`; launchTargets.set(key, target); return key; };
    // Flatpak apps
    if (flatpak.present()) {
      for (const f of await flatpak.list()) {
        const cat = catalogFor({ flatpakId: f.application, name: f.name });
        items.push({ name: f.name, version: f.version || 'Unknown', publisher: '', id: `flatpak:${f.application}:${f.installation}`, source: f.installation === 'system' ? 'Flatpak (system)' : 'Flatpak', catalogId: cat?.id || null, catalogName: cat?.name || null, launchKey: launchKey({ kind: 'flatpak', id: f.application, name: f.name }), launchName: f.name, flatpakId: f.application });
      }
    }
    // Snap apps (Ubuntu)
    for (const snap of await snapApps()) {
      const cat = catalogFor({ name: snap.name });
      items.push({ name: snap.name, version: snap.version, publisher: snap.publisher, id: `snap:${snap.name}`, source: 'Snap', catalogId: cat?.id || null, catalogName: cat?.name || null, launchKey: launchKey({ kind: 'command', command: 'snap', args: ['run', snap.name], name: snap.name }), launchName: snap.name });
    }
    // Desktop applications from the distribution, and user launchers.
    const systemFiles = DESKTOP_DIRS_SYSTEM.flatMap(listDesktopFiles);
    const owners = s.supportLevel === 'full' ? await pm.owners(systemFiles) : new Map();
    const byPkg = new Map();
    for (const file of systemFiles) {
      const entry = parseDesktopEntry(readText(file));
      if (entry.Type !== 'Application' || entry.NoDisplay === 'true' || entry.Hidden === 'true' || !entry.Name) continue;
      const pkg = owners.get(file);
      if (!pkg) continue;
      if (!byPkg.has(pkg)) byPkg.set(pkg, { file, entry });
    }
    const versions = await pm.versions([...byPkg.keys()]);
    for (const [pkg, { file, entry }] of byPkg) {
      const cat = catalogFor({ pkg, name: entry.Name });
      items.push({ name: entry.Name, version: versions.get(pkg) || 'Unknown', publisher: '', id: `pkg:${pkg}`, source: `${s.packageManager || 'System'} package`, catalogId: cat?.id || null, catalogName: cat?.name || null, launchKey: launchKey({ kind: 'desktop', file, name: entry.Name }), launchName: entry.Name, packageName: pkg, desktopId: path.basename(file) });
    }
    for (const file of listDesktopFiles(DESKTOP_DIR_USER)) {
      const entry = parseDesktopEntry(readText(file));
      if (entry.Type !== 'Application' || entry.NoDisplay === 'true' || !entry.Name) continue;
      if (/flatpak run|snap run/.test(entry.Exec || '')) continue;
      if (entry['X-OpenCrate-Managed'] === 'true') continue; // OpenCrate's own menu entry (Settings → Shortcuts)
      const program = execProgram(entry.TryExec || entry.Exec);
      const broken = Boolean(program) && !programExists(program);
      const ignored = broken && Array.isArray(ctx.getStore().brokenIgnored) && ctx.getStore().brokenIgnored.includes(file);
      const cat = catalogFor({ name: entry.Name });
      items.push({ name: entry.Name, version: 'Unknown', publisher: '', id: null, source: 'Your launcher', registryPath: file, canUninstall: true, catalogId: cat?.id || null, catalogName: cat?.name || null, installLocation: program.includes('/') ? path.dirname(program) : '', broken: broken && !ignored, brokenIgnored: ignored, brokenReason: broken ? `The program it starts (${program}) no longer exists.` : '', launchKey: broken ? null : launchKey({ kind: 'desktop', file, name: entry.Name }), launchName: entry.Name, appImage: /\.appimage$/i.test(program) ? program : null, desktopId: path.basename(file) });
    }
    // One card per catalogue app: prefer the managed entry.
    const seen = new Set();
    const out = items.filter((x) => { const key = x.id || x.registryPath; if (seen.has(key)) return false; seen.add(key); return true; }).sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, items: out, message: `${out.length} installed application(s) found (Flatpak${s.tools.snap ? ', Snap' : ''}${s.supportLevel === 'full' ? `, ${s.packageManager}` : ''} and your own launchers).`, platform: 'linux' };
  }
  async function scanUpdates() {
    const s = sys(); const items = [];
    if (flatpak.present()) {
      const installed = new Map((await flatpak.list()).map((f) => [`${f.application}:${f.installation}`, f]));
      for (const u of await flatpak.updates()) {
        const cur = installed.get(`${u.application}:${u.installation}`);
        const cat = catalogFor({ flatpakId: u.application, name: u.name });
        items.push({ name: cur?.name || u.name, id: `flatpak:${u.application}:${u.installation}`, version: cur?.version || '', available: u.version || 'newer build', source: 'Flatpak', catalogId: cat?.id || null });
      }
    }
    if (s.tools.snap) {
      const r = await run('snap', ['refresh', '--list'], { timeout: 120000 });
      for (const line of String(r.stdout || '').split('\n').slice(1)) {
        const [name, version] = line.trim().split(/\s+/);
        if (name && PKG_NAME.test(name)) items.push({ name, id: `snap:${name}`, version: '', available: version || 'newer', source: 'Snap', catalogId: catalogFor({ name })?.id || null });
      }
    }
    let systemCount = 0;
    if (s.supportLevel === 'full') {
      const updates = await pm.listUpdates();
      systemCount = updates.length;
      if (updates.length) items.push({ name: `System packages (${updates.length})`, id: 'system:upgrade', version: '', available: `${updates.length} update${updates.length === 1 ? '' : 's'}`, source: s.packageManager, systemUpgrade: true, packages: updates.slice(0, 400) });
    }
    return { ok: true, items, systemCount, message: `${items.length} update(s) available.${s.family === 'debian' ? ' Package lists are as fresh as your last "apt update"; updating the system refreshes them first.' : ''}`, platform: 'linux' };
  }

  // ---- package actions ----
  function parsePackageId(id) {
    const value = String(id || '');
    let m = /^flatpak:([A-Za-z0-9._-]+):(user|system)$/.exec(value);
    if (m && FLATPAK_ID.test(m[1])) return { kind: 'flatpak', app: m[1], scope: m[2] };
    m = /^pkg:([A-Za-z0-9+._-]+)$/.exec(value); if (m && PKG_NAME.test(m[1])) return { kind: 'pkg', name: m[1] };
    m = /^snap:([a-z0-9-]+)$/.exec(value); if (m) return { kind: 'snap', name: m[1] };
    if (value === 'system:upgrade') return { kind: 'system' };
    return null;
  }
  async function packageAction(action, packageId, context = {}, operationId = null) {
    const ref = parsePackageId(packageId);
    if (!ref) return { ok: false, message: 'Unknown package reference. Scan installed apps again.' };
    const channel = 'package-action:log'; const payload = { packageId, action };
    const s = sys();
    if (ref.kind === 'flatpak') {
      const scope = `--${ref.scope}`;
      const args = action === 'update' ? ['update', scope, '-y', '--noninteractive', ref.app]
        : action === 'uninstall' ? ['uninstall', scope, '-y', '--noninteractive', ref.app]
          : ['install', scope, '--reinstall', '-y', '--noninteractive', 'flathub', ref.app];
      const r = await run('flatpak', args, { timeout: 45 * 60 * 1000, channel, payload, operationId, downloadIdleTimeout: 10 * 60 * 1000 });
      return { ...r, message: r.ok ? `${ref.app}: ${action === 'update' ? 'updated' : action === 'uninstall' ? 'removed' : 'reinstalled'}.` : `Flatpak could not ${action === 'repair' ? 'reinstall' : action} ${ref.app}. ${lastLine(r)}` };
    }
    if (ref.kind === 'snap') {
      const script = action === 'update' ? `snap refresh ${sq(ref.name)}` : action === 'uninstall' ? `snap remove ${sq(ref.name)}` : `snap refresh ${sq(ref.name)}`;
      const r = await runRoot(script, { channel, payload, operationId });
      return { ...r, message: r.ok ? `${ref.name}: done.` : (r.message || `Snap could not ${action} ${ref.name}. ${lastLine(r)}`) };
    }
    if (s.supportLevel !== 'full') return { ok: false, message: unsupportedMessage() };
    if (ref.kind === 'system') {
      if (action !== 'update') return { ok: false, message: 'Only "update" applies to system packages.' };
      const r = await runRoot(pm.systemUpgradeScript(), { channel, payload, operationId, idle: 20 * 60 * 1000 });
      return { ...r, message: r.ok ? 'System packages updated. Restart if the kernel or graphics driver was updated.' : (r.message || `The system update did not finish. ${lastLine(r)}`) };
    }
    if (ref.name === 'opencrate') return { ok: false, message: 'Use Settings → Maintenance to update or remove OpenCrate itself.' };
    let script;
    if (action === 'uninstall') script = pm.removeScript(ref.name);
    else if (action === 'repair') script = pm.reinstallScript(ref.name);
    else if (s.family === 'arch') return { ok: false, archFullUpgrade: true, message: 'Arch-based systems update all packages together (partial upgrades can break the system). Use "System packages" in Updates instead.' };
    else script = s.family === 'debian' ? `apt-get install --only-upgrade -y ${sq(ref.name)}` : s.family === 'fedora' ? `dnf upgrade -y ${sq(ref.name)}` : `zypper --non-interactive update ${sq(ref.name)}`;
    const r = await runRoot(script, { channel, payload, operationId });
    if (r.code === 3 && /OPENCRATE_DEPENDENTS/.test(r.output || '')) return { ...r, ok: false, message: `Removing ${ref.name} would also remove other packages that depend on it (for example parts of your desktop). OpenCrate stopped to keep your system working; use your package manager if you are sure.` };
    return { ...r, message: r.ok ? `${ref.name}: ${action === 'uninstall' ? 'removed' : action === 'repair' ? 'reinstalled' : 'updated'}.` : (r.message || `${s.packageManager} could not ${action} ${ref.name}. ${lastLine(r)}`) };
  }
  function lastLine(r) { return String(r.stderr || r.output || '').trim().split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 300) || ''; }
  function unsupportedMessage() { return supportSummary(sys()); }

  // ---- installer:run ----
  async function installApp(_event, payload = {}) {
    const item = appsById.get(payload.appId);
    const s = sys();
    if (!item) return { ok: false, message: 'Unknown catalogue entry.' };
    const operationId = payload.operationId || null;
    const groupId = ctx.validGroupId(payload.groupId) ? payload.groupId : ctx.randomUUID();
    const groupName = String(payload.groupName || 'OpenCrate installs').trim().slice(0, 80) || 'OpenCrate installs';
    const nativeList = item.packages && s.family ? String(item.packages[s.family] || '').split(/\s+/).filter(Boolean) : [];
    const useFlatpak = item.installId && s.tools.flatpak;
    if (!useFlatpak && !(nativeList.length && s.supportLevel === 'full')) {
      const why = item.installId && !s.tools.flatpak ? 'Flatpak is not installed. Open Linux tune-up → Optional settings → "Add the Flathub app store" to set it up, then try again.'
        : item.packages ? (s.supportLevel === 'full' ? `${item.name} is not packaged for ${s.familyLabel}.` : unsupportedMessage())
          : 'This item is a publisher download. Open its website instead.';
      return { ok: false, unavailable: true, message: `${item.name}: ${why}`, publisherUrl: item.website };
    }
    let result; let packageId; let source; let version = null;
    if (useFlatpak) {
      log(item.id, `\nInstalling ${item.installId} from Flathub for your user account (no password needed)…\n`);
      const remote = await flatpak.ensureFlathub(item.id);
      if (!remote.ok) return { ok: false, message: `${item.name}: Flathub could not be added. ${lastLine(remote)}`, output: remote.output, publisherUrl: item.website };
      result = await run('flatpak', ['install', '--user', '-y', '--noninteractive', 'flathub', item.installId], { timeout: 45 * 60 * 1000, downloadIdleTimeout: 10 * 60 * 1000, channel: 'installer:log', payload: { appId: item.id }, operationId });
      packageId = `flatpak:${item.installId}:user`; source = 'flatpak';
      if (result.ok) { const f = (await flatpak.list()).find((x) => x.application === item.installId); version = f?.version || null; if (f) packageId = `flatpak:${item.installId}:${f.installation}`; }
    } else {
      const { ok: names, missing } = await pm.available(nativeList);
      if (!names.length) return { ok: false, unavailable: true, message: `${item.name}: the package${nativeList.length > 1 ? 's' : ''} ${nativeList.join(', ')} ${nativeList.length > 1 ? 'are' : 'is'} not in your distribution's repositories.${s.family === 'debian' ? ' If you just installed the system, refresh package lists with a system update first.' : ''}`, publisherUrl: item.website };
      if (missing.length) log(item.id, `\nSkipping ${missing.join(', ')} (not in your repositories).\n`);
      log(item.id, `\nInstalling ${names.join(', ')} with ${s.packageManager}. Your password is needed once.\n`);
      result = await runRoot(pm.installScript(names), { channel: 'installer:log', payload: { appId: item.id }, operationId, idle: 15 * 60 * 1000 });
      packageId = `pkg:${names[0]}`; source = s.packageManager;
      if (result.ok) version = (await pm.versions([names[0]])).get(names[0]) || null;
    }
    ctx.recordInstallation({ groupId, groupName, item: { ...item, installId: packageId }, installPath: null, result, installedVersion: version, source });
    return { ok: result.ok, cancelled: result.cancelled, code: result.code, declined: result.declined, message: result.ok ? `${item.name} installation finished.` : `${item.name}: ${result.message && !/exited with code/i.test(result.message) ? result.message : `installation failed. ${lastLine(result)}`}`, output: result.output, publisherUrl: item.website, groupId };
  }

  // ---- user launchers (the Linux "registry" entries) ----
  function validLauncher(file) {
    const r = path.resolve(String(file || ''));
    return r.startsWith(DESKTOP_DIR_USER + path.sep) && r.endsWith('.desktop') && fs.existsSync(r) ? r : null;
  }
  async function removeLauncher(_event, payload = {}) {
    const file = validLauncher(payload.registryPath);
    if (!file) return { ok: false, message: 'This launcher is no longer there. Scan installed apps again.' };
    const entry = parseDesktopEntry(readText(file));
    const program = execProgram(entry.TryExec || entry.Exec);
    const trashed = [];
    try { await ctx.shell.trashItem(file); trashed.push(file); } catch (error) { return { ok: false, message: `Could not move the launcher to the Trash: ${error.message}` }; }
    // A launcher for an AppImage in your home folder: the AppImage is the app, so it goes too.
    if (/\.appimage$/i.test(program) && insideHome(program) && fs.existsSync(program)) { try { await ctx.shell.trashItem(program); trashed.push(program); } catch { /* keep the launcher removal */ } }
    ctx.bumpInventory();
    return { ok: true, message: `${entry.Name || 'The app'} was moved to the Trash${trashed.length > 1 ? ' (launcher and AppImage)' : ''}. Restore it from the Trash if you change your mind.`, trashed };
  }
  async function launch(_event, payload = {}) {
    const target = launchTargets.get(String(payload?.launchKey || ''));
    if (!target) return { ok: false, message: 'OpenCrate could not find how to start this app. Scan installed apps again.' };
    let cmd; let args;
    if (target.kind === 'flatpak') { cmd = 'flatpak'; args = ['run', target.id]; }
    else if (target.kind === 'command') { cmd = target.command; args = target.args; }
    else if (sys().tools['gtk-launch']) { cmd = 'gtk-launch'; args = [path.basename(target.file, '.desktop')]; }
    else if (sys().tools.gio) { cmd = 'gio'; args = ['launch', target.file]; }
    else return { ok: false, message: 'Neither gtk-launch nor gio is available to start apps.' };
    try { const child = spawn(cmd, args, { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref(); return { ok: true, message: `Starting ${target.name}…` }; }
    catch (error) { return { ok: false, message: `Could not start ${target.name}: ${error.message}` }; }
  }

  // ---- leftovers ----
  const LEFTOVER_ROOTS = [['.config', 'Settings (~/.config)'], ['.local/share', 'App data (~/.local/share)'], ['.cache', 'Cache (~/.cache)'], ['.local/state', 'State (~/.local/state)']];
  const LEFTOVER_PROTECTED = new Set(['autostart', 'gtk-3.0', 'gtk-4.0', 'fontconfig', 'pulse', 'dconf', 'systemd', 'applications', 'icons', 'fonts', 'mime', 'trash', 'keyrings', 'flatpak', 'gnome-shell', 'kde', 'menus', 'user-dirs.dirs', 'opencrate', 'thumbnails', 'recently-used.xbel', 'nautilus', 'evolution', 'containers', 'kwalletd', 'plasma', 'xdg-desktop-portal']);
  function dirSize(dir, limit = 50000) {
    let bytes = 0; let files = 0; const stack = [dir];
    while (stack.length && files < limit) {
      const cur = stack.pop(); let entries;
      try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        const p = path.join(cur, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) stack.push(p);
        else if (e.isFile()) { try { bytes += fs.lstatSync(p).size; files++; } catch { /* vanished */ } }
      }
    }
    return { bytes, files };
  }
  async function leftoversScan(_event, payload = {}) {
    const input = ctx.isPlainObject(payload) ? payload : {};
    const name = String(input.name || '').slice(0, 120); const ref = parsePackageId(input.packageId);
    const variants = new Set();
    const add = (v) => { const x = String(v || '').trim(); if (x.length >= 3 && !LEFTOVER_PROTECTED.has(x.toLowerCase())) variants.add(x.toLowerCase()); };
    add(name); add(name.replace(/\s+/g, '')); add(name.replace(/\s+/g, '-')); add(name.split(/\s+/)[0].length >= 4 ? name.split(/\s+/)[0] : '');
    if (ref?.kind === 'pkg' || ref?.kind === 'snap') add(ref.name);
    if (ref?.kind === 'flatpak') { add(ref.app.split('.').pop()); }
    if (!variants.size && !ref) return { ok: false, message: 'OpenCrate cannot look for leftovers of this app safely — its name is too short or too generic.' };
    // Still installed?
    if (ref?.kind === 'flatpak' && (await flatpak.list()).some((f) => f.application === ref.app)) return { ok: false, stillInstalled: true, message: `${name || ref.app} is still installed, so OpenCrate will not look for leftovers. Uninstall it first.` };
    if (ref?.kind === 'pkg' && sys().supportLevel === 'full' && await pm.installed(ref.name)) return { ok: false, stillInstalled: true, message: `${name || ref.name} is still installed, so OpenCrate will not look for leftovers. Uninstall it first.` };
    const items = [];
    if (ref?.kind === 'flatpak') {
      const dir = homePath('.var', 'app', ref.app);
      if (fs.existsSync(dir)) { const size = dirSize(dir); items.push({ id: `lo${items.length}`, kind: 'folder', path: dir, where: 'Flatpak app data (~/.var/app)', admin: false, ...size }); }
    }
    for (const [rel, where] of LEFTOVER_ROOTS) {
      const root = homePath(...rel.split('/'));
      let entries = []; try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (!e.isDirectory() || e.isSymbolicLink()) continue;
        if (!variants.has(e.name.toLowerCase())) continue;
        const p = path.join(root, e.name); const size = dirSize(p);
        items.push({ id: `lo${items.length}`, kind: 'folder', path: p, where, admin: false, ...size });
      }
    }
    lastLeftoverScan = { token: Math.random().toString(36).slice(2) + Date.now().toString(36), app: name || ref?.app || ref?.name, items };
    return { ok: true, token: lastLeftoverScan.token, app: lastLeftoverScan.app, items, names: [...variants] };
  }
  // Several apps at once (bulk uninstall): one combined list, one token.
  async function leftoversScanMany(_event, payload = {}) {
    const apps = (Array.isArray(payload?.apps) ? payload.apps : []).slice(0, 50);
    const items = []; const seen = new Set(); const skipped = [];
    for (const info of apps) {
      const r = await leftoversScan(null, info);
      if (!r.ok) { skipped.push({ name: info?.name || '', message: r.message }); continue; }
      for (const x of r.items) { if (seen.has(x.path)) continue; seen.add(x.path); items.push({ ...x, id: `lo${items.length}`, app: r.app }); }
    }
    lastLeftoverScan = { token: Math.random().toString(36).slice(2) + Date.now().toString(36), app: `${apps.length} apps`, items };
    return { ok: true, token: lastLeftoverScan.token, app: lastLeftoverScan.app, items, skipped };
  }
  async function leftoversRemove(_event, payload = {}) {
    const input = ctx.isPlainObject(payload) ? payload : {};
    if (!lastLeftoverScan || input.token !== lastLeftoverScan.token) return { ok: false, message: 'Scan again before removing leftovers.' };
    const wanted = new Set(Array.isArray(input.ids) ? input.ids.map(String) : []);
    const chosen = lastLeftoverScan.items.filter((x) => wanted.has(x.id));
    if (!chosen.length) return { ok: false, message: 'Nothing was selected.' };
    const results = [];
    for (const x of chosen) {
      if (!insideHome(x.path)) { results.push({ id: x.id, ok: false, message: 'Outside your home folder; refused.' }); continue; }
      try { await ctx.shell.trashItem(x.path); results.push({ id: x.id, ok: true }); } catch (error) { results.push({ id: x.id, ok: false, message: error.message }); }
    }
    const removed = results.filter((r) => r.ok).length;
    lastLeftoverScan.items = lastLeftoverScan.items.filter((x) => !results.some((r) => r.ok && r.id === x.id));
    return { ok: removed > 0, removed, failed: results.length - removed, results, backups: [], message: removed ? `Moved ${removed} leftover folder(s) to the Trash. Restore them from the Trash if something was still needed.` : 'No leftovers could be removed.' };
  }

  // ---- cleanup ----
  const userTrash = homePath('.local', 'share', 'Trash');
  function cleanupTargets() {
    const s = sys(); const t = [];
    t.push({ id: 'thumbnails', label: 'Thumbnail cache', description: 'Preview images your file manager saved for photos and videos (~/.cache/thumbnails). They are recreated when needed.', kind: 'files', elevated: false, risk: 'Low', benefit: 'Frees space, rebuilt on demand', auto: true, dirs: [homePath('.cache', 'thumbnails')] });
    t.push({ id: 'user-cache', label: 'Application caches (~/.cache)', description: 'Caches apps keep in your home folder: browser caches, package downloads, compiled shaders and more. Apps rebuild them, so the first start afterwards can be a little slower. Files changed in the last hour are skipped.', kind: 'files', elevated: false, risk: 'Low', benefit: 'Often frees several GB', auto: true, dirs: [homePath('.cache')], exclude: ['thumbnails', 'opencrate', 'OpenCrate'], minAgeMinutes: 60 });
    t.push({ id: 'trash', label: 'Trash', description: 'Permanently delete everything currently in your Trash.', kind: 'files', elevated: false, risk: 'High', caution: 'Permanent: emptied files cannot be restored. Check the Trash first.', benefit: 'Frees deleted-file space', auto: false, dirs: [path.join(userTrash, 'files'), path.join(userTrash, 'info'), path.join(userTrash, 'expunged')] });
    if (s.tools.flatpak) t.push({ id: 'flatpak-unused', label: 'Unused Flatpak runtimes', description: 'Runtimes and extensions that no installed Flatpak app uses any more. Removing them is safe; they are downloaded again if an app needs them. System-wide runtimes may ask for your password.', kind: 'action', elevated: false, risk: 'Low', benefit: 'Often frees 1–5 GB', auto: false });
    if (s.supportLevel === 'full') {
      const cacheDir = { debian: '/var/cache/apt/archives', fedora: fs.existsSync('/var/cache/libdnf5') ? '/var/cache/libdnf5' : '/var/cache/dnf', arch: '/var/cache/pacman/pkg', suse: '/var/cache/zypp/packages' }[s.family];
      t.push({ id: 'package-cache', label: `Package download cache (${s.packageManager})`, description: `Installer packages ${s.packageManager} downloaded for past installs and updates (${cacheDir}).${s.family === 'arch' ? ' Keeps the most recent version of each installed package so you can still downgrade.' : ''} Needs your password.`, kind: 'files', elevated: true, risk: 'Low', benefit: 'Frees space used by old downloads', auto: false, dirs: [cacheDir] });
      if (s.family !== 'suse') t.push({ id: 'orphans', label: 'Unneeded packages', description: 'Packages that were installed only as dependencies of software you have since removed. Your package manager decides what is unneeded. Needs your password.', kind: 'action', elevated: true, risk: 'Medium', caution: 'Review the list first: a package you still use can occasionally be marked as unneeded.', benefit: 'Removes leftover libraries', auto: false });
    }
    if (fs.existsSync('/var/log/journal')) t.push({ id: 'journal', label: 'System logs older than 2 weeks', description: 'Old systemd journal logs (/var/log/journal). The last two weeks are kept for troubleshooting. Needs your password.', kind: 'files', elevated: true, risk: 'Low', benefit: 'Logs can grow to several GB', auto: false, dirs: ['/var/log/journal'] });
    if (fs.existsSync('/var/lib/systemd/coredump')) t.push({ id: 'coredumps', label: 'Crash dumps', description: 'Memory dumps saved when programs crashed (/var/lib/systemd/coredump). Only useful for developers debugging a crash. Needs your password.', kind: 'files', elevated: true, risk: 'Low', benefit: 'Each dump can be large', auto: false, dirs: ['/var/lib/systemd/coredump'] });
    if (s.tools.snap && fs.existsSync('/var/lib/snapd/snaps')) t.push({ id: 'snap-revisions', label: 'Old Snap versions', description: 'Disabled older revisions Snap keeps after updates (Ubuntu). Current versions are untouched. Needs your password.', kind: 'files', elevated: true, risk: 'Low', benefit: 'Each old revision is a full copy', auto: false });
    return t;
  }
  function measureTarget(target) {
    if (target.id === 'snap-revisions') {
      // Disabled revisions are the .snap files not mounted as "current".
      let bytes = 0; let files = 0;
      try {
        const current = new Set();
        for (const name of fs.readdirSync('/snap')) { try { current.add(`${name}_${path.basename(fs.readlinkSync(path.join('/snap', name, 'current')))}.snap`); } catch { /* not a snap dir */ } }
        for (const f of fs.readdirSync('/var/lib/snapd/snaps')) if (f.endsWith('.snap') && !current.has(f)) { try { bytes += fs.statSync(path.join('/var/lib/snapd/snaps', f)).size; files++; } catch { /* unreadable */ } }
      } catch { return { bytes: -1, files: 0, accessible: false, unknown: true }; }
      return { bytes, files, accessible: true };
    }
    if (target.kind === 'action') return { bytes: -1, files: 0, accessible: true, unknown: true };
    let bytes = 0; let files = 0; let accessible = false;
    for (const dir of target.dirs || []) {
      try { fs.accessSync(dir, fs.constants.R_OK); accessible = true; } catch { continue; }
      if (target.exclude) {
        let entries = []; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* unreadable */ }
        for (const e of entries) {
          if (target.exclude.includes(e.name) || e.isSymbolicLink()) continue;
          const p = path.join(dir, e.name);
          if (e.isDirectory()) { const s = dirSize(p, 200000); bytes += s.bytes; files += s.files; } else if (e.isFile()) { try { bytes += fs.lstatSync(p).size; files++; } catch { /* vanished */ } }
        }
      } else { const s = dirSize(dir, 200000); bytes += s.bytes; files += s.files; }
    }
    return { bytes: accessible ? bytes : -1, files, accessible, unknown: !accessible };
  }
  // Deletes regular files (never follows links) older than minAge, then empty sub-folders.
  function cleanDirectory(dir, { minAgeMinutes = 0, exclude = [] } = {}) {
    let freed = 0; let deleted = 0; let errors = 0;
    const cutoff = Date.now() - minAgeMinutes * 60000;
    const walk = (cur, depth) => {
      let entries; try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { errors++; return; }
      for (const e of entries) {
        if (depth === 0 && exclude.includes(e.name)) continue;
        const p = path.join(cur, e.name);
        try {
          const st = fs.lstatSync(p);
          if (st.isSymbolicLink()) { if (st.mtimeMs < cutoff) { fs.unlinkSync(p); deleted++; } continue; }
          if (st.isDirectory()) { walk(p, depth + 1); try { fs.rmdirSync(p); } catch { /* not empty: something was kept */ } continue; }
          if (st.mtimeMs > cutoff) continue;
          fs.unlinkSync(p); freed += st.size; deleted++;
        } catch { errors++; }
      }
    };
    if (fs.existsSync(dir)) walk(dir, 0);
    return { freed, deleted, errors };
  }
  async function cleanupScan(_event, payload = {}) {
    const all = cleanupTargets();
    const ids = Array.isArray(payload.ids) && payload.ids.length ? payload.ids.map(String) : all.map((t) => t.id);
    const targets = {};
    for (const t of all.filter((x) => ids.includes(x.id))) targets[t.id] = measureTarget(t);
    // Unneeded packages: report how many instead of bytes.
    if (targets.orphans) {
      const s = sys(); let count = 0;
      if (s.family === 'debian') { const r = await run('apt-get', ['-s', 'autoremove'], { timeout: 120000 }); count = (String(r.output).match(/^Remv /gm) || []).length; }
      else if (s.family === 'arch') { const r = await run('pacman', ['-Qdtq'], { timeout: 60000 }); count = String(r.stdout || '').split('\n').filter(Boolean).length; }
      targets.orphans = { bytes: -1, files: count, accessible: true, unknown: true, note: s.family === 'fedora' ? 'dnf decides when it runs' : `${count} package(s)` };
    }
    return { ok: true, targets };
  }
  async function cleanupRun(_event, payload = {}) {
    const all = cleanupTargets(); const ids = (Array.isArray(payload.ids) ? payload.ids : []).map(String);
    const chosen = all.filter((t) => ids.includes(t.id));
    if (!chosen.length) return { ok: false, message: 'No cleanup targets were selected.' };
    const before = {}; for (const t of chosen) before[t.id] = measureTarget(t);
    const byId = {}; let freed = 0; let deleted = 0; let errors = 0;
    for (const t of chosen.filter((x) => !x.elevated)) {
      if (t.id === 'flatpak-unused') {
        let ok = true;
        for (const scope of ['--user', '--system']) { const r = await run('flatpak', ['uninstall', scope, '--unused', '-y', '--noninteractive'], { timeout: 30 * 60 * 1000 }); ok = ok && (r.ok || /nothing unused/i.test(r.output || '')); }
        byId[t.id] = { freed: 0, deleted: ok ? -1 : 0, errors: ok ? 0 : 1 }; if (!ok) errors++;
        continue;
      }
      let res = { freed: 0, deleted: 0, errors: 0 };
      for (const dir of t.dirs) { const r = cleanDirectory(dir, { minAgeMinutes: t.minAgeMinutes || 0, exclude: t.exclude || [] }); res.freed += r.freed; res.deleted += r.deleted; res.errors += r.errors; }
      byId[t.id] = res; freed += res.freed; deleted += res.deleted; errors += res.errors;
    }
    const root = chosen.filter((x) => x.elevated);
    if (root.length) {
      const s = sys(); const lines = ['set +e'];
      for (const t of root) {
        let cmd = '';
        if (t.id === 'package-cache') cmd = s.family === 'debian' ? 'apt-get clean' : s.family === 'fedora' ? 'dnf clean packages' : s.family === 'arch' ? (s.tools.paccache ? 'paccache -rk1 && paccache -ruk0' : 'pacman -Sc --noconfirm') : 'zypper --non-interactive clean --all';
        else if (t.id === 'orphans') cmd = s.family === 'debian' ? 'apt-get autoremove -y' : s.family === 'fedora' ? 'dnf autoremove -y' : 'orphans=$(pacman -Qdtq); [ -z "$orphans" ] || pacman -Rns --noconfirm $orphans';
        else if (t.id === 'journal') cmd = 'journalctl --vacuum-time=14d';
        else if (t.id === 'coredumps') cmd = 'find /var/lib/systemd/coredump -xdev -type f -delete';
        else if (t.id === 'snap-revisions') cmd = 'LANG=C snap list --all | awk \'/disabled/{print $1, $3}\' | while read snapname revision; do snap remove "$snapname" --revision="$revision"; done';
        if (cmd) lines.push(`( ${cmd} ); echo "OPENCRATE_STEP:${t.id}:$?"`);
      }
      const r = await runRoot(lines.join('\n'), { timeout: 60 * 60 * 1000, channel: 'installer:log', payload: { appId: 'cleanup' } });
      if (!r.ok && r.declined) {
        for (const t of root) byId[t.id] = { freed: 0, deleted: 0, errors: 1 };
        if (!Object.keys(byId).some((k) => byId[k].freed > 0 || byId[k].deleted < 0)) return { ok: false, declined: true, message: 'The password prompt was cancelled, so the locations that need administrator rights were not cleaned.' };
      } else {
        const steps = stepResults(r.output);
        for (const t of root) {
          const after = measureTarget(t); const was = before[t.id];
          const f = was.bytes > 0 && after.bytes >= 0 ? Math.max(0, was.bytes - after.bytes) : 0;
          byId[t.id] = { freed: f, deleted: steps[t.id] === 0 && t.kind === 'action' ? -1 : 0, errors: steps[t.id] === 0 ? 0 : 1 };
          freed += f; if (steps[t.id] !== 0) errors++;
        }
      }
    }
    return { ok: true, freed, deleted, errors, targets: byId };
  }

  // ---- tweaks (Optional settings) ----
  const gs = {
    get: async (schema, key) => { const r = await run('gsettings', ['get', schema, key], { timeout: 15000 }); return r.ok ? String(r.stdout || '').trim() : null; },
    set: async (schema, key, value) => run('gsettings', ['set', schema, key, value], { timeout: 15000 })
  };
  function tweakApplies(t) {
    const s = sys();
    if (t.families && !(s.family && t.families.includes(s.family))) return false;
    if (t.distros && !t.distros.includes(s.id)) return false;
    if (t.desktops && !t.desktops.includes(s.desktop)) return false;
    if (t.admin && t.kind === 'system' && s.supportLevel !== 'full') return false;
    if (t.kind === 'desktop' && !s.tools.gsettings) return false;
    if (t.id === 'snapshot-create' && !(s.tools.timeshift || s.tools.snapper)) return false;
    if (t.id === 'ubuntu-apt-news-off' && !s.tools.pro) return false;
    if (t.id === 'flatpak-unused-cleanup' && !s.tools.flatpak) return false;
    if (t.id === 'flathub-enable' && !s.tools.flatpak && s.supportLevel !== 'full') return false;
    if (t.id === 'flatpak-auto-update' && !(s.tools.flatpak && s.tools.systemctl)) return false;
    if (t.id === 'battery-charge-limit' && !batteryLimitFiles().length) return false;
    if (t.kind === 'user' && t.admin) return false;
    return true;
  }
  function batteryLimitFiles() { try { return fs.readdirSync('/sys/class/power_supply').filter((b) => /^BAT/.test(b)).map((b) => `/sys/class/power_supply/${b}/charge_control_end_threshold`).filter((f) => fs.existsSync(f)); } catch { return []; } }
  const FLATPAK_TIMER = homePath('.config', 'systemd', 'user', 'opencrate-flatpak-update.timer');
  const FLATPAK_SERVICE = homePath('.config', 'systemd', 'user', 'opencrate-flatpak-update.service');
  async function systemctlState(unit) { const r = await run('systemctl', ['is-enabled', unit], { timeout: 15000 }); return String(r.stdout || '').trim(); }
  async function tweakApplied(id) {
    const s = sys(); const store = ctx.getStore();
    switch (id) {
      case 'flathub-enable': { if (!s.tools.flatpak) return false; const r = await run('flatpak', ['remotes', '--columns=name'], { timeout: 20000 }); return /^flathub$/m.test(String(r.stdout || '')); }
      case 'firewall-on': if (s.family === 'debian' || s.family === 'arch') { const conf = readText('/etc/ufw/ufw.conf') || ''; return /^ENABLED=yes/m.test(conf); } return (await run('systemctl', ['is-active', 'firewalld'], { timeout: 15000 })).ok;
      case 'auto-security-updates': if (s.family === 'debian') return /Unattended-Upgrade\s+"1"/.test(readText('/etc/apt/apt.conf.d/20auto-upgrades') || ''); return ['enabled'].includes(await systemctlState(s.tools.dnf5 ? 'dnf5-automatic.timer' : 'dnf-automatic-install.timer'));
      case 'fstrim-timer': return (await systemctlState('fstrim.timer')) === 'enabled';
      case 'rpmfusion-enable': return (await run('rpm', ['-q', 'rpmfusion-free-release'], { timeout: 15000 })).ok;
      case 'gnome-location-off': return (await gs.get('org.gnome.system.location', 'enabled')) === 'false';
      case 'gnome-problem-reports-off': return (await gs.get('org.gnome.desktop.privacy', 'report-technical-problems')) === 'false' && (await gs.get('org.gnome.desktop.privacy', 'send-software-usage-stats')) === 'false';
      case 'gnome-recent-files-off': return (await gs.get('org.gnome.desktop.privacy', 'remember-recent-files')) === 'false';
      case 'ubuntu-apt-news-off': { const r = await run('pro', ['config', 'show', 'apt_news'], { timeout: 20000 }); return /false/i.test(String(r.stdout || '')); }
      case 'ubuntu-report-off': return /enabled=0/.test(readText('/etc/default/apport') || '');
      case 'dnf-parallel': return /# OpenCrate/.test(readText('/etc/dnf/dnf.conf') || '');
      case 'pacman-parallel': return /^ParallelDownloads/m.test(readText('/etc/pacman.conf') || '') && /^Color/m.test(readText('/etc/pacman.conf') || '');
      case 'paccache-timer': return (await systemctlState('paccache.timer')) === 'enabled';
      case 'journal-limit': return fs.existsSync('/etc/systemd/journald.conf.d/50-opencrate.conf');
      case 'swappiness-low': return fs.existsSync('/etc/sysctl.d/99-opencrate-swappiness.conf');
      case 'zram-swap': return fs.existsSync('/etc/systemd/zram-generator.conf') || /zram/.test(readText('/proc/swaps') || '');
      case 'battery-charge-limit': return fs.existsSync('/etc/systemd/system/opencrate-charge-limit.service');
      case 'flatpak-auto-update': return fs.existsSync(FLATPAK_TIMER) && (await run('systemctl', ['--user', 'is-enabled', 'opencrate-flatpak-update.timer'], { timeout: 15000 })).ok;
      case 'gnome-auto-clean': return (await gs.get('org.gnome.desktop.privacy', 'remove-old-trash-files')) === 'true' && (await gs.get('org.gnome.desktop.privacy', 'remove-old-temp-files')) === 'true';
      case 'faster-shutdown': return fs.existsSync('/etc/systemd/system.conf.d/50-opencrate-timeout.conf');
      case 'inotify-watches': return fs.existsSync('/etc/sysctl.d/99-opencrate-inotify.conf');
      case 'arch-multilib': return /^\[multilib\]/m.test(readText('/etc/pacman.conf') || '');
      case 'debian-i386': { const r = await run('dpkg', ['--print-foreign-architectures'], { timeout: 15000 }); return /^i386$/m.test(String(r.stdout || '')); }
      default: return Boolean(store.debloatState?.[id]?.applied);
    }
  }
  async function debloatGet() {
    const store = ctx.getStore(); const items = [];
    for (const t of (catalog.debloat || []).filter(tweakApplies)) {
      const applied = t.action ? Boolean(store.debloatState?.[t.id]?.applied) : await tweakApplied(t.id);
      items.push({ ...t, applied, removed: false, manualAction: false, backupAvailable: Boolean(store.debloatState?.[t.id]?.backup), admin: Boolean(t.admin), system: Boolean(t.admin) });
    }
    const s = sys();
    return { items, platform: 'linux', distro: { prettyName: s.prettyName, family: s.family, supportLevel: s.supportLevel, desktop: s.desktopLabel, note: s.supportLevel === 'full' ? '' : supportSummary(s) } };
  }
  function rootScriptFor(id, undo) {
    const s = sys(); const d = s.family;
    const ufw = `command -v ufw >/dev/null || ${pm.installScript(['ufw'])}`;
    switch (id) {
      case 'snapshot-create': return s.tools.timeshift ? 'timeshift --create --comments "OpenCrate snapshot" --tags O' : 'snapper create --description "OpenCrate snapshot" --cleanup-algorithm number';
      case 'firewall-on': return d === 'debian' || d === 'arch' ? `${ufw}\nufw default deny incoming && ufw default allow outgoing && ufw --force enable && (systemctl enable ufw >/dev/null 2>&1 || true)` : `command -v firewall-cmd >/dev/null || ${pm.installScript(['firewalld'])}\nsystemctl enable --now firewalld`;
      case 'auto-security-updates':
        if (d === 'debian') return undo ? 'if [ -f /etc/apt/apt.conf.d/20auto-upgrades.opencrate-backup ]; then mv -f /etc/apt/apt.conf.d/20auto-upgrades.opencrate-backup /etc/apt/apt.conf.d/20auto-upgrades; else rm -f /etc/apt/apt.conf.d/20auto-upgrades; fi'
          : `${pm.installScript(['unattended-upgrades'])}\n[ -f /etc/apt/apt.conf.d/20auto-upgrades ] && [ ! -f /etc/apt/apt.conf.d/20auto-upgrades.opencrate-backup ] && cp /etc/apt/apt.conf.d/20auto-upgrades /etc/apt/apt.conf.d/20auto-upgrades.opencrate-backup\nprintf 'APT::Periodic::Update-Package-Lists "1";\\nAPT::Periodic::Unattended-Upgrade "1";\\n' > /etc/apt/apt.conf.d/20auto-upgrades`;
        if (s.tools.dnf5) return undo ? 'systemctl disable --now dnf5-automatic.timer' : `dnf install -y dnf5-plugin-automatic\n[ -f /etc/dnf/automatic.conf ] && [ ! -f /etc/dnf/automatic.conf.opencrate-backup ] && cp /etc/dnf/automatic.conf /etc/dnf/automatic.conf.opencrate-backup\nprintf '[commands]\\napply_updates = yes\\n' > /etc/dnf/automatic.conf\nsystemctl enable --now dnf5-automatic.timer`;
        return undo ? 'systemctl disable --now dnf-automatic-install.timer' : 'dnf install -y dnf-automatic && systemctl enable --now dnf-automatic-install.timer';
      case 'fstrim-timer': return undo ? 'systemctl disable --now fstrim.timer' : 'systemctl enable --now fstrim.timer';
      case 'codecs':
        if (d === 'debian') {
          if (s.id === 'ubuntu' || s.idLike.includes('ubuntu') && s.id !== 'linuxmint') return `echo ttf-mscorefonts-installer msttcorefonts/accepted-mscorefonts-eula select true | debconf-set-selections\napt-get update\n${pm.installScript(['ubuntu-restricted-extras'])}`;
          if (s.id === 'linuxmint') return `apt-get update\n${pm.installScript(['mint-meta-codecs'])}`;
          return `apt-get update\n${pm.installScript(['gstreamer1.0-plugins-good', 'gstreamer1.0-plugins-bad', 'gstreamer1.0-plugins-ugly', 'gstreamer1.0-libav', 'ffmpeg'])}`;
        }
        if (d === 'fedora') return `${rootScriptFor('rpmfusion-enable')}\ndnf swap -y ffmpeg-free ffmpeg --allowerasing || true\ndnf install -y ${s.tools.dnf5 ? '--skip-unavailable' : '--setopt=strict=0'} gstreamer1-plugins-bad-freeworld gstreamer1-plugins-ugly gstreamer1-plugin-libav gstreamer1-libav lame`;
        if (d === 'arch') return pm.installScript(['gst-plugins-good', 'gst-plugins-bad', 'gst-plugins-ugly', 'gst-libav', 'ffmpeg']);
        return 'exit 2';
      case 'rpmfusion-enable': return 'rpm -q rpmfusion-free-release >/dev/null 2>&1 || dnf install -y "https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-$(rpm -E %fedora).noarch.rpm" "https://mirrors.rpmfusion.org/nonfree/fedora/rpmfusion-nonfree-release-$(rpm -E %fedora).noarch.rpm"';
      case 'ubuntu-apt-news-off': return `pro config set apt_news=${undo ? 'true' : 'false'}`;
      case 'ubuntu-report-off': return undo ? "sed -i 's/^enabled=0/enabled=1/' /etc/default/apport; systemctl enable --now apport.service 2>/dev/null; true" : "[ -f /etc/default/apport ] && sed -i 's/^enabled=1/enabled=0/' /etc/default/apport; systemctl disable --now apport.service 2>/dev/null; [ -f /etc/popularity-contest.conf ] && sed -i 's/^PARTICIPATE=.*/PARTICIPATE=\"no\"/' /etc/popularity-contest.conf; true";
      case 'dnf-parallel': return undo ? "sed -i '/^# OpenCrate/,/^# \\/OpenCrate/d' /etc/dnf/dnf.conf" : "grep -q '^# OpenCrate' /etc/dnf/dnf.conf || printf '\\n# OpenCrate: faster downloads\\nmax_parallel_downloads=10\\n# /OpenCrate\\n' >> /etc/dnf/dnf.conf";
      case 'pacman-parallel': return undo ? '[ -f /etc/pacman.conf.opencrate-backup ] && mv -f /etc/pacman.conf.opencrate-backup /etc/pacman.conf' : "[ -f /etc/pacman.conf.opencrate-backup ] || cp /etc/pacman.conf /etc/pacman.conf.opencrate-backup\nsed -i -e 's/^#ParallelDownloads.*/ParallelDownloads = 5/' -e 's/^#Color$/Color/' /etc/pacman.conf\ngrep -q '^ParallelDownloads' /etc/pacman.conf || sed -i '/^\\[options\\]/a ParallelDownloads = 5' /etc/pacman.conf\ngrep -q '^Color' /etc/pacman.conf || sed -i '/^\\[options\\]/a Color' /etc/pacman.conf";
      case 'paccache-timer': return undo ? 'systemctl disable --now paccache.timer' : `${pm.installScript(['pacman-contrib'])}\nsystemctl enable --now paccache.timer`;
      case 'journal-limit': return undo ? 'rm -f /etc/systemd/journald.conf.d/50-opencrate.conf && systemctl restart systemd-journald' : "mkdir -p /etc/systemd/journald.conf.d && printf '[Journal]\\nSystemMaxUse=500M\\n' > /etc/systemd/journald.conf.d/50-opencrate.conf && systemctl restart systemd-journald";
      case 'swappiness-low': return undo ? 'rm -f /etc/sysctl.d/99-opencrate-swappiness.conf && sysctl -w vm.swappiness=60 >/dev/null' : "printf 'vm.swappiness=10\\n' > /etc/sysctl.d/99-opencrate-swappiness.conf && sysctl -w vm.swappiness=10 >/dev/null";
      case 'zram-swap': {
        const conf = "printf '# OpenCrate: compressed swap in RAM\\n[zram0]\\nzram-size = min(ram / 2, 8192)\\ncompression-algorithm = zstd\\n' > /etc/systemd/zram-generator.conf";
        if (undo) return "swapoff /dev/zram0 2>/dev/null; systemctl stop systemd-zram-setup@zram0.service 2>/dev/null; grep -q '^# OpenCrate' /etc/systemd/zram-generator.conf 2>/dev/null && rm -f /etc/systemd/zram-generator.conf; systemctl daemon-reload; true";
        return `${pm.installScript([d === 'arch' ? 'zram-generator' : 'systemd-zram-generator'])}\n${conf}\nsystemctl daemon-reload && systemctl restart systemd-zram-setup@zram0.service`;
      }
      case 'battery-charge-limit': {
        const write = (n) => `for f in /sys/class/power_supply/BAT*/charge_control_end_threshold; do [ -w "$f" ] && echo ${n} > "$f"; done; true`;
        if (undo) return `systemctl disable --now opencrate-charge-limit.service 2>/dev/null; rm -f /etc/systemd/system/opencrate-charge-limit.service; systemctl daemon-reload; ${write(100)}`;
        return `cat > /etc/systemd/system/opencrate-charge-limit.service <<'OPENCRATE_UNIT'\n[Unit]\nDescription=Battery charge limit (OpenCrate)\nAfter=multi-user.target\n\n[Service]\nType=oneshot\nExecStart=/bin/sh -c 'for f in /sys/class/power_supply/BAT*/charge_control_end_threshold; do [ -w "$f" ] && echo 80 > "$f"; done; true'\n\n[Install]\nWantedBy=multi-user.target\nOPENCRATE_UNIT\nsystemctl daemon-reload && systemctl enable --now opencrate-charge-limit.service`;
      }
      case 'faster-shutdown': return undo ? 'rm -f /etc/systemd/system.conf.d/50-opencrate-timeout.conf && systemctl daemon-reload' : "mkdir -p /etc/systemd/system.conf.d && printf '[Manager]\\nDefaultTimeoutStopSec=15s\\n' > /etc/systemd/system.conf.d/50-opencrate-timeout.conf && systemctl daemon-reload";
      case 'inotify-watches': return undo ? 'rm -f /etc/sysctl.d/99-opencrate-inotify.conf && sysctl --system >/dev/null' : "printf 'fs.inotify.max_user_watches=524288\\n' > /etc/sysctl.d/99-opencrate-inotify.conf && sysctl -w fs.inotify.max_user_watches=524288 >/dev/null";
      case 'arch-multilib': return "[ -f /etc/pacman.conf.opencrate-multilib ] || cp /etc/pacman.conf /etc/pacman.conf.opencrate-multilib\nif ! grep -q '^\\[multilib\\]' /etc/pacman.conf; then if grep -q '^#\\[multilib\\]' /etc/pacman.conf; then sed -i '/^#\\[multilib\\]/{s/^#//;n;s/^#//}' /etc/pacman.conf; else printf '\\n[multilib]\\nInclude = /etc/pacman.d/mirrorlist\\n' >> /etc/pacman.conf; fi; fi\npacman -Syu --noconfirm";
      case 'debian-i386': return 'dpkg --add-architecture i386 && apt-get update';
      default: return null;
    }
  }
  async function userTweak(id, undo) {
    const store = ctx.getStore(); store.debloatState = store.debloatState || {};
    const state = store.debloatState[id] || {};
    const pairs = { 'gnome-auto-clean': [['org.gnome.desktop.privacy', 'remove-old-trash-files', 'true'], ['org.gnome.desktop.privacy', 'remove-old-temp-files', 'true'], ['org.gnome.desktop.privacy', 'old-files-age', 'uint32 30']], 'gnome-location-off': [['org.gnome.system.location', 'enabled', 'false']], 'gnome-problem-reports-off': [['org.gnome.desktop.privacy', 'report-technical-problems', 'false'], ['org.gnome.desktop.privacy', 'send-software-usage-stats', 'false']], 'gnome-recent-files-off': [['org.gnome.desktop.privacy', 'remember-recent-files', 'false']] }[id];
    if (pairs) {
      if (!undo) {
        const backup = {}; for (const [schema, key] of pairs) backup[`${schema} ${key}`] = await gs.get(schema, key);
        for (const [schema, key, value] of pairs) { const r = await gs.set(schema, key, value); if (!r.ok) return { ok: false, message: `GNOME did not accept ${key}: ${lastLine(r)}` }; }
        if (id === 'gnome-recent-files-off') { try { fs.writeFileSync(homePath('.local', 'share', 'recently-used.xbel'), '<?xml version="1.0" encoding="UTF-8"?>\n<xbel version="1.0"/>\n'); } catch { /* none yet */ } }
        store.debloatState[id] = { applied: true, backup, at: new Date().toISOString() };
      } else {
        for (const [schema, key, target] of pairs) { const saved = state.backup?.[`${schema} ${key}`]; if (target === 'true') { await gs.set(schema, key, saved && saved !== 'true' ? saved : 'false'); continue; } if (target.startsWith('uint32')) { if (saved) await gs.set(schema, key, saved); continue; } await gs.set(schema, key, !saved || saved === 'false' ? 'true' : saved); }
        store.debloatState[id] = { applied: false };
      }
      return { ok: true };
    }
    if (id === 'flathub-enable') {
      if (undo) {
        const r = await run('flatpak', ['list', '--user', '--app', '--columns=origin'], { timeout: 30000 });
        if (/^flathub$/m.test(String(r.stdout || ''))) return { ok: false, message: 'Apps from Flathub are still installed for your account, so Flathub was kept. Remove them first.' };
        const d = await run('flatpak', ['remote-delete', '--user', 'flathub'], { timeout: 30000 });
        store.debloatState[id] = { applied: false }; return { ok: d.ok || /not found/i.test(d.output || ''), message: d.ok ? '' : lastLine(d) };
      }
      if (!sys().tools.flatpak) {
        const inst = await runRoot(pm.installScript(['flatpak']), { channel: 'installer:log', payload: { appId: 'tune-up' } });
        if (!inst.ok) return { ok: false, declined: inst.declined, message: inst.message || `Flatpak could not be installed. ${lastLine(inst)}` };
        system = null; // re-detect tools
      }
      const r = await flatpak.ensureFlathub(null);
      store.debloatState[id] = { applied: r.ok, backup: true };
      return { ok: r.ok, message: r.ok ? 'Flathub is ready. You may need to sign out and in once before new apps appear in your menu.' : lastLine(r) };
    }
    if (id === 'flatpak-auto-update') {
      if (undo) {
        await run('systemctl', ['--user', 'disable', '--now', 'opencrate-flatpak-update.timer'], { timeout: 30000 });
        for (const f of [FLATPAK_TIMER, FLATPAK_SERVICE]) { try { fs.rmSync(f, { force: true }); } catch { /* none */ } }
        await run('systemctl', ['--user', 'daemon-reload'], { timeout: 30000 });
        store.debloatState[id] = { applied: false }; return { ok: true };
      }
      const flatpakBin = which('flatpak') || '/usr/bin/flatpak';
      fs.mkdirSync(path.dirname(FLATPAK_TIMER), { recursive: true });
      fs.writeFileSync(FLATPAK_SERVICE, `[Unit]\nDescription=Update Flatpak apps (OpenCrate)\nWants=network-online.target\nAfter=network-online.target\n\n[Service]\nType=oneshot\nExecStart=${flatpakBin} update --user --noninteractive -y\n`);
      fs.writeFileSync(FLATPAK_TIMER, '[Unit]\nDescription=Update Flatpak apps daily (OpenCrate)\n\n[Timer]\nOnCalendar=daily\nPersistent=true\nRandomizedDelaySec=1h\n\n[Install]\nWantedBy=timers.target\n');
      await run('systemctl', ['--user', 'daemon-reload'], { timeout: 30000 });
      const r = await run('systemctl', ['--user', 'enable', '--now', 'opencrate-flatpak-update.timer'], { timeout: 30000 });
      store.debloatState[id] = { applied: r.ok, backup: true };
      return { ok: r.ok, message: r.ok ? 'Flatpak apps will update once a day.' : lastLine(r) };
    }
    if (id === 'flatpak-unused-cleanup') {
      for (const scope of ['--user', '--system']) await run('flatpak', ['uninstall', scope, '--unused', '-y', '--noninteractive'], { timeout: 30 * 60 * 1000, channel: 'installer:log', payload: { appId: 'tune-up' } });
      store.debloatState[id] = { applied: true, at: new Date().toISOString() }; return { ok: true };
    }
    return null;
  }
  async function debloatApply(_event, payload = {}) {
    const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : [String(payload.id || '')];
    const items = (catalog.debloat || []).filter((t) => ids.includes(t.id) && tweakApplies(t));
    if (!items.length) return { ok: false, message: 'These options are not available on this system.', results: [] };
    const store = ctx.getStore(); store.debloatState = store.debloatState || {};
    const results = [];
    for (const t of items.filter((x) => !x.admin)) { const r = await userTweak(t.id, false); results.push({ id: t.id, ok: Boolean(r?.ok), message: r?.message || '' }); }
    const rootItems = items.filter((x) => x.admin);
    if (rootItems.length) {
      const lines = ['set +e'];
      for (const t of rootItems) { const sc = rootScriptFor(t.id, false); if (sc) lines.push(`( ${sc}\n); echo "OPENCRATE_STEP:${t.id}:$?"`); }
      const r = await runRoot(lines.join('\n'), { channel: 'installer:log', payload: { appId: 'tune-up' }, idle: 20 * 60 * 1000 });
      const steps = stepResults(r.output);
      for (const t of rootItems) {
        const ok = steps[t.id] === 0;
        if (ok) store.debloatState[t.id] = { applied: true, at: new Date().toISOString(), backup: t.reversible ? true : undefined };
        results.push({ id: t.id, ok, message: ok ? '' : (r.declined ? r.message : `Did not finish (exit ${steps[t.id] ?? 'n/a'}). See the activity console for details.`) });
      }
    }
    ctx.saveStore();
    const okCount = results.filter((x) => x.ok).length;
    const titleOf = (id) => (catalog.debloat || []).find((x) => x.id === id)?.title || id;
    const byId = {}; for (const r of results) byId[r.id] = { ok: r.ok, message: r.ok ? `${titleOf(r.id)}: done.${r.message ? ` ${r.message}` : ''}` : `${titleOf(r.id)}: ${r.message || 'did not finish.'}` };
    const single = results.length === 1 ? byId[results[0].id] : null;
    return { ok: okCount > 0, results: byId, applied: okCount, failed: results.length - okCount, message: single ? single.message : `${okCount} of ${results.length} change(s) applied.${results.some((x) => !x.ok) ? ' Some did not finish; details are in the activity console.' : ''}` };
  }
  async function debloatUndo(_event, payload = {}) {
    const id = String(payload.id || '');
    const t = (catalog.debloat || []).find((x) => x.id === id);
    if (!t || !t.reversible || t.action) return { ok: false, message: 'This change cannot be undone automatically.' };
    let r;
    if (!t.admin) r = await userTweak(id, true);
    else {
      const sc = rootScriptFor(id, true);
      const res = await runRoot(`( ${sc}\n); echo "OPENCRATE_STEP:${id}:$?"`, { channel: 'installer:log', payload: { appId: 'tune-up' } });
      r = { ok: stepResults(res.output)[id] === 0, declined: res.declined, message: res.declined ? res.message : '' };
      if (r.ok) { const store = ctx.getStore(); store.debloatState[id] = { applied: false }; }
    }
    ctx.saveStore();
    return { ok: Boolean(r?.ok), declined: r?.declined, message: r?.ok ? `${t.title}: undone.` : (r?.message || 'Could not undo this change.') };
  }

  // ---- live preferences ----
  const KDE_GLOBALS = 'kdeglobals';
  function kde(cmd) { const s = sys(); return s.tools[`${cmd}6`] ? `${cmd}6` : (s.tools[`${cmd}5`] ? `${cmd}5` : null); }
  const GNOME_PREFS = [
    { id: 'gnome-dark', label: 'Dark style', description: 'Use the dark style for GNOME and apps that follow it.', schema: 'org.gnome.desktop.interface', key: 'color-scheme', on: "'prefer-dark'", off: "'default'", isOn: (v) => v === "'prefer-dark'" },
    { id: 'gnome-battery-percent', label: 'Show battery percentage', description: 'Show the exact charge next to the battery icon in the top bar.', schema: 'org.gnome.desktop.interface', key: 'show-battery-percentage' },
    { id: 'gnome-clock-seconds', label: 'Show seconds in the clock', description: 'Add seconds to the clock in the top bar.', schema: 'org.gnome.desktop.interface', key: 'clock-show-seconds' },
    { id: 'gnome-clock-weekday', label: 'Show the weekday in the clock', description: 'Show the day of the week next to the time.', schema: 'org.gnome.desktop.interface', key: 'clock-show-weekday' },
    { id: 'gnome-window-buttons', label: 'Minimize and maximize buttons', description: 'Show minimize and maximize buttons on windows, not only close.', schema: 'org.gnome.desktop.wm.preferences', key: 'button-layout', on: "'appmenu:minimize,maximize,close'", off: "'appmenu:close'", isOn: (v) => /minimize/.test(v || '') },
    { id: 'gnome-hot-corner', label: 'Activities hot corner', description: 'Open the Activities overview when the mouse touches the top-left corner.', schema: 'org.gnome.desktop.interface', key: 'enable-hot-corners' },
    { id: 'gnome-animations', label: 'Animations', description: 'Window and menu animations. Turn off for a snappier feel on slower PCs.', schema: 'org.gnome.desktop.interface', key: 'enable-animations' },
    { id: 'gnome-night-light', label: 'Night Light', description: 'Warmer screen colours after sunset to reduce eye strain.', schema: 'org.gnome.settings-daemon.plugins.color', key: 'night-light-enabled' },
    { id: 'gnome-tap-to-click', label: 'Tap to click', description: 'Tap the touchpad to click instead of pressing it.', schema: 'org.gnome.desktop.peripherals.touchpad', key: 'tap-to-click' },
    { id: 'gnome-natural-scroll', label: 'Natural scrolling (touchpad)', description: 'Content moves the way your fingers move, like on a phone.', schema: 'org.gnome.desktop.peripherals.touchpad', key: 'natural-scroll' },
    { id: 'gnome-mouse-acceleration', label: 'Mouse acceleration', description: 'Faster mouse movements move the pointer further. Gamers often prefer it off (flat).', schema: 'org.gnome.desktop.peripherals.mouse', key: 'accel-profile', on: "'default'", off: "'flat'", isOn: (v) => v !== "'flat'" },
    { id: 'gnome-center-windows', label: 'Open new windows centred', description: 'Place new windows in the middle of the screen.', schema: 'org.gnome.mutter', key: 'center-new-windows' },
    { id: 'gnome-hidden-files', label: 'Show hidden files', description: 'Show files and folders whose names start with a dot in Files and file dialogs.', schema: 'org.gtk.gtk4.Settings.FileChooser', key: 'show-hidden', also: [['org.gtk.Settings.FileChooser', 'show-hidden']] },
    { id: 'gnome-folders-first', label: 'Folders before files', description: 'List folders above files in Files and file dialogs.', schema: 'org.gtk.gtk4.Settings.FileChooser', key: 'sort-directories-first', also: [['org.gtk.Settings.FileChooser', 'sort-directories-first']] },
    { id: 'gnome-large-text', label: 'Larger text', description: 'Makes all text 25% bigger, for high-resolution screens or easier reading.', schema: 'org.gnome.desktop.interface', key: 'text-scaling-factor', on: '1.25', off: '1.0', isOn: (v) => parseFloat(v) > 1.05 },
    { id: 'gnome-over-amplify', label: 'Allow volume above 100%', description: 'Lets the volume slider go past 100% for quiet laptop speakers. Very loud levels can distort.', schema: 'org.gnome.desktop.sound', key: 'allow-volume-above-100-percent' },
    { id: 'gnome-dynamic-workspaces', label: 'Dynamic workspaces', description: 'Add and remove workspaces automatically as you need them.', schema: 'org.gnome.mutter', key: 'dynamic-workspaces' },
    { id: 'gnome-workspaces-primary', label: 'Workspaces on the main display only', description: 'With several monitors, only the main one switches workspaces; the others stay put.', schema: 'org.gnome.mutter', key: 'workspaces-only-on-primary' },
    { id: 'gnome-auto-suspend', label: 'Sleep automatically when plugged in', description: 'Put the PC to sleep after a while without use, even when on mains power.', schema: 'org.gnome.settings-daemon.plugins.power', key: 'sleep-inactive-ac-type', on: "'suspend'", off: "'nothing'", isOn: (v) => v !== "'nothing'" },
    { id: 'gnome-lock-notifications', label: 'Notifications on the lock screen', description: 'Show notification banners while the screen is locked. Turn off for privacy.', schema: 'org.gnome.desktop.notifications', key: 'show-in-lock-screen' },
    { id: 'gnome-week-numbers', label: 'Week numbers in the calendar', description: 'Show ISO week numbers in the top-bar calendar.', schema: 'org.gnome.desktop.calendar', key: 'show-weekdate' },
    { id: 'ubuntu-dock-fixed', label: 'Always show the dock', description: 'Keep the Ubuntu dock visible. Off hides it until you move the pointer to the edge.', schema: 'org.gnome.shell.extensions.dash-to-dock', key: 'dock-fixed' },
    { id: 'ubuntu-dock-panel', label: 'Dock fills the screen edge', description: 'Stretch the dock along the whole edge, like a panel. Off makes it a floating dock.', schema: 'org.gnome.shell.extensions.dash-to-dock', key: 'extend-height' },
    { id: 'ubuntu-dock-minimize', label: 'Click a dock icon to minimize', description: 'Clicking the icon of the focused app minimizes it, like on Windows.', schema: 'org.gnome.shell.extensions.dash-to-dock', key: 'click-action', on: "'minimize'", off: "'focus-or-previews'", isOn: (v) => v === "'minimize'" },
    { id: 'ubuntu-dock-trash', label: 'Trash in the dock', description: 'Show the Trash at the end of the dock.', schema: 'org.gnome.shell.extensions.dash-to-dock', key: 'show-trash' },
    { id: 'ubuntu-dock-drives', label: 'Drives in the dock', description: 'Show USB drives and other mounted volumes in the dock.', schema: 'org.gnome.shell.extensions.dash-to-dock', key: 'show-mounts' },
    { id: 'gnome-desktop-home', label: 'Home folder on the desktop', description: 'Show your Home folder as a desktop icon (Ubuntu desktop icons).', schema: 'org.gnome.shell.extensions.ding', key: 'show-home' },
    { id: 'gnome-desktop-trash', label: 'Trash on the desktop', description: 'Show the Trash as a desktop icon (Ubuntu desktop icons).', schema: 'org.gnome.shell.extensions.ding', key: 'show-trash' }
  ];
  // Linux Mint's Cinnamon desktop keeps the same kind of settings under its own schemas.
  const CINNAMON_PREFS = [
    { id: 'cinnamon-dark', label: 'Dark style', description: 'Prefer the dark style in Cinnamon and apps that follow it.', schema: 'org.x.apps.portal', key: 'color-scheme', on: "'prefer-dark'", off: "'default'", isOn: (v) => v === "'prefer-dark'" },
    { id: 'cinnamon-clock-seconds', label: 'Show seconds in the clock', description: 'Add seconds to the panel clock.', schema: 'org.cinnamon.desktop.interface', key: 'clock-show-seconds' },
    { id: 'cinnamon-clock-date', label: 'Show the date in the clock', description: 'Show the date next to the time in the panel.', schema: 'org.cinnamon.desktop.interface', key: 'clock-show-date' },
    { id: 'cinnamon-night-light', label: 'Night Light', description: 'Warmer screen colours after sunset to reduce eye strain.', schema: 'org.cinnamon.settings-daemon.plugins.color', key: 'night-light-enabled' },
    { id: 'cinnamon-tap-to-click', label: 'Tap to click', description: 'Tap the touchpad to click instead of pressing it.', schema: 'org.cinnamon.desktop.peripherals.touchpad', key: 'tap-to-click' },
    { id: 'cinnamon-natural-scroll', label: 'Natural scrolling (touchpad)', description: 'Content moves the way your fingers move, like on a phone.', schema: 'org.cinnamon.desktop.peripherals.touchpad', key: 'natural-scroll' },
    { id: 'cinnamon-mouse-acceleration', label: 'Mouse acceleration', description: 'Faster mouse movements move the pointer further. Gamers often prefer it off (flat).', schema: 'org.cinnamon.desktop.peripherals.mouse', key: 'accel-profile', on: "'default'", off: "'flat'", isOn: (v) => v !== "'flat'" },
    { id: 'cinnamon-hidden-files', label: 'Show hidden files', description: 'Show files and folders whose names start with a dot in Nemo.', schema: 'org.nemo.preferences', key: 'show-hidden-files' },
    { id: 'cinnamon-desktop-home', label: 'Home folder on the desktop', description: 'Show your Home folder as a desktop icon.', schema: 'org.nemo.desktop', key: 'home-icon-visible' },
    { id: 'cinnamon-desktop-computer', label: 'Computer on the desktop', description: 'Show the Computer icon on the desktop.', schema: 'org.nemo.desktop', key: 'computer-icon-visible' },
    { id: 'cinnamon-desktop-trash', label: 'Trash on the desktop', description: 'Show the Trash as a desktop icon.', schema: 'org.nemo.desktop', key: 'trash-icon-visible' }
  ];
  const KDE_PREFS = [
    { id: 'kde-dark', label: 'Dark colours (Breeze Dark)', description: 'Switch Plasma to the Breeze Dark colour scheme.', read: async () => { const k = kde('kreadconfig'); const r = k ? await run(k, ['--file', KDE_GLOBALS, '--group', 'General', '--key', 'ColorScheme'], { timeout: 15000 }) : null; return /dark/i.test(String(r?.stdout || '')); }, write: async (on) => run('plasma-apply-colorscheme', [on ? 'BreezeDark' : 'BreezeLight'], { timeout: 30000 }), needs: 'plasma-apply-colorscheme' },
    { id: 'kde-single-click', label: 'Open files with a single click', description: 'Single-click opens files and folders; double-click selects.', group: 'KDE', key: 'SingleClick', file: KDE_GLOBALS },
    { id: 'kde-animations', label: 'Animations', description: 'Window and desktop animations. Off makes Plasma feel snappier on slower PCs.', group: 'KDE', key: 'AnimationDurationFactor', file: KDE_GLOBALS, onValue: '1', offValue: '0', isOn: (v) => v !== '0' },
    { id: 'kde-night-light', label: 'Night Light', description: 'Warmer screen colours at night to reduce eye strain.', group: 'NightColor', key: 'Active', file: 'kwinrc' },
    { id: 'kde-baloo', label: 'File search indexing (Baloo)', description: 'Indexes your files so search finds them by content. Off saves CPU and disk activity.', read: async () => { const k = kde('kreadconfig'); const r = k ? await run(k, ['--file', 'baloofilerc', '--group', 'Basic Settings', '--key', 'Indexing-Enabled'], { timeout: 15000 }) : null; return String(r?.stdout || '').trim() !== 'false'; }, write: async (on) => { const b = which('balooctl6') ? 'balooctl6' : (which('balooctl') ? 'balooctl' : null); if (b) return run(b, [on ? 'enable' : 'disable'], { timeout: 60000 }); return run(kde('kwriteconfig'), ['--file', 'baloofilerc', '--group', 'Basic Settings', '--key', 'Indexing-Enabled', '--type', 'bool', on ? 'true' : 'false'], { timeout: 15000 }); } },
    { id: 'kde-blur', label: 'Blur behind panels and menus', description: 'The frosted-glass effect. Off is lighter on older graphics.', group: 'Plugins', key: 'blurEnabled', file: 'kwinrc', default: true },
    { id: 'kde-wobbly', label: 'Wobbly windows', description: 'Windows wobble like jelly while you drag them. Just for fun.', group: 'Plugins', key: 'wobblywindowsEnabled', file: 'kwinrc', default: false },
    { id: 'kde-autolock', label: 'Lock the screen automatically', description: 'Lock the screen after a few minutes without use.', group: 'Daemon', key: 'Autolock', file: 'kscreenlockerrc', default: true },
    { id: 'kde-lock-on-resume', label: 'Lock after waking from sleep', description: 'Ask for your password when the PC wakes up.', group: 'Daemon', key: 'LockOnResume', file: 'kscreenlockerrc', default: true }
  ];
  async function prefsGet() {
    const s = sys(); const items = [];
    if ((s.desktop === 'gnome' || s.desktop === 'cinnamon') && s.tools.gsettings) {
      for (const p of s.desktop === 'cinnamon' ? CINNAMON_PREFS : GNOME_PREFS) {
        const v = await gs.get(p.schema, p.key); if (v === null) continue;
        items.push({ id: p.id, label: p.label, description: p.description, on: p.isOn ? p.isOn(v) : v === 'true', admin: false });
      }
    } else if (s.desktop === 'kde' && kde('kreadconfig')) {
      for (const p of KDE_PREFS) {
        if (p.needs && !s.tools[p.needs]) continue;
        let on;
        if (p.read) on = await p.read();
        else { const r = await run(kde('kreadconfig'), ['--file', p.file, '--group', p.group, '--key', p.key], { timeout: 15000 }); const v = String(r.stdout || '').trim(); on = v === '' && 'default' in p ? p.default : (p.isOn ? p.isOn(v) : v === 'true'); }
        items.push({ id: p.id, label: p.label, description: p.description, on, admin: false });
      }
    }
    const note = items.length ? '' : `Live preference switches are available for GNOME, KDE Plasma and Cinnamon. Your desktop is ${s.desktopLabel}${s.desktop === 'unknown' ? '' : ', which is not supported yet'}; use its own Settings app instead.`;
    return { ok: true, items, platform: 'linux', desktop: s.desktopLabel, note, elevated: false };
  }
  async function prefsSet(_event, payload = {}) {
    const id = String(payload.id || ''); const on = Boolean(payload.on);
    const g = [...GNOME_PREFS, ...CINNAMON_PREFS].find((p) => p.id === id);
    if (g) {
      const value = on ? (g.on || 'true') : (g.off || 'false');
      const r = await gs.set(g.schema, g.key, value);
      for (const [schema, key] of g.also || []) await gs.set(schema, key, on ? 'true' : 'false');
      if (!r.ok) return { ok: false, message: `GNOME did not accept the change: ${lastLine(r)}` };
      const v = await gs.get(g.schema, g.key);
      return { ok: true, on: g.isOn ? g.isOn(v) : v === 'true' };
    }
    const k = KDE_PREFS.find((p) => p.id === id);
    if (k) {
      let r;
      if (k.write) r = await k.write(on);
      else r = await run(kde('kwriteconfig'), ['--file', k.file, '--group', k.group, '--key', k.key, ...(k.onValue ? [on ? k.onValue : k.offValue] : ['--type', 'bool', on ? 'true' : 'false'])], { timeout: 15000 });
      if (!r.ok) return { ok: false, message: `Plasma did not accept the change: ${lastLine(r)}` };
      // Ask KWin to reload its settings (animations, night light).
      await run('dbus-send', ['--session', '--type=signal', '/KWin', 'org.kde.KWin.reloadConfig'], { timeout: 10000 });
      await run('dbus-send', ['--session', '--type=signal', '/KGlobalSettings', 'org.kde.KGlobalSettings.notifyChange', 'int32:0', 'int32:0'], { timeout: 10000 });
      return { ok: true, on };
    }
    return { ok: false, message: 'Unknown preference.' };
  }

  // ---- DNS (NetworkManager) ----
  async function activeConnections() {
    const r = await run('nmcli', ['-t', '-f', 'NAME,UUID,TYPE,DEVICE', 'connection', 'show', '--active'], { timeout: 20000 });
    if (!r.ok) return null;
    return String(r.stdout || '').split('\n').map((l) => l.split(/(?<!\\):/)).filter((c) => c.length >= 4 && /ethernet|wireless|wifi|vpn|wireguard/.test(c[2]) && c[3] && c[3] !== 'lo').map(([name, uuid, type, device]) => ({ name: name.replace(/\\:/g, ':'), uuid, type, device }));
  }
  async function dnsGet() {
    if (!sys().tools.nmcli) return { ok: false, message: 'NetworkManager (nmcli) was not found, so OpenCrate cannot change DNS on this system.' };
    const conns = await activeConnections();
    if (!conns) return { ok: false, message: 'Could not read your network connections.' };
    const adapters = [];
    for (const c of conns.filter((x) => !/vpn|wireguard/.test(x.type))) {
      const r = await run('nmcli', ['-g', 'ipv4.dns,ipv4.ignore-auto-dns', 'connection', 'show', c.uuid], { timeout: 20000 });
      const [dns = '', ignore = ''] = String(r.stdout || '').split('\n');
      const live = await run('nmcli', ['-g', 'IP4.DNS', 'device', 'show', c.device], { timeout: 20000 });
      adapters.push({ name: c.name, uuid: c.uuid, configured: dns.split(/[,\s]+/).filter(Boolean), ignoreAuto: /yes/.test(ignore), servers: String(live.stdout || '').split(/[\n|]+/).map((x) => x.trim()).filter(Boolean) });
    }
    const first = adapters[0];
    const provider = first && first.ignoreAuto ? (Object.entries(ctx.DNS_PROVIDERS).find(([id, p]) => id !== 'auto' && p.servers.length && p.servers.every((sv, i) => first.configured[i] === sv))?.[0] || 'auto') : 'auto';
    return { ok: true, provider, adapters: adapters.map((a) => ({ name: a.name, servers: a.servers })), providers: Object.entries(ctx.DNS_PROVIDERS).map(([id, p]) => ({ id, label: p.label, servers: p.servers })) };
  }
  async function dnsSet(_event, payload = {}) {
    const providerId = String(payload.provider || '');
    const provider = ctx.DNS_PROVIDERS[providerId];
    if (!provider) return { ok: false, message: 'Unknown DNS provider.' };
    if (!sys().tools.nmcli) return { ok: false, message: 'NetworkManager (nmcli) was not found.' };
    const conns = (await activeConnections() || []).filter((x) => !/vpn|wireguard/.test(x.type));
    if (!conns.length) return { ok: false, message: 'No active network connection was found.' };
    const failures = [];
    for (const c of conns) {
      const args = ['connection', 'modify', c.uuid, 'ipv4.dns', provider.servers.join(' '), 'ipv4.ignore-auto-dns', provider.servers.length ? 'yes' : 'no'];
      let r = await run('nmcli', args, { timeout: 30000 });
      if (!r.ok && /privilege|not authorized|permission/i.test(r.output || '')) {
        r = await runRoot(`nmcli ${args.map(sq).join(' ')} && nmcli device reapply ${sq(c.device)}`);
      } else if (r.ok) await run('nmcli', ['device', 'reapply', c.device], { timeout: 30000 });
      if (!r.ok) failures.push(`${c.name}: ${r.message || lastLine(r)}`);
    }
    if (failures.length) return { ok: false, declined: false, message: `Some connections were not changed: ${failures.join('; ')}` };
    return { ok: true, message: provider.servers.length ? `DNS set to ${provider.label} on ${conns.map((c) => c.name).join(', ')}.` : `DNS is automatic again on ${conns.map((c) => c.name).join(', ')}.` };
  }

  // ---- power profiles ----
  async function powerGet() {
    if (!sys().tools.powerprofilesctl) return { ok: true, linux: true, available: false, profiles: [], active: null, message: 'Power profiles need power-profiles-daemon or tuned-ppd, which this system does not have.' };
    const [list, get] = await Promise.all([run('powerprofilesctl', ['list'], { timeout: 15000 }), run('powerprofilesctl', ['get'], { timeout: 15000 })]);
    const profiles = [...String(list.stdout || '').matchAll(/^\s*\*?\s*([a-z-]+):\s*$/gm)].map((m) => m[1]).filter((p) => ['power-saver', 'balanced', 'performance'].includes(p));
    return { ok: true, linux: true, available: profiles.length > 0, profiles, active: String(get.stdout || '').trim() || null };
  }
  async function powerSet(_event, payload = {}) {
    const profile = String(payload?.profile || '');
    if (!['power-saver', 'balanced', 'performance'].includes(profile)) return { ok: false, message: 'Unknown power profile.' };
    const r = await run('powerprofilesctl', ['set', profile], { timeout: 20000 });
    return r.ok ? { ok: true, message: `Power profile set to ${profile}.` } : { ok: false, message: `The power profile could not be changed: ${lastLine(r)}` };
  }

  // ---- browser opening (plugin store pages) ----
  const BROWSERS = {
    firefox: { bins: ['firefox', 'firefox-esr'], flatpak: 'org.mozilla.firefox' },
    chrome: { bins: ['google-chrome-stable', 'google-chrome'], flatpak: 'com.google.Chrome' },
    edge: { bins: ['microsoft-edge-stable', 'microsoft-edge'], flatpak: 'com.microsoft.Edge' },
    brave: { bins: ['brave-browser', 'brave'], flatpak: 'com.brave.Browser' },
    vivaldi: { bins: ['vivaldi-stable', 'vivaldi'], flatpak: 'com.vivaldi.Vivaldi' },
    opera: { bins: ['opera'], flatpak: 'com.opera.Opera' }
  };
  async function openInBrowser(_event, payload = {}) {
    const b = BROWSERS[String(payload?.browser || '').toLowerCase()];
    let target; try { target = new URL(String(payload?.url || '')); } catch { return { ok: false, message: 'Invalid address.' }; }
    if (!b || target.protocol !== 'https:' || !ctx.EXTENSION_STORE_HOSTS.has(target.hostname.toLowerCase())) return { ok: false, message: 'Browser or extension-store URL is not approved.' };
    const bin = b.bins.map((x) => which(x)).find(Boolean);
    let cmd; let args;
    if (bin) { cmd = bin; args = [target.toString()]; }
    else if (sys().tools.flatpak && (await flatpak.list()).some((f) => f.application === b.flatpak)) { cmd = 'flatpak'; args = ['run', b.flatpak, target.toString()]; }
    else { await ctx.shell.openExternal(target.toString()); return { ok: true, message: 'That browser was not found, so the page opened in your default browser.' }; }
    try { const child = spawn(cmd, args, { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref(); return { ok: true }; } catch (error) { return { ok: false, message: error.message }; }
  }

  // ---- OpenCrate itself ----
  function installKind() {
    if (process.env.APPIMAGE && fs.existsSync(process.env.APPIMAGE)) return 'appimage';
    if (fs.existsSync('/var/lib/dpkg/info/opencrate.list')) return 'deb';
    if (process.execPath.startsWith('/opt/') && which('rpm')) return 'rpm';
    return 'unknown';
  }
  function scheduleDataRemoval(dir) {
    const resolved = path.resolve(dir);
    if (!insideHome(resolved) || !/opencrate/i.test(path.basename(resolved))) return false;
    const script = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; rm -rf -- ${sq(resolved)}`;
    try { const child = spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' }); child.unref(); return true; } catch { return false; }
  }
  async function uninstallSelf(_event, options = {}) {
    const keep = Boolean(options?.keepSettings); const kind = installKind();
    const userData = ctx.app.getPath('userData');
    let removedProgram = false; let note = '';
    if (options?.removeProgramFiles !== false) {
      if (kind === 'appimage') { try { await ctx.shell.trashItem(process.env.APPIMAGE); removedProgram = true; } catch (error) { return { ok: false, message: `The AppImage could not be moved to the Trash: ${error.message}` }; } }
      else if (kind === 'deb' || kind === 'rpm') {
        const f = sys().family;
        const script = kind === 'deb' ? 'apt-get remove -y opencrate' : (f === 'suse' ? 'zypper --non-interactive remove opencrate' : (which('dnf') ? 'dnf remove -y opencrate' : 'rpm -e opencrate'));
        const r = await runRoot(script);
        if (!r.ok) return { ok: false, declined: r.declined, message: r.message || `OpenCrate's package could not be removed. ${lastLine(r)}` };
        removedProgram = true;
      } else note = ' OpenCrate is running from source, so only its data was removed.';
    }
    try { fs.rmSync(homePath('.config', 'autostart', 'opencrate.desktop'), { force: true }); } catch { /* none */ }
    if (removedProgram) await removeShortcuts();
    if (!keep) scheduleDataRemoval(userData);
    setTimeout(() => ctx.app.quit(), 400);
    return { ok: true, message: `OpenCrate is closing.${removedProgram ? ' The program was removed.' : ''}${keep ? ' Your settings were kept.' : ' Your settings, history and logs will be deleted.'}${note}` };
  }
  function setStartup(enabled, checkUpdates = true) {
    const dir = homePath('.config', 'autostart'); const file = path.join(dir, 'opencrate.desktop');
    if (!enabled) { try { fs.rmSync(file, { force: true }); } catch { /* none */ } return { ok: true }; }
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=OpenCrate\nComment=${checkUpdates ? 'Check for app updates at sign-in' : 'Open OpenCrate at sign-in'}\nExec=${launchCommand([checkUpdates ? '--opencrate-startup-check' : '--opencrate-login'])}\nIcon=${shortcutIcon()}\nX-GNOME-Autostart-enabled=true\nNoDisplay=false\n`);
      return { ok: true };
    } catch (error) { return { ok: false, message: error.message }; }
  }

  // ---- shortcuts: app menu entry, desktop shortcut, dock pin ----
  // The .deb and .rpm already put OpenCrate in the app menu (/usr/share/applications/opencrate.desktop).
  // An AppImage or a source checkout has no menu entry, and no Linux package puts icons on the desktop,
  // so OpenCrate offers these itself and creates the menu entry and desktop shortcut once on first run.
  const DESKTOP_ID = 'opencrate.desktop';
  const USER_MENU_FILE = path.join(DESKTOP_DIR_USER, DESKTOP_ID);
  const USER_ICON_FILE = homePath('.local', 'share', 'icons', 'hicolor', '512x512', 'apps', 'opencrate.png');
  // Desktop Entry spec quoting: double quotes, with " ` $ \ escaped.
  function dq(value) { const v = String(value).replace(/[\u0000-\u001f]/g, ''); return /[\s"'`$\;&|<>()*?#~=%]/.test(v) ? `"${v.replace(/(["`$\\])/g, '\\$1')}"` : v; }
  function launchCommand(extra = []) {
    const parts = [process.env.APPIMAGE && fs.existsSync(process.env.APPIMAGE) ? process.env.APPIMAGE : process.execPath];
    if (!ctx.app.isPackaged) parts.push(ctx.app.getAppPath());
    return [...parts, ...extra].map(dq).join(' ');
  }
  // The package's own entry: normally opencrate.desktop, otherwise any system entry that starts this executable.
  function systemMenuFile() {
    const named = DESKTOP_DIRS_SYSTEM.map((d) => path.join(d, DESKTOP_ID)).find((f) => fs.existsSync(f));
    if (named) return named;
    if (!process.execPath.startsWith('/opt/') && !process.execPath.startsWith('/usr/')) return null;
    for (const file of DESKTOP_DIRS_SYSTEM.flatMap(listDesktopFiles)) { try { if (execProgram(parseDesktopEntry(readText(file)).Exec) === process.execPath) return file; } catch { /* skip */ } }
    return null;
  }
  const dockId = () => { const f = systemMenuFile(); return f ? path.basename(f) : DESKTOP_ID; };
  function systemIconExists() {
    try { return fs.readdirSync('/usr/share/icons/hicolor').some((size) => fs.existsSync(path.join('/usr/share/icons/hicolor', size, 'apps', 'opencrate.png'))); } catch { return false; }
  }
  function shortcutIcon() {
    if (systemIconExists()) return 'opencrate';
    try {
      if (!fs.existsSync(USER_ICON_FILE)) { fs.mkdirSync(path.dirname(USER_ICON_FILE), { recursive: true }); fs.writeFileSync(USER_ICON_FILE, fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'opencrate.png'))); }
      return USER_ICON_FILE;
    } catch { return 'opencrate'; }
  }
  function shortcutEntry() {
    return ['[Desktop Entry]', 'Type=Application', 'Version=1.0', 'Name=OpenCrate', 'GenericName=App manager',
      'Comment=Discover, install and maintain apps', `Exec=${launchCommand()}`, `Icon=${shortcutIcon()}`, 'Terminal=false',
      'Categories=Utility;System;PackageManager;', 'Keywords=apps;install;update;software;flatpak;', 'StartupWMClass=OpenCrate',
      'StartupNotify=true', 'X-OpenCrate-Managed=true', ''].join('\n');
  }
  function desktopDir() {
    const conf = readText(homePath('.config', 'user-dirs.dirs'));
    const m = /^XDG_DESKTOP_DIR="?([^"\n]*)"?/m.exec(conf || '');
    let dir = m ? m[1].replace(/^\$HOME/, HOME) : homePath('Desktop');
    if (!path.isAbsolute(dir) || path.resolve(dir) === HOME || !insideHome(dir)) dir = homePath('Desktop');
    return dir;
  }
  // Plain GNOME (Fedora, Arch, Debian) shows no desktop icons; Ubuntu and others add an extension that does.
  function desktopIconsShown() {
    if (sys().desktop !== 'gnome') return true;
    const roots = ['/usr/share/gnome-shell/extensions', homePath('.local', 'share', 'gnome-shell', 'extensions')];
    return roots.some((r) => { try { return fs.readdirSync(r).some((n) => /^(ding|gtk4-ding|desktopicons-neo|desktop-icons)@/.test(n)); } catch { return false; } });
  }
  function desktopShortcutFile() { return path.join(desktopDir(), 'OpenCrate.desktop'); }
  function isManaged(file) { try { return parseDesktopEntry(readText(file))['X-OpenCrate-Managed'] === 'true'; } catch { return false; } }
  async function trustLauncher(file) {
    // GNOME's desktop icons only start a launcher that is executable and marked trusted ("Allow Launching").
    try { fs.chmodSync(file, 0o755); } catch { /* best effort */ }
    if (which('gio')) await run('gio', ['set', '-t', 'string', file, 'metadata::trusted', 'true'], { timeout: 10000 });
  }
  function writeLauncher(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.opencrate-tmp`; fs.writeFileSync(tmp, shortcutEntry(), { mode: 0o755 }); fs.renameSync(tmp, file);
  }
  function parseFavorites(text) { const list = []; const re = /'((?:[^'\\]|\\.)*)'/g; let m; while ((m = re.exec(String(text || '')))) list.push(m[1].replace(/\\(.)/g, '$1')); return list; }
  function formatFavorites(list) { return `[${list.map((x) => `'${x.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(', ')}]`; }
  const dockSupported = () => sys().desktop === 'gnome' && sys().tools.gsettings;
  async function dockPinned() { if (!dockSupported()) return false; return parseFavorites(await gs.get('org.gnome.shell', 'favorite-apps')).includes(dockId()); }
  async function shortcutsGet() {
    const pkgMenu = Boolean(systemMenuFile());
    const dir = desktopDir();
    return {
      ok: true, supported: true, desktopEnvironment: DESKTOP_LABEL[sys().desktop] || sys().desktop,
      menu: { on: pkgMenu || fs.existsSync(USER_MENU_FILE), managedByPackage: pkgMenu },
      desktop: { on: fs.existsSync(desktopShortcutFile()), available: fs.existsSync(dir), folder: dir, iconsShown: desktopIconsShown() },
      dock: { supported: dockSupported(), on: await dockPinned() }
    };
  }
  async function shortcutSet(target, enabled) {
    try {
      if (target === 'menu') {
        if (systemMenuFile()) return { ok: true, message: 'Your OpenCrate package already adds it to the app menu.' };
        if (enabled) writeLauncher(USER_MENU_FILE); else if (isManaged(USER_MENU_FILE)) fs.rmSync(USER_MENU_FILE, { force: true });
        if (which('update-desktop-database')) run('update-desktop-database', [DESKTOP_DIR_USER], { timeout: 15000 }).catch(() => {});
        return { ok: true, message: enabled ? 'OpenCrate is in your app menu. Search for it with the Super key.' : 'OpenCrate was removed from your app menu.' };
      }
      if (target === 'desktop') {
        const file = desktopShortcutFile();
        if (!enabled) { if (isManaged(file)) fs.rmSync(file, { force: true }); return { ok: true, message: 'The desktop shortcut was removed.' }; }
        if (!fs.existsSync(path.dirname(file))) return { ok: false, message: `Your desktop folder (${path.dirname(file)}) does not exist.` };
        writeLauncher(file); await trustLauncher(file);
        return { ok: true, message: 'A shortcut was added to your desktop.' };
      }
      if (target === 'dock') {
        if (!dockSupported()) return { ok: false, message: 'Pinning to the dock is available on GNOME. On other desktops, right-click OpenCrate in the app menu or taskbar to pin it.' };
        if (enabled && !systemMenuFile() && !fs.existsSync(USER_MENU_FILE)) writeLauncher(USER_MENU_FILE);
        const list = parseFavorites(await gs.get('org.gnome.shell', 'favorite-apps'));
        const id = dockId(); const next = enabled ? (list.includes(id) ? list : [...list, id]) : list.filter((x) => x !== id);
        const r = await gs.set('org.gnome.shell', 'favorite-apps', formatFavorites(next));
        if (!r.ok) return { ok: false, message: `GNOME did not accept the change: ${lastLine(r)}` };
        return { ok: true, message: enabled ? 'OpenCrate is pinned to your dock.' : 'OpenCrate was unpinned from your dock.' };
      }
      return { ok: false, message: 'Unknown shortcut.' };
    } catch (error) { return { ok: false, message: error.message }; }
  }
  // Runs at every start of an installed build: first run creates the menu entry and desktop shortcut
  // (like the Windows installer does); later runs only repair OpenCrate's own launchers, e.g. after the AppImage moved.
  async function ensureShortcuts() {
    if (!ctx.app.isPackaged) return;
    const store = ctx.getStore(); store.preferences = store.preferences || {};
    if (!store.preferences.linuxShortcutsSetUp) {
      store.preferences.linuxShortcutsSetUp = true; ctx.saveStore();
      if (!systemMenuFile()) await shortcutSet('menu', true);
      if (fs.existsSync(desktopDir())) await shortcutSet('desktop', true);
      return;
    }
    const expected = `Exec=${launchCommand()}`;
    for (const file of [USER_MENU_FILE, desktopShortcutFile()]) {
      if (fs.existsSync(file) && isManaged(file) && !readText(file).split('\n').includes(expected)) { try { writeLauncher(file); if (file !== USER_MENU_FILE) await trustLauncher(file); } catch { /* best effort */ } }
    }
  }
  async function removeShortcuts() {
    for (const file of [USER_MENU_FILE, desktopShortcutFile()]) if (isManaged(file)) { try { fs.rmSync(file, { force: true }); } catch { /* none */ } }
    try { fs.rmSync(USER_ICON_FILE, { force: true }); } catch { /* none */ }
    if (dockSupported()) { try { const list = parseFavorites(await gs.get('org.gnome.shell', 'favorite-apps')); const id = dockId(); if (list.includes(id)) await gs.set('org.gnome.shell', 'favorite-apps', formatFavorites(list.filter((x) => x !== id))); } catch { /* none */ } }
  }

  // ---- system status ----
  function status() {
    const s = sys();
    return {
      supported: s.supportLevel !== 'none', platform: 'linux', winget: false,
      flatpak: s.tools.flatpak, packageManager: s.packageManager, distro: s,
      message: s.supportLevel === 'none' ? supportSummary(s) : `${s.prettyName} · ${s.tools.flatpak ? 'Flatpak ready' : 'Flatpak not installed'}${s.packageManager ? ` · ${s.packageManager}` : ''}`
    };
  }

  const handlers = {
    'system:status': async () => status(),
    'installer:run': installApp,
    'installed:scan': async () => scanInstalled(),
    'updates:scan': async () => scanUpdates(),
    'package:versions': async (_e, payload = {}) => {
      const ref = parsePackageId(payload.packageId);
      if (!ref) return { ok: false, versions: [], message: 'Unknown package.' };
      if (ref.kind === 'flatpak') { const f = (await flatpak.list()).find((x) => x.application === ref.app && x.installation === ref.scope); return { ok: true, versions: f ? [{ version: f.version || 'Unknown', source: 'flatpak' }] : [] }; }
      if (ref.kind === 'pkg') { const v = (await pm.versions([ref.name])).get(ref.name); return { ok: true, versions: v ? [{ version: v, source: sys().packageManager }] : [] }; }
      return { ok: true, versions: [] };
    },
    'package:action': async (_e, payload = {}) => {
      const action = ['repair', 'update', 'uninstall'].includes(payload.action) ? payload.action : null;
      if (!action) return { ok: false, message: 'Unsupported package action.' };
      const result = await packageAction(action, payload.packageId, {}, ctx.normalizeOperationId(payload.operationId));
      if (action === 'uninstall' && result.ok) ctx.rememberUninstall(payload);
      return result;
    },
    'package:rollback': async () => ({ ok: false, message: 'Restoring an older version is not available on Linux. Use a Timeshift/Snapper snapshot, or "flatpak update --commit" for Flatpaks.' }),
    'installed:uninstall-registry': removeLauncher,
    'installed:force-remove': removeLauncher,
    'installed:find-reinstallers': async () => ({ ok: true, items: [], message: 'On Linux, apps come back only if a package or your distribution reinstalls them; check your package manager history.' }),
    'installed:launch': launch,
    'system:open-tool': async (_e, tool) => { if (tool === 'startup') { const dir = homePath('.config', 'autostart'); fs.mkdirSync(dir, { recursive: true }); const error = await ctx.shell.openPath(dir); return { ok: !error, message: error || '' }; } return { ok: false, message: 'This tool is part of Windows.' }; },
    'leftovers:scan': leftoversScan,
    'leftovers:scan-many': leftoversScanMany,
    'leftovers:remove': leftoversRemove,
    'leftovers:open-backups': async () => { const error = await ctx.shell.openPath(userTrash); return { ok: !error, message: error || '' }; },
    'cleanup:get': async () => { const store = ctx.getStore(); return { items: cleanupTargets().map(({ dirs, exclude, ...t }) => t), autoCleanup: store.preferences.autoCleanup || 'off', autoCleanupConfirm: store.preferences.autoCleanupConfirm || 'ask', lastAutoCleanupAt: store.preferences.lastAutoCleanupAt || null, platform: 'linux' }; },
    'cleanup:scan': cleanupScan,
    'cleanup:run': cleanupRun,
    'debloat:get': async () => debloatGet(),
    'debloat:apply': debloatApply,
    'debloat:undo': debloatUndo,
    'tweaks:apply-system': debloatApply,
    'prefs:get': async () => prefsGet(),
    'prefs:set': prefsSet,
    'system:set-mpo': async () => ({ ok: false, message: 'Multiplane overlay is a Windows setting.' }),
    'system:get-dns': async () => dnsGet(),
    'system:set-dns': dnsSet,
    'system:get-power-plan': async () => powerGet(),
    'system:power-plan': powerSet,
    'system:open-apps-settings': async () => {
      const s = sys(); const candidates = /** @type {Array<[string, string[]]>} */ (s.desktop === 'kde' ? [['plasma-discover', []], ['systemsettings', []]] : [['gnome-software', []], ['gnome-control-center', ['applications']], ['mintinstall', []], ['plasma-discover', []]]);
      for (const [cmd, args] of candidates) if (which(cmd)) { const child = spawn(cmd, args, { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref(); return { ok: true }; }
      return { ok: false, message: 'No software centre was found. Use your package manager instead.' };
    },
    'browser:open-url': openInBrowser,
    'extensions:browsers': async () => ({ ok: true, supported: false, browsers: {}, added: {} }),
    'extensions:add-to-browser': async () => ({ ok: false, message: 'On Linux, add plugins from each browser\'s store page.' }),
    'extensions:remove-from-browser': async () => ({ ok: false, message: 'On Linux, remove plugins in the browser\'s extension settings.' }),
    'dialog:pick-directory': async () => ({ ok: false, canceled: true, message: 'Install destinations are chosen by Flatpak and your package manager on Linux.' }),
    'install-folder:create': async () => ({ ok: false, message: 'Install destinations are chosen by Flatpak and your package manager on Linux.' }),
    'install-folder:rename': async () => ({ ok: false, message: 'Install destinations are chosen by Flatpak and your package manager on Linux.' }),
    'settings:move-data': async () => ({ ok: false, message: 'Moving OpenCrate\'s data folder is available on Windows only. On Linux it lives in ~/.config/OpenCrate.' }),
    'app:uninstall': uninstallSelf,
    'shortcuts:get': async () => shortcutsGet(),
    'shortcuts:set': async (_e, payload = {}) => {
      const target = ['menu', 'desktop', 'dock'].includes(payload?.target) ? payload.target : null;
      if (!target) return { ok: false, message: 'Unknown shortcut.' };
      const result = await shortcutSet(target, payload.enabled === true);
      return { ...result, state: await shortcutsGet() };
    }
  };

  const systemTools = createLinuxSystemTools({ run, runRoot, sys, which, readText, parseDesktopEntry, homePath, stepResults, lastLine, shell: ctx.shell, log, root: ctx.sysRoot || '' });
  Object.assign(handlers, systemTools.handlers);
  const insights = createLinuxInsights({ run, which, readText, startupEntries: systemTools.startupEntries, homePath, root: ctx.sysRoot || '' });
  Object.assign(handlers, insights.handlers);
  const vms = createLinuxVms({ run, which, homePath, sys, log, shell: ctx.shell });
  Object.assign(handlers, vms.handlers);
  const apps = createLinuxApps({ run, runRoot, sys, homePath, parsePackageId, getStore: ctx.getStore, saveStore: ctx.saveStore, stepResults });
  Object.assign(handlers, apps.handlers);
  const sources = createLinuxSources({ run, runRoot, sys, homePath, root: ctx.sysRoot || '', getCatalog: () => ctx.catalog || { apps: [] }, logAction: (packageId, text) => notifyRenderer('package-action:log', { packageId, action: 'swap', text }) });
  Object.assign(handlers, sources.handlers);

  return { handlers, systemTools, insights, vms, apps, sources, catalogChanged: indexCatalog, detect: sys, rootScriptFor, __setSystem: (value) => { system = value; }, status, scanInstalled, scanUpdates, packageAction, parsePackageId, installKind, setStartup, ensureShortcuts, shortcutsGet, shortcutSet, parseFavorites, formatFavorites, desktopEntryQuote: dq, cleanupTargets, flatpak, pm, supportSummary: () => supportSummary(sys()), resetDetection: () => { system = null; } };
}

// ---------- parsers (exported for tests) ----------
function parseAptUpgradable(text) {
  return String(text || '').split('\n').map((l) => /^([^/\s]+)\/\S+\s+(\S+)\s+\S+\s+\[upgradable from: ([^\]]+)\]/.exec(l.trim())).filter(Boolean).map((m) => ({ name: m[1], available: m[2], current: m[3] }));
}
function parseDnfUpdates(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (/^(Obsoleting|Security|Last metadata|Upgrades)/i.test(line.trim())) { if (/^Obsoleting/i.test(line.trim())) break; continue; }
    const m = /^(\S+)\.(x86_64|noarch|i686|aarch64|ppc64le|s390x)\s+(\S+)\s+\S+/.exec(line.trim());
    if (m) out.push({ name: m[1], available: m[3] });
  }
  return out;
}
function parsePacmanUpdates(text) {
  return String(text || '').split('\n').map((l) => /^(\S+)\s+(\S+)\s+->\s+(\S+)/.exec(l.trim())).filter(Boolean).map((m) => ({ name: m[1], current: m[2], available: m[3] }));
}
function parseZypperUpdates(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const cols = line.split('|').map((c) => c.trim());
    if (cols.length >= 6 && cols[0] === 'v') out.push({ name: cols[2], current: cols[3], available: cols[4] });
  }
  return out;
}

module.exports = { createLinuxBackend, detectSystem, parseDesktopEntry, execProgram, parseAptUpgradable, parseDnfUpdates, parsePacmanUpdates, parseZypperUpdates, familyFor, desktopFor, sq, parseKeyValue };
