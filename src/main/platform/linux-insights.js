'use strict';
// OpenCrate 1.6.2 — Linux boot & startup impact and the privacy dashboard.
//
// Boot impact uses systemd's own measurements: `systemd-analyze` (time per boot phase),
// `systemd-analyze blame` (how long each service took to start), the critical chain (what the
// desktop actually waited for) and the user session's blame, where desktop autostart apps run
// as app-…@autostart.service units, so their start-up time can be shown next to their switch.
//
// The privacy dashboard covers Flatpak apps, which are sandboxed: camera and location access
// granted through the desktop's permission prompts (the portal permission store), and the
// sandbox permissions an app was given when installed (all devices → camera, sound socket →
// microphone, home folder). What is using the camera or microphone right now comes from open
// /dev/video* devices and PipeWire/PulseAudio recording streams. Apps from distribution packages
// are not sandboxed, which the dashboard says plainly.
const fs = require('node:fs');
const path = require('node:path');

const UNIT = /^[A-Za-z0-9@._:\\-]{1,200}$/;
const APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/;

/** "1min 2.345s", "512ms", "1h 3min", "13.003s", "120us" → milliseconds */
function parseDuration(text) {
  let ms = 0; let matched = false;
  for (const m of String(text || '').matchAll(/([\d.]+)\s*(h|min|ms|us|µs|s)\b/g)) {
    const v = Number(m[1]); if (!Number.isFinite(v)) continue; matched = true;
    ms += m[2] === 'h' ? v * 3600000 : m[2] === 'min' ? v * 60000 : m[2] === 's' ? v * 1000 : m[2] === 'ms' ? v : v / 1000;
  }
  return matched ? Math.round(ms) : null;
}
const DURATION = '((?:[\\d.]+\\s*(?:h|min|ms|us|µs|s)\\s*)+)';

function parseAnalyzeTime(text) {
  const out = String(text || '');
  if (/not yet finished|Bootup is not yet/i.test(out)) return { finished: false, phases: [], totalMs: null };
  const phases = [];
  for (const m of out.matchAll(new RegExp(`${DURATION}\\((firmware|loader|kernel|initrd|userspace)\\)`, 'g'))) phases.push({ key: m[2], ms: parseDuration(m[1]) });
  const total = new RegExp(`=\\s*${DURATION}`).exec(out);
  const target = new RegExp(`(\\S+\\.target) reached after ${DURATION}in userspace`).exec(out);
  return { finished: phases.length > 0, phases, totalMs: total ? parseDuration(total[1]) : phases.reduce((s, p) => s + (p.ms || 0), 0) || null, target: target ? { unit: target[1], ms: parseDuration(target[2]) } : null };
}
function parseBlame(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const m = new RegExp(`^\\s*${DURATION}\\s+(\\S+)\\s*$`).exec(line);
    if (m && UNIT.test(m[2])) rows.push({ unit: m[2], ms: parseDuration(m[1]) });
  }
  return rows;
}
function parseCriticalChain(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const m = /([A-Za-z0-9@._:\\-]+\.(?:service|target|mount|device|socket|scope|slice|swap|path|timer))\s+(?:@((?:[\d.]+\s*(?:h|min|ms|us|µs|s)\s*)+))?\s*(?:\+((?:[\d.]+\s*(?:h|min|ms|us|µs|s)\s*)+))?/.exec(line);
    if (m && (m[2] || m[3])) rows.push({ unit: m[1], atMs: parseDuration(m[2]), tookMs: m[3] ? parseDuration(m[3]) : 0 });
  }
  return rows;
}
/** app-org.gnome.Evolution\x2dalarm\x2dnotify@autostart.service → org.gnome.Evolution-alarm-notify.desktop */
function autostartIdFromUnit(unit) {
  const m = /^app-(.+)@autostart\.service$/.exec(String(unit || ''));
  if (!m) return null;
  return `${m[1].replace(/\\x([0-9a-fA-F]{2})/g, (_x, h) => String.fromCharCode(parseInt(h, 16)))}.desktop`;
}

// Short explanations for units that commonly show up at the top of the list.
/** @type {Array<[RegExp, string]>} */
const UNIT_NOTES = [
  [/^(NetworkManager|systemd-networkd)-wait-online\.service$/, 'Waits for the network before boot continues. Desktops rarely need it; you can turn it off under Background services.'],
  [/^plymouth-quit-wait\.service$/, 'The boot splash waiting for the login screen. Its time overlaps everything else, so it is not a delay of its own.'],
  [/^(snapd|snapd\.seeded)\.service$|^snap-/, 'Ubuntu’s Snap system preparing Snap apps.'],
  [/^dev-.*\.device$/, 'Waiting for a disk or partition to appear — usually firmware or hardware.'],
  [/^systemd-fsck/, 'A file-system check. It runs now and then and makes that boot slower.'],
  [/^(apt-daily|dnf-makecache|packagekit|fwupd-refresh)/, 'Checking for software updates in the background.'],
  [/^docker|^containerd|^libvirtd|^virtqemud/, 'A developer service. If you rarely use it, it can start on demand instead.'],
  [/^cups/, 'Printing. Turn it off under Background services if you never print.'],
  [/^bluetooth/, 'Bluetooth. Turn it off under Background services if you have no Bluetooth devices.'],
  [/^(ModemManager|avahi-daemon)/, 'An optional service you can turn off under Background services.']
];

function createLinuxInsights(deps) {
  const { run, which, readText, startupEntries, homePath } = deps;
  const ROOT = deps.root || '';
  const P = (p) => (ROOT ? path.join(ROOT, p) : p);

  async function describeUnits(units, user) {
    if (!units.length) return new Map();
    const r = await run('systemctl', [...(user ? ['--user'] : []), 'show', '-p', 'Id', '-p', 'Description', '--', ...units], { timeout: 15000, maxOutput: 256 * 1024 });
    const out = new Map();
    for (const block of String(r.stdout || r.output || '').split(/\n\s*\n/)) { const kv = {}; for (const l of block.split('\n')) { const i = l.indexOf('='); if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1); } if (kv.Id) out.set(kv.Id, kv.Description || ''); }
    return out;
  }

  async function bootImpact() {
    if (!which('systemd-analyze')) return { ok: false, platform: 'linux', message: 'This system does not use systemd, so boot times are not available.' };
    const [time, blame, chain, userBlame] = await Promise.all([
      run('systemd-analyze', ['time'], { timeout: 20000 }),
      run('systemd-analyze', ['blame', '--no-pager'], { timeout: 20000, maxOutput: 512 * 1024 }),
      run('systemd-analyze', ['critical-chain', '--no-pager'], { timeout: 20000, maxOutput: 128 * 1024 }),
      run('systemd-analyze', ['--user', 'blame', '--no-pager'], { timeout: 20000, maxOutput: 256 * 1024 })
    ]);
    const t = parseAnalyzeTime(`${time.stdout || time.output || ''}`);
    if (!t.finished) return { ok: true, platform: 'linux', finished: false, message: 'The system is still starting up. Boot times appear once start-up has finished.' };
    const system = parseBlame(blame.stdout || blame.output);
    const user = parseBlame(userBlame.stdout || userBlame.output);
    const critical = parseCriticalChain(chain.stdout || chain.output).slice(0, 12);
    const top = system.filter((r) => r.ms >= 300).slice(0, 12);
    const names = await describeUnits(top.map((r) => r.unit), false);
    const phaseLabel = { firmware: 'Firmware (BIOS/UEFI)', loader: 'Boot menu', kernel: 'Kernel', initrd: 'Early start-up', userspace: 'System services' };
    const tips = [];
    const ph = Object.fromEntries(t.phases.map((p) => [p.key, p.ms]));
    if (ph.firmware > 10000) tips.push('The firmware takes over 10 seconds before Linux even starts. Look for “Fast Boot” in your BIOS/UEFI settings.');
    if (ph.loader > 4000) tips.push('The boot menu waits several seconds. Lowering its timeout (GRUB_TIMEOUT) speeds up every boot.');
    const wait = system.find((r) => /-wait-online\.service$/.test(r.unit));
    if (wait && wait.ms > 3000) tips.push('Boot waits for the network. On a desktop or laptop you can usually turn “Wait for the network at boot” off below.');
    const criticalUnits = new Set(critical.map((c) => c.unit));
    const appImpact = {};
    for (const r of user) { const id = autostartIdFromUnit(r.unit); if (id) appImpact[id] = { ms: r.ms }; }
    // Autostart apps not started through systemd have no measurement; list what we could match.
    let unmatched = 0;
    try { const entries = startupEntries ? startupEntries() : []; unmatched = entries.filter((e) => e.enabled && !appImpact[e.id]).length; } catch { /* optional */ }
    let lastBoot = null;
    try { const up = Number(String(readText(P('/proc/uptime')) || '').split(/\s+/)[0]); if (Number.isFinite(up) && up > 0) lastBoot = new Date(Date.now() - up * 1000).toISOString(); } catch { /* optional */ }
    return {
      ok: true, platform: 'linux', finished: true, lastBoot,
      totalMs: t.totalMs, phases: t.phases.map((p) => ({ ...p, label: phaseLabel[p.key] || p.key })),
      target: t.target,
      slowest: top.map((r) => ({ kind: 'service', unit: r.unit, name: names.get(r.unit) || r.unit, ms: r.ms, critical: criticalUnits.has(r.unit), note: (UNIT_NOTES.find(([re]) => re.test(r.unit)) || [])[1] || '' })),
      critical,
      serviceImpact: Object.fromEntries(system.map((r) => [r.unit, { ms: r.ms, critical: criticalUnits.has(r.unit) }])),
      appImpact, unmeasuredApps: unmatched,
      tips,
      note: 'Measured by systemd for the current boot. Services start in parallel, so their times overlap: what the desktop actually waited for is marked “on the critical path”.'
    };
  }

  // ---------------------------------------------------------------- privacy
  function parsePermissionTable(text) {
    const rows = [];
    for (const line of String(text || '').split('\n')) {
      if (!line.trim() || /^Table\s+Object/i.test(line.trim())) continue;
      const f = line.split('\t').length >= 4 ? line.split('\t').map((x) => x.trim()) : line.trim().split(/\s+/);
      const [table, object, app, perms, ...data] = f;
      if (!table || !object || !app || !APP_ID.test(app)) continue;
      rows.push({ table, object, app, perms: String(perms || ''), data: data.join(' ') });
    }
    return rows;
  }
  function parseMetadataPermissions(text) {
    const out = { sockets: [], devices: [], filesystems: [] };
    let inContext = false;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (line.startsWith('[')) { inContext = line === '[Context]'; continue; }
      if (!inContext) continue;
      const m = /^(sockets|devices|filesystems)=(.*)$/.exec(line);
      if (m) out[m[1]] = m[2].split(';').map((x) => x.trim()).filter(Boolean);
    }
    return out;
  }
  function parseSourceOutputs(text) {
    const apps = [];
    for (const block of String(text || '').split(/\n(?=Source Output #)/)) {
      if (!/^Source Output #/m.test(block)) continue;
      const prop = (key) => { const m = new RegExp(`${key.replace(/\./g, '\\.')}\\s*=\\s*"([^"]*)"`).exec(block); return m ? m[1] : ''; };
      if (/\.monitor\b/.test(prop('target.object') || prop('node.target')) || /peak detect|pavucontrol|easyeffects/i.test(`${prop('media.name')} ${prop('application.name')}`)) continue;
      const name = prop('application.name') || prop('application.process.binary');
      if (name) apps.push({ name, appId: prop('pipewire.access.portal.app_id') || prop('application.id') || '' });
    }
    return apps;
  }
  function processName(pid) {
    try {
      const cgroup = fs.readFileSync(P(`/proc/${pid}/cgroup`), 'utf8');
      const flat = /app-flatpak-([A-Za-z0-9._-]+?)-\d+\.scope/.exec(cgroup);
      if (flat) return { appId: flat[1], name: flat[1] };
    } catch { /* gone */ }
    try { return { appId: '', name: fs.readFileSync(P(`/proc/${pid}/comm`), 'utf8').trim() }; } catch { return null; }
  }
  function cameraUsers() {
    const devices = new Set();
    try { for (const f of fs.readdirSync(P('/dev'))) if (/^video\d+$/.test(f)) devices.add(`/dev/${f}`); } catch { /* none */ }
    if (!devices.size) return { hasCamera: false, users: [] };
    const users = new Map();
    let pids = [];
    try { pids = fs.readdirSync(P('/proc')).filter((p) => /^\d+$/.test(p)); } catch { /* none */ }
    for (const pid of pids) {
      let fds = [];
      try { fds = fs.readdirSync(P(`/proc/${pid}/fd`)); } catch { continue; } // other users' processes
      for (const fd of fds) {
        let target = '';
        try { target = fs.readlinkSync(P(`/proc/${pid}/fd/${fd}`)); } catch { continue; }
        if (devices.has(target)) { const who = processName(pid); if (who) users.set(who.appId || who.name, who); break; }
      }
    }
    return { hasCamera: true, users: [...users.values()] };
  }

  async function privacy() {
    const result = { ok: true, platform: 'linux', flatpak: Boolean(which('flatpak')), apps: [], inUse: { camera: [], microphone: [] }, hasCamera: false };
    const cam = cameraUsers();
    result.hasCamera = cam.hasCamera; result.inUse.camera = cam.users.map((u) => u.name);
    if (which('pactl')) {
      const r = await run('pactl', ['list', 'source-outputs'], { timeout: 8000, maxOutput: 512 * 1024 });
      result.inUse.microphone = [...new Set(parseSourceOutputs(r.stdout || r.output).map((a) => a.name))];
    }
    if (!result.flatpak) return { ...result, note: 'Flatpak is not installed. Apps from your distribution’s packages are not sandboxed: they can use the camera and microphone without asking.' };
    const [listR, permsR] = await Promise.all([
      run('flatpak', ['list', '--app', '--columns=application,name'], { timeout: 30000, maxOutput: 512 * 1024 }),
      run('flatpak', ['permissions'], { timeout: 20000, maxOutput: 512 * 1024 })
    ]);
    const apps = String(listR.stdout || listR.output || '').split('\n').map((l) => l.split('\t')).filter(([id]) => APP_ID.test(String(id || '').trim())).map(([id, name]) => ({ id: id.trim(), name: (name || id).trim() }));
    const table = parsePermissionTable(permsR.stdout || permsR.output);
    const byApp = new Map(apps.map((a) => [a.id, { ...a, camera: null, microphone: null, location: null, home: false, devices: false }]));
    for (const row of table) {
      const entry = byApp.get(row.app); if (!entry) continue;
      if (row.table === 'devices' && row.object === 'camera') entry.camera = /yes/i.test(row.perms) ? 'granted' : 'denied';
      if (row.table === 'location' && row.object === 'location') {
        const stamp = Number((/(\d{9,})/.exec(`${row.perms} ${row.data}`) || [])[1]);
        entry.location = { granted: !/NONE/i.test(row.perms), lastUsed: Number.isFinite(stamp) ? stamp * 1000 : null };
      }
    }
    // Sandbox permissions, a few apps at a time.
    const queue = [...byApp.values()];
    const worker = async () => {
      while (queue.length) {
        const entry = queue.shift();
        const r = await run('flatpak', ['info', '--show-permissions', entry.id], { timeout: 15000, maxOutput: 64 * 1024 });
        const p = parseMetadataPermissions(r.stdout || r.output);
        entry.devices = p.devices.includes('all');
        if (entry.devices && !entry.camera) entry.camera = 'device-access';
        if (p.sockets.includes('pulseaudio') || p.filesystems.some((f) => /pipewire-0/.test(f))) entry.microphone = 'sound-access';
        entry.home = p.filesystems.some((f) => /^(home|host)(:(rw|ro|create))?$/.test(f));
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    const inUseIds = new Set(cam.users.map((u) => u.appId).filter(Boolean));
    result.apps = [...byApp.values()].map((a) => ({ ...a, cameraInUse: inUseIds.has(a.id) }))
      .filter((a) => a.camera || a.microphone || a.location || a.home)
      .sort((a, b) => Number(Boolean(b.cameraInUse)) - Number(Boolean(a.cameraInUse)) || a.name.localeCompare(b.name));
    result.flatseal = apps.some((a) => a.id === 'com.github.tchx84.Flatseal');
    result.note = 'Flatpak apps are sandboxed: “Asked and allowed” came from a permission prompt and can be reset; “Built-in access” was granted when the app was installed and is changed with Flatseal. Apps from your distribution’s packages are not sandboxed and can use these devices without asking.';
    return result;
  }

  async function privacyRevoke(_event, payload = {}) {
    const appId = String(payload?.appId || ''); const kind = String(payload?.kind || '');
    if (!APP_ID.test(appId)) return { ok: false, message: 'Unknown app.' };
    const target = kind === 'camera' ? ['devices', 'camera'] : kind === 'location' ? ['location', 'location'] : null;
    if (!target) return { ok: false, message: 'Only permissions granted through a prompt can be reset here.' };
    const r = await run('flatpak', ['permission-remove', ...target, appId], { timeout: 15000 });
    return { ok: r.ok, message: r.ok ? 'Reset. The app will ask again the next time it needs this.' : 'Could not reset the permission.' };
  }
  async function openFlatseal() {
    if (!which('flatpak')) return { ok: false, message: 'Flatpak is not installed.' };
    const r = await run('flatpak', ['info', 'com.github.tchx84.Flatseal'], { timeout: 10000 });
    if (!r.ok) return { ok: false, missing: true, message: 'Flatseal is not installed.' };
    const { spawn } = require('node:child_process');
    const child = spawn('flatpak', ['run', 'com.github.tchx84.Flatseal'], { detached: true, stdio: 'ignore' });
    child.on('error', () => {}); child.unref();
    return { ok: true };
  }

  const handlers = {
    'boot:impact': async () => bootImpact(),
    'privacy:get': async () => privacy(),
    'privacy:revoke': privacyRevoke,
    'privacy:open-settings': async () => openFlatseal()
  };
  return { handlers, bootImpact, privacy, parsePermissionTable, parseMetadataPermissions, parseSourceOutputs, cameraUsers };
}

module.exports = { createLinuxInsights, parseDuration, parseAnalyzeTime, parseBlame, parseCriticalChain, autostartIdFromUnit };
