'use strict';
// OpenCrate 1.6.0 — Linux system tools: system monitor (specs, live loads, temperatures, processes),
// startup apps, optional services and one-click repairs. Everything here reads kernel interfaces
// (/proc and /sys) that are the same on every distribution, so it works everywhere OpenCrate runs;
// only the repair actions differ per distribution family.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function createLinuxSystemTools(deps) {
  const { run, runRoot, sys, which, readText, parseDesktopEntry, homePath, stepResults, lastLine, shell, log } = deps;
  const ROOT = deps.root || ''; // tests point this at a fake /proc and /sys tree
  const P = (p) => (ROOT ? path.join(ROOT, p) : p);
  const read = (p, limit) => readText(P(p), limit);
  const readNum = (p) => { const v = Number(String(read(p) || '').trim()); return Number.isFinite(v) ? v : null; };
  const list = (p) => { try { return fs.readdirSync(P(p)); } catch { return []; } };
  const exists = (p) => fs.existsSync(P(p));

  // ---------------------------------------------------------------- monitor
  function parseCpuTimes(text) {
    const out = {};
    for (const line of String(text || '').split('\n')) {
      const m = /^(cpu\d*)\s+(.*)$/.exec(line); if (!m) continue;
      const v = m[2].trim().split(/\s+/).map(Number);
      const idle = (v[3] || 0) + (v[4] || 0); const total = v.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
      out[m[1]] = { idle, total };
    }
    return out;
  }
  function parseMeminfo(text) {
    const kb = {}; for (const line of String(text || '').split('\n')) { const m = /^(\w+):\s+(\d+)/.exec(line); if (m) kb[m[1]] = Number(m[2]) * 1024; }
    const total = kb.MemTotal || 0; const available = kb.MemAvailable ?? (kb.MemFree || 0) + (kb.Cached || 0) + (kb.Buffers || 0);
    return { total, available, used: Math.max(0, total - available), cached: (kb.Cached || 0) + (kb.Buffers || 0), swapTotal: kb.SwapTotal || 0, swapUsed: Math.max(0, (kb.SwapTotal || 0) - (kb.SwapFree || 0)) };
  }
  const VIRTUAL_NET = /^(lo|veth|docker|br-|virbr|vnet|tun|tap|wg|tailscale|zt|ifb|dummy|podman|cni|flannel|lxc|lxdbr)/;
  function parseNetDev(text) {
    let rx = 0; let tx = 0; const ifaces = [];
    for (const line of String(text || '').split('\n').slice(2)) {
      const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line); if (!m || VIRTUAL_NET.test(m[1])) continue;
      const v = m[2].trim().split(/\s+/).map(Number); rx += v[0] || 0; tx += v[8] || 0; ifaces.push(m[1]);
    }
    return { rx, tx, ifaces };
  }
  const WHOLE_DISK = /^(sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;
  function parseDiskstats(text) {
    let read = 0; let written = 0;
    for (const line of String(text || '').split('\n')) {
      const f = line.trim().split(/\s+/); if (f.length < 10 || !WHOLE_DISK.test(f[2])) continue;
      read += Number(f[5]) * 512 || 0; written += Number(f[9]) * 512 || 0;
    }
    return { read, written };
  }
  const CPU_SENSOR = /^(k10temp|coretemp|zenpower|cpu_thermal|cpu-thermal|soc_thermal|x86_pkg_temp|thinkpad|acpitz)$/;
  const GPU_SENSOR = /^(amdgpu|radeon|nouveau|i915|xe)$/;
  function readHwmon() {
    const temps = []; const fans = [];
    for (const dir of list('/sys/class/hwmon')) {
      const base = `/sys/class/hwmon/${dir}`; const name = String(read(`${base}/name`) || dir).trim();
      const files = list(base);
      for (const f of files) {
        let m = /^temp(\d+)_input$/.exec(f);
        if (m) {
          const v = readNum(`${base}/${f}`); if (v === null || v <= -40000 || v >= 150000) continue;
          const label = String(read(`${base}/temp${m[1]}_label`) || '').trim();
          const kind = CPU_SENSOR.test(name) && name !== 'acpitz' ? 'cpu' : GPU_SENSOR.test(name) ? 'gpu' : name === 'nvme' || /^drivetemp$/.test(name) ? 'disk' : name === 'acpitz' ? 'system' : /iwlwifi|ath|mt7/.test(name) ? 'wifi' : 'other';
          const crit = readNum(`${base}/temp${m[1]}_crit`); const high = readNum(`${base}/temp${m[1]}_max`);
          temps.push({ id: `${dir}/${m[1]}`, chip: name, label: label || name, kind, celsius: Math.round(v / 100) / 10, high: high ? Math.round(high / 1000) : null, critical: crit ? Math.round(crit / 1000) : null });
          continue;
        }
        m = /^fan(\d+)_input$/.exec(f);
        if (m) { const v = readNum(`${base}/${f}`); if (v === null) continue; const label = String(read(`${base}/fan${m[1]}_label`) || '').trim(); fans.push({ id: `${dir}/${m[1]}`, chip: name, label: label || `${name} fan ${m[1]}`, rpm: v }); }
      }
    }
    if (!temps.some((t) => t.kind === 'cpu')) {
      for (const zone of list('/sys/class/thermal')) {
        if (!/^thermal_zone\d+$/.test(zone)) continue;
        const type = String(read(`/sys/class/thermal/${zone}/type`) || '').trim(); const v = readNum(`/sys/class/thermal/${zone}/temp`);
        if (v === null || v <= 0) continue;
        temps.push({ id: zone, chip: type, label: type, kind: /x86_pkg|cpu|soc/.test(type) ? 'cpu' : 'system', celsius: Math.round(v / 100) / 10, high: null, critical: null });
      }
    }
    return { temps, fans };
  }
  // Headline CPU temperature: AMD Tctl/Tdie, Intel "Package id 0", otherwise the hottest CPU sensor.
  function cpuTemp(temps) {
    const cpu = temps.filter((t) => t.kind === 'cpu'); if (!cpu.length) return null;
    return (cpu.find((t) => /^(tctl|tdie|package id 0)$/i.test(t.label)) || cpu.sort((a, b) => b.celsius - a.celsius)[0]).celsius;
  }
  function drmCards() {
    return list('/sys/class/drm').filter((c) => /^card\d+$/.test(c)).map((card) => {
      const dev = `/sys/class/drm/${card}/device`;
      const vendor = String(read(`${dev}/vendor`) || '').trim().toLowerCase();
      let driver = ''; let slot = '';
      try { driver = path.basename(fs.readlinkSync(P(`${dev}/driver`))); } catch { /* none */ }
      try { slot = path.basename(fs.realpathSync(P(dev))); } catch { /* none */ }
      return { card, dev, vendor, driver, slot };
    }).filter((c) => c.vendor);
  }
  const VENDOR = { '0x10de': 'NVIDIA', '0x1002': 'AMD', '0x8086': 'Intel', '0x1af4': 'Virtual (virtio)', '0x15ad': 'VMware', '0x1234': 'Virtual (QEMU)', '0x80ee': 'VirtualBox' };
  let gpuNames = null;
  async function gpuName(card) {
    gpuNames = gpuNames || new Map();
    if (gpuNames.has(card.slot)) return gpuNames.get(card.slot);
    let name = `${VENDOR[card.vendor] || 'Graphics'}${card.driver ? ` (${card.driver})` : ''}`;
    if (card.slot && which('lspci')) {
      const r = await run('lspci', ['-mm', '-s', card.slot.replace(/^0000:/, '')], { timeout: 8000 });
      const q = [...String(r.stdout || '').matchAll(/"([^"]*)"/g)].map((x) => x[1]);
      if (q.length >= 3) { const model = (/\[([^\]]+)\]/.exec(q[2]) || [])[1] || q[2]; name = `${q[1].replace(/ Corporation|, Inc\.|\[AMD\/ATI\]|Advanced Micro Devices/g, '').trim() || VENDOR[card.vendor] || ''} ${model}`.trim(); }
    }
    gpuNames.set(card.slot, name); return name;
  }
  async function nvidiaStats() {
    if (!which('nvidia-smi')) return [];
    const r = await run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw', '--format=csv,noheader,nounits'], { timeout: 8000 });
    if (!r.ok) return [];
    return String(r.stdout || '').trim().split('\n').filter(Boolean).map((line) => {
      const [name, util, used, total, temp, power] = line.split(',').map((x) => x.trim());
      const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
      return { name, vendor: 'NVIDIA', busy: n(util), vramUsed: n(used) === null ? null : n(used) * 1048576, vramTotal: n(total) === null ? null : n(total) * 1048576, celsius: n(temp), watts: n(power) };
    });
  }
  async function gpuSamples(temps) {
    const out = [];
    for (const c of drmCards()) {
      if (c.vendor === '0x10de') continue; // read through nvidia-smi below
      const busy = readNum(`${c.dev}/gpu_busy_percent`);
      const used = readNum(`${c.dev}/mem_info_vram_used`); const total = readNum(`${c.dev}/mem_info_vram_total`);
      const hw = list(`${c.dev}/hwmon`)[0];
      const t = hw ? temps.find((x) => x.id.startsWith(`${hw}/`) && /edge|junction/i.test(x.label)) || temps.find((x) => x.id.startsWith(`${hw}/`)) : null;
      out.push({ name: await gpuName(c), vendor: VENDOR[c.vendor] || 'GPU', busy, vramUsed: used, vramTotal: total && total > 64 * 1048576 ? total : null, celsius: t ? t.celsius : null, watts: null });
    }
    return [...out, ...(await nvidiaStats())];
  }
  function cpuFreqMHz() {
    const vals = list('/sys/devices/system/cpu').filter((c) => /^cpu\d+$/.test(c)).map((c) => readNum(`/sys/devices/system/cpu/${c}/cpufreq/scaling_cur_freq`)).filter((v) => v);
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length / 1000) : null;
  }

  let prev = null; // last raw counters, for rates
  async function sample() {
    const now = Date.now();
    const cpuRaw = parseCpuTimes(read('/proc/stat'));
    const net = parseNetDev(read('/proc/net/dev')); const disk = parseDiskstats(read('/proc/diskstats'));
    const pct = (a, b) => { if (!a || !b) return null; const dt = a.total - b.total; return dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - (a.idle - b.idle) / dt) * 1000) / 10)) : 0; };
    const perCore = Object.keys(cpuRaw).filter((k) => k !== 'cpu').sort((a, b) => Number(a.slice(3)) - Number(b.slice(3))).map((k) => (prev ? pct(cpuRaw[k], prev.cpu[k]) : null));
    const secs = prev ? Math.max(0.25, (now - prev.at) / 1000) : null;
    const rate = (a, b) => (secs === null ? null : Math.max(0, Math.round((a - b) / secs)));
    const { temps, fans } = readHwmon();
    const loads = String(read('/proc/loadavg') || '').trim().split(/\s+/).slice(0, 3).map(Number);
    const result = {
      ok: true, at: now,
      cpu: { total: prev ? pct(cpuRaw.cpu, prev.cpu.cpu) : null, perCore, mhz: cpuFreqMHz(), celsius: cpuTemp(temps), load: loads },
      memory: parseMeminfo(read('/proc/meminfo')),
      network: { rxPerSec: rate(net.rx, prev?.net.rx ?? net.rx), txPerSec: rate(net.tx, prev?.net.tx ?? net.tx) },
      disk: { readPerSec: rate(disk.read, prev?.disk.read ?? disk.read), writePerSec: rate(disk.written, prev?.disk.written ?? disk.written) },
      temps, fans, gpus: await gpuSamples(temps),
      uptime: Math.round(Number(String(read('/proc/uptime') || '0').split(/\s/)[0]) || os.uptime())
    };
    prev = { at: now, cpu: cpuRaw, net, disk };
    return result;
  }

  function cpuInfo() {
    const text = String(read('/proc/cpuinfo') || '');
    const model = (/^model name\s*:\s*(.+)$/m.exec(text) || /^Hardware\s*:\s*(.+)$/m.exec(text) || /^Model\s*:\s*(.+)$/m.exec(text) || [])[1] || os.cpus()[0]?.model || 'Unknown processor';
    const threads = (text.match(/^processor\s*:/gm) || []).length || os.cpus().length;
    const cores = new Set(); let phys = '0';
    for (const line of text.split('\n')) { let m = /^physical id\s*:\s*(\d+)/.exec(line); if (m) phys = m[1]; m = /^core id\s*:\s*(\d+)/.exec(line); if (m) cores.add(`${phys}:${m[1]}`); }
    const maxKHz = readNum('/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq');
    return { model: model.replace(/\s+/g, ' ').trim(), cores: cores.size || threads, threads, maxMHz: maxKHz ? Math.round(maxKHz / 1000) : null, governor: String(read('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor') || '').trim() || null, arch: os.arch() };
  }
  const REAL_FS = new Set(['ext4', 'ext3', 'ext2', 'btrfs', 'xfs', 'f2fs', 'zfs', 'bcachefs', 'ntfs', 'ntfs3', 'fuseblk', 'exfat', 'vfat', 'jfs', 'reiserfs']);
  function volumes() {
    const seen = new Set(); const out = [];
    for (const line of String(read('/proc/mounts') || '').split('\n')) {
      const [device, mount, type] = line.split(' ');
      if (!device || !REAL_FS.has(type) || !device.startsWith('/dev/')) continue;
      const mnt = mount.replace(/\\040/g, ' ');
      if (/^\/(snap|var\/lib\/snapd|var\/lib\/docker|run\/|sys|proc)/.test(mnt) || (type === 'vfat' && /^\/boot/.test(mnt))) continue;
      if (seen.has(device)) continue; seen.add(device);
      try { const s = fs.statfsSync(mnt); const size = s.blocks * s.bsize; const free = s.bavail * s.bsize; if (size > 0) out.push({ mount: mnt, device, type, size, used: size - s.bfree * s.bsize, free }); } catch { /* unmounted meanwhile */ }
    }
    return out;
  }
  function physicalDisks() {
    return list('/sys/block').filter((d) => WHOLE_DISK.test(d)).map((d) => {
      const sectors = readNum(`/sys/block/${d}/size`) || 0;
      const model = String(read(`/sys/block/${d}/device/model`) || '').trim();
      const rotational = readNum(`/sys/block/${d}/queue/rotational`); const removable = readNum(`/sys/block/${d}/removable`);
      return { name: d, model: model || d, size: sectors * 512, kind: d.startsWith('nvme') ? 'NVMe SSD' : d.startsWith('mmcblk') ? 'SD/eMMC' : rotational === 1 ? 'Hard disk' : 'SSD', removable: removable === 1 };
    }).filter((d) => d.size > 0);
  }
  function batteries() {
    return list('/sys/class/power_supply').filter((b) => String(read(`/sys/class/power_supply/${b}/type`) || '').trim() === 'Battery' && String(read(`/sys/class/power_supply/${b}/scope`) || '').trim() !== 'Device').map((b) => {
      const base = `/sys/class/power_supply/${b}`;
      const full = readNum(`${base}/energy_full`) ?? readNum(`${base}/charge_full`); const design = readNum(`${base}/energy_full_design`) ?? readNum(`${base}/charge_full_design`);
      return { name: b, capacity: readNum(`${base}/capacity`), status: String(read(`${base}/status`) || '').trim() || null, health: full && design ? Math.min(100, Math.round((full / design) * 100)) : null, cycles: readNum(`${base}/cycle_count`), chargeLimit: readNum(`${base}/charge_control_end_threshold`), model: String(read(`${base}/model_name`) || '').trim() || null };
    });
  }
  async function specs() {
    const s = sys();
    const dmi = (k) => String(read(`/sys/class/dmi/id/${k}`) || '').trim() || null;
    const cards = drmCards(); const gpus = [];
    for (const c of cards) gpus.push({ name: await gpuName(c), vendor: VENDOR[c.vendor] || 'GPU', driver: c.driver || null, vram: readNum(`${c.dev}/mem_info_vram_total`) });
    for (const n of await nvidiaStats()) { const g = gpus.find((x) => x.vendor === 'NVIDIA' && !x.vram); if (g) { g.name = n.name; g.vram = n.vramTotal; } else gpus.push({ name: n.name, vendor: 'NVIDIA', driver: 'nvidia', vram: n.vramTotal }); }
    const mem = parseMeminfo(read('/proc/meminfo'));
    return {
      ok: true,
      system: { distro: s.prettyName, kernel: os.release(), desktop: s.desktopLabel, session: s.sessionType, hostname: os.hostname(), arch: os.arch(), uptime: Math.round(Number(String(read('/proc/uptime') || '0').split(/\s/)[0]) || os.uptime()) },
      device: { vendor: dmi('sys_vendor'), product: [dmi('product_name'), dmi('product_version')].filter((x) => x && !/^(to be filled.*|default string|system product name|system version|not specified|none|o\.e\.m\.?)$/i.test(x)).join(' ') || null, board: dmi('board_name'), bios: [dmi('bios_vendor'), dmi('bios_version'), dmi('bios_date')].filter(Boolean).join(' · ') || null },
      cpu: cpuInfo(), memory: { total: mem.total, swapTotal: mem.swapTotal, zram: list('/sys/block').some((d) => /^zram\d+$/.test(d)) },
      gpus, disks: physicalDisks(), volumes: volumes(), batteries: batteries()
    };
  }

  // Processes: CPU share of the whole machine (like Task Manager), memory = resident set size.
  let prevProc = null;
  const PAGE = 4096;
  const SESSION_CRITICAL = /^(systemd|init|gnome-shell|gnome-session-b.*|plasmashell|kwin_wayland|kwin_x11|ksmserver|Xwayland|Xorg|cinnamon|cinnamon-session|xfce4-session|xfwm4|mutter|dbus-daemon|dbus-broker.*|pipewire|wireplumber|pipewire-pulse|xdg-desktop-por.*|gdm.*|sddm.*|lightdm.*|polkitd|NetworkManager)$/;
  function procTable() {
    const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
    const rows = [];
    for (const name of list('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      const stat = read(`/proc/${name}/stat`); if (!stat) continue;
      const close = stat.lastIndexOf(')'); if (close < 0) continue;
      const comm = stat.slice(stat.indexOf('(') + 1, close); const f = stat.slice(close + 2).split(' ');
      let owner = -1; try { owner = fs.statSync(P(`/proc/${name}`)).uid; } catch { continue; }
      rows.push({ pid: Number(name), ppid: Number(f[1]), name: comm, state: f[0], ticks: Number(f[11]) + Number(f[12]), rss: Number(f[21]) * PAGE, threads: Number(f[17]), mine: owner === uid, uid: owner });
    }
    return rows;
  }
  function ancestry(rows) { const byPid = new Map(rows.map((r) => [r.pid, r])); return (pid) => { const chain = new Set(); let cur = byPid.get(pid); let guard = 0; while (cur && guard++ < 64) { chain.add(cur.pid); cur = byPid.get(cur.ppid); } return chain; }; }
  function processes(_event, payload = {}) {
    const rows = procTable(); const total = parseCpuTimes(read('/proc/stat')).cpu?.total || 0; const now = Date.now();
    const before = prevProc; prevProc = { total, ticks: new Map(rows.map((r) => [r.pid, r.ticks])) };
    const dt = before ? total - before.total : 0;
    const up = ancestry(rows); const self = process.pid;
    const items = rows.map((r) => {
      const prevTicks = before?.ticks.get(r.pid);
      const cpu = dt > 0 && prevTicks !== undefined ? Math.max(0, Math.round(((r.ticks - prevTicks) / dt) * 1000) / 10) : null;
      const ownTree = up(r.pid).has(self);
      const critical = SESSION_CRITICAL.test(r.name);
      return { pid: r.pid, name: r.name, cpu, memory: r.rss, threads: r.threads, user: r.mine ? 'you' : (r.uid === 0 ? 'system' : 'other user'), canEnd: r.mine && !ownTree && !critical && r.pid > 1, why: !r.mine ? 'Owned by the system or another user.' : ownTree ? 'This is part of OpenCrate.' : critical ? 'Ending this would close or break your desktop session.' : '' };
    });
    const sortBy = payload?.sort === 'memory' ? 'memory' : payload?.sort === 'name' ? 'name' : 'cpu';
    items.sort((a, b) => (sortBy === 'name' ? a.name.localeCompare(b.name) : sortBy === 'memory' ? b.memory - a.memory : (b.cpu ?? -1) - (a.cpu ?? -1) || b.memory - a.memory));
    const limit = Math.min(400, Math.max(10, Number(payload?.limit) || 120));
    return { ok: true, at: now, count: items.length, items: items.slice(0, limit), warmingUp: !before };
  }
  async function endProcess(_event, payload = {}) {
    const pid = Number(payload?.pid);
    if (!Number.isInteger(pid) || pid <= 1) return { ok: false, message: 'Unknown process.' };
    const rows = procTable(); const row = rows.find((r) => r.pid === pid);
    if (!row) return { ok: true, message: 'That process has already ended.' };
    if (!row.mine) return { ok: false, message: 'OpenCrate only ends your own programs. System processes are managed by the system.' };
    if (ancestry(rows)(pid).has(process.pid)) return { ok: false, message: 'This is part of OpenCrate.' };
    if (SESSION_CRITICAL.test(row.name)) return { ok: false, message: 'Ending this would close or break your desktop session.' };
    if (String(payload?.name || row.name) !== row.name) return { ok: false, message: 'The process list changed. Refresh and try again.' };
    try { process.kill(pid, payload?.force ? 'SIGKILL' : 'SIGTERM'); } catch (error) { return { ok: false, message: error.code === 'ESRCH' ? 'That process has already ended.' : error.message }; }
    return { ok: true, message: payload?.force ? `${row.name} was forced to quit.` : `${row.name} was asked to quit.` };
  }

  // ---------------------------------------------------------------- startup apps
  const USER_AUTOSTART = homePath('.config', 'autostart');
  const SYSTEM_AUTOSTART = ['/etc/xdg/autostart'];
  const desktopKey = () => { const d = sys().desktop; return { gnome: 'GNOME', kde: 'KDE', cinnamon: 'X-Cinnamon', xfce: 'XFCE', mate: 'MATE', budgie: 'Budgie', pantheon: 'Pantheon', cosmic: 'COSMIC', lxqt: 'LXQt', unity: 'Unity' }[d] || null; };
  function appliesHere(e) {
    const key = desktopKey(); const only = String(e.OnlyShowIn || '').split(';').filter(Boolean); const not = String(e.NotShowIn || '').split(';').filter(Boolean);
    if (only.length && (!key || !only.some((x) => x === key || (key === 'X-Cinnamon' && x === 'Cinnamon') || (key === 'Budgie' && x === 'GNOME')))) return false;
    if (key && not.includes(key)) return false;
    return true;
  }
  const ID_RE = /^[A-Za-z0-9@._+-]{1,120}\.desktop$/;
  function startupEntries() {
    const map = new Map();
    for (const dir of SYSTEM_AUTOSTART) {
      for (const name of list(dir)) {
        if (!ID_RE.test(name)) continue; const e = parseDesktopEntry(read(`${dir}/${name}`)); if (e.Type && e.Type !== 'Application') continue;
        map.set(name, { id: name, system: e, systemFile: P(`${dir}/${name}`) });
      }
    }
    for (const name of (() => { try { return fs.readdirSync(USER_AUTOSTART); } catch { return []; } })()) {
      if (!ID_RE.test(name)) continue; const file = path.join(USER_AUTOSTART, name); const e = parseDesktopEntry(readText(file));
      map.set(name, { ...(map.get(name) || { id: name }), user: e, userFile: file });
    }
    const items = [];
    for (const v of map.values()) {
      if (v.id === 'opencrate.desktop') continue; // managed in Settings → "Check for updates when I sign in"
      const e = { ...(v.system || {}), ...(v.user || {}) };
      if (!appliesHere(e)) continue;
      if (e.NoDisplay === 'true' && !v.user) continue; // hidden helpers of the desktop itself
      const enabled = e.Hidden !== 'true' && e['X-GNOME-Autostart-enabled'] !== 'false';
      items.push({ id: v.id, name: e.Name || v.id.replace(/\.desktop$/, ''), comment: e.Comment || '', exec: String(e.Exec || '').slice(0, 300), enabled, source: v.system ? 'system' : 'user', removable: Boolean(v.user && !v.system && e['X-OpenCrate-Override'] !== 'true') });
    }
    return items.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
  }
  function setKey(text, key, value) {
    const lines = String(text || '').split('\n'); let inMain = false; let done = false; let mainEnd = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith('[')) { if (inMain && mainEnd < 0) mainEnd = i; inMain = l === '[Desktop Entry]'; continue; }
      if (inMain && l.startsWith(`${key}=`)) { lines[i] = `${key}=${value}`; done = true; }
    }
    if (!done) { const at = mainEnd >= 0 ? mainEnd : lines.length; lines.splice(at, 0, `${key}=${value}`); }
    return lines.join('\n').replace(/\n*$/, '\n');
  }
  async function startupSet(_event, payload = {}) {
    const id = String(payload?.id || ''); const enabled = payload?.enabled === true;
    if (!ID_RE.test(id)) return { ok: false, message: 'Unknown startup entry.' };
    const entry = startupEntries().find((x) => x.id === id); if (!entry) return { ok: false, message: 'Unknown startup entry.' };
    const userFile = path.join(USER_AUTOSTART, id);
    try {
      fs.mkdirSync(USER_AUTOSTART, { recursive: true });
      if (entry.source === 'system') {
        // Desktop Entry spec: a file with the same name in ~/.config/autostart overrides the system one.
        if (enabled) {
          const own = parseDesktopEntry(readText(userFile));
          if (own['X-OpenCrate-Override'] === 'true') fs.rmSync(userFile, { force: true });
          else fs.writeFileSync(userFile, setKey(setKey(readText(userFile), 'Hidden', 'false'), 'X-GNOME-Autostart-enabled', 'true'));
        } else {
          const base = fs.existsSync(userFile) ? readText(userFile) : `${String(read(`/etc/xdg/autostart/${id}`) || '[Desktop Entry]\nType=Application\n')}`;
          let text = setKey(setKey(base, 'Hidden', 'true'), 'X-GNOME-Autostart-enabled', 'false');
          if (!fs.existsSync(userFile)) text = setKey(text, 'X-OpenCrate-Override', 'true');
          fs.writeFileSync(userFile, text);
        }
      } else {
        fs.writeFileSync(userFile, setKey(setKey(readText(userFile), 'Hidden', enabled ? 'false' : 'true'), 'X-GNOME-Autostart-enabled', enabled ? 'true' : 'false'));
      }
    } catch (error) { return { ok: false, message: error.message }; }
    return { ok: true, message: enabled ? `${entry.name} will start when you sign in.` : `${entry.name} will no longer start when you sign in.`, items: startupEntries() };
  }
  async function startupRemove(_event, payload = {}) {
    const id = String(payload?.id || '');
    const entry = startupEntries().find((x) => x.id === id);
    if (!entry || !entry.removable) return { ok: false, message: 'Only startup entries you or your apps added can be removed. Turn system entries off instead.' };
    try { await shell.trashItem(path.join(USER_AUTOSTART, id)); } catch (error) { return { ok: false, message: error.message }; }
    return { ok: true, message: `${entry.name} was moved to the Trash.`, items: startupEntries() };
  }

  // ---------------------------------------------------------------- optional services
  // Only well-understood services that many people never use. Core services (networking, display, audio,
  // login, updates, security) are never listed.
  const SERVICES = [
    { unit: 'bluetooth.service', label: 'Bluetooth', description: 'Lets you use Bluetooth headphones, mice, keyboards and controllers.', off: 'Turn off if this PC has no Bluetooth devices.' },
    { unit: 'cups.service', also: ['cups.socket', 'cups.path'], label: 'Printing (CUPS)', description: 'Prints to local and network printers.', off: 'Turn off if you never print from this PC.' },
    { unit: 'cups-browsed.service', label: 'Automatic network printer discovery', description: 'Finds shared printers on your network and adds them automatically.', off: 'Turn off if you add printers yourself or never print.' },
    { unit: 'avahi-daemon.service', also: ['avahi-daemon.socket'], label: 'Local network discovery (Avahi)', description: 'Finds printers, file shares and other devices on your home network (.local names).', off: 'Turn off on networks you do not trust if you do not need device discovery.' },
    { unit: 'ModemManager.service', label: 'Mobile broadband modems', description: 'Manages 4G/5G modems and SIM cards.', off: 'Turn off if this PC has no mobile broadband modem.' },
    { unit: 'NetworkManager-wait-online.service', label: 'Wait for the network at boot', description: 'Delays startup until the network is connected, for services that need it.', off: 'Turning it off usually makes boot several seconds faster on desktops.' },
    { unit: 'ssh.service', alt: ['sshd.service'], label: 'Remote login server (SSH)', description: 'Lets other computers log in to this one over the network.', off: 'Turn off unless you connect to this PC remotely.', security: true },
    { unit: 'smbd.service', alt: ['smb.service'], also: ['nmbd.service'], label: 'Windows file sharing server (Samba)', description: 'Shares folders from this PC with other computers.', off: 'Turn off if you do not share folders from this PC.', security: true },
    { unit: 'kerneloops.service', label: 'Kernel crash reporting', description: 'Sends anonymous kernel crash reports (Ubuntu).', off: 'Safe to turn off.' },
    { unit: 'whoopsie.service', label: 'Ubuntu error reporting', description: 'Sends crash reports to Ubuntu.', off: 'Safe to turn off.' },
    { unit: 'docker.service', also: ['docker.socket'], label: 'Docker', description: 'Runs containers in the background from the moment you boot.', off: 'Turn off to save memory; start it yourself with “sudo systemctl start docker” when you need it.' },
    { unit: 'libvirtd.service', alt: ['virtqemud.service'], label: 'Virtual machines (libvirt)', description: 'Background service for virt-manager and GNOME Boxes system VMs.', off: 'Turn off if you do not use virtual machines.' },
    { unit: 'teamviewerd.service', label: 'TeamViewer background service', description: 'Lets TeamViewer accept remote connections even when the app is closed.', off: 'Turn off unless you need unattended remote access.', security: true },
    { unit: 'anydesk.service', label: 'AnyDesk background service', description: 'Lets AnyDesk accept remote connections even when the app is closed.', off: 'Turn off unless you need unattended remote access.', security: true },
    { unit: 'apache2.service', alt: ['httpd.service'], label: 'Apache web server', description: 'A web server, usually installed for development.', off: 'Turn off when you are not developing websites.' },
    { unit: 'nginx.service', label: 'nginx web server', description: 'A web server, usually installed for development.', off: 'Turn off when you are not developing websites.' },
    { unit: 'mysql.service', alt: ['mariadb.service', 'mysqld.service'], label: 'MySQL / MariaDB database', description: 'A database server, usually installed for development.', off: 'Turn off when you are not using it.' },
    { unit: 'postgresql.service', label: 'PostgreSQL database', description: 'A database server, usually installed for development.', off: 'Turn off when you are not using it.' },
    { unit: 'plexmediaserver.service', label: 'Plex Media Server', description: 'Streams your media library to other devices.', off: 'Turn off if you do not stream from this PC.' },
    { unit: 'jellyfin.service', label: 'Jellyfin media server', description: 'Streams your media library to other devices.', off: 'Turn off if you do not stream from this PC.' },
    { unit: 'localsearch-3.service', alt: ['tracker-miner-fs-3.service'], user: true, label: 'File search indexing (GNOME)', description: 'Indexes your files so search in Files and Activities finds them by content.', off: 'Turn off to save CPU and disk activity; file search then finds names only in open folders.' }
  ];
  async function unitStates(units, user) {
    if (!units.length || !which('systemctl')) return new Map();
    const r = await run('systemctl', [...(user ? ['--user'] : []), 'show', '-p', 'Id,LoadState,UnitFileState,ActiveState', '--', ...units], { timeout: 20000 });
    const out = new Map();
    for (const block of String(r.stdout || '').split(/\n\s*\n/)) { const kv = {}; for (const l of block.split('\n')) { const i = l.indexOf('='); if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1); } if (kv.Id) out.set(kv.Id, kv); }
    return out;
  }
  async function servicesList() {
    if (!which('systemctl')) return { ok: false, items: [], message: 'This system does not use systemd, so OpenCrate cannot list services.' };
    const systemUnits = SERVICES.filter((s) => !s.user).flatMap((s) => [s.unit, ...(s.alt || [])]); const userUnits = SERVICES.filter((s) => s.user).flatMap((s) => [s.unit, ...(s.alt || [])]);
    const [sysStates, userStates] = await Promise.all([unitStates(systemUnits, false), unitStates(userUnits, true)]);
    const items = [];
    for (const s of SERVICES) {
      const states = s.user ? userStates : sysStates;
      const unit = [s.unit, ...(s.alt || [])].find((u) => states.get(u)?.LoadState === 'loaded');
      if (!unit) continue; const st = states.get(unit);
      if (['static', 'indirect', 'generated', 'transient'].includes(st.UnitFileState) && !s.user) continue;
      items.push({ unit, label: s.label, description: s.description, advice: s.off, security: Boolean(s.security), user: Boolean(s.user), enabled: !['disabled', 'masked'].includes(st.UnitFileState), masked: st.UnitFileState === 'masked', running: st.ActiveState === 'active', admin: !s.user });
    }
    return { ok: true, items, immutable: Boolean(sys().immutable) };
  }
  async function servicesSet(_event, payload = {}) {
    const unit = String(payload?.unit || ''); const enable = payload?.enabled === true;
    const def = SERVICES.find((s) => [s.unit, ...(s.alt || [])].includes(unit));
    if (!def) return { ok: false, message: 'OpenCrate only changes the services it lists.' };
    const units = [unit, ...((def.also || []))];
    if (def.user) {
      // Masking is the documented way to stop GNOME's indexer from being started on demand.
      const args = enable ? ['--user', 'unmask', ...units] : ['--user', 'mask', '--now', ...units];
      const r = await run('systemctl', args, { timeout: 30000 });
      if (enable) await run('systemctl', ['--user', 'start', unit], { timeout: 30000 });
      return { ok: r.ok, message: r.ok ? `${def.label}: ${enable ? 'on' : 'off'}.` : lastLine(r) };
    }
    const q = units.map((u) => `'${u}'`).join(' ');
    const script = enable ? `systemctl unmask ${q} 2>/dev/null; systemctl enable --now ${q}` : `systemctl disable --now ${q}`;
    const r = await runRoot(`( ${script}\n); echo "OPENCRATE_STEP:svc:$?"`, { channel: 'installer:log', payload: { appId: 'tune-up' } });
    const ok = stepResults(r.output).svc === 0;
    return { ok, declined: r.declined, message: ok ? `${def.label}: ${enable ? 'on, and starts at boot' : 'stopped, and no longer starts at boot'}.` : (r.declined ? r.message : `Could not change ${def.label}. ${lastLine(r)}`) };
  }

  // ---------------------------------------------------------------- repairs
  // Each repair is the standard, documented fix for one common problem. "root" scripts run once behind pkexec.
  function repairs() {
    const s = sys(); const f = s.family; const items = [];
    const add = (r) => items.push(r);
    if (s.supportLevel === 'full') {
      if (f === 'debian') add({ id: 'pkg-fix', title: 'Finish interrupted installs and fix broken packages', description: 'Use this when apt says “dpkg was interrupted” or reports unmet dependencies. Runs dpkg --configure -a and apt-get --fix-broken install.', root: 'export DEBIAN_FRONTEND=noninteractive\ndpkg --configure -a && apt-get -y --fix-broken install', group: 'Packages' });
      if (f === 'debian') add({ id: 'pkg-refresh', title: 'Refresh software sources', description: 'Downloads the latest package lists (apt-get update). Fixes “package not found” right after installing the system or adding a source.', root: 'apt-get update', group: 'Packages' });
      if (f === 'fedora') add({ id: 'pkg-fix', title: 'Repair the package database', description: 'Rebuilds the RPM database and refreshes dnf metadata. Use it when dnf reports a corrupted database or stale metadata.', root: 'rpm --rebuilddb && dnf clean metadata && dnf makecache', group: 'Packages' });
      if (f === 'fedora') add({ id: 'pkg-distro-sync', title: 'Re-sync packages with Fedora', description: 'Brings every package to the version Fedora currently ships (dnf distro-sync). The usual fix after a failed update or mixed repositories.', root: 'dnf distro-sync -y', group: 'Packages' });
      if (f === 'arch') add({ id: 'pkg-keyring', title: 'Fix signature and keyring errors', description: 'Updates the Arch keyring first and then the whole system (pacman -Sy archlinux-keyring, then -Su). The standard fix for “invalid or corrupted package (PGP signature)”.', root: `pacman -Sy --needed --noconfirm ${s.id === 'manjaro' ? 'manjaro-keyring archlinux-keyring' : (s.id === 'endeavouros' ? 'endeavouros-keyring archlinux-keyring' : (s.id === 'cachyos' ? 'cachyos-keyring archlinux-keyring' : 'archlinux-keyring'))} && pacman -Su --noconfirm`, group: 'Packages' });
      if (f === 'arch') add({ id: 'pkg-unlock', title: 'Remove a stale pacman lock', description: 'Fixes “unable to lock database” after a crash. The lock is only removed when no pacman is running.', root: 'if pgrep -x pacman >/dev/null; then echo "pacman is running; not touching the lock"; exit 3; fi\nrm -f /var/lib/pacman/db.lck', group: 'Packages' });
      if (f === 'arch' && which('reflector')) add({ id: 'pkg-mirrors', title: 'Pick the fastest mirrors', description: 'Uses reflector to choose the 20 fastest up-to-date HTTPS mirrors. Your current list is backed up first.', root: 'cp /etc/pacman.d/mirrorlist /etc/pacman.d/mirrorlist.opencrate-backup && reflector --latest 20 --protocol https --sort rate --save /etc/pacman.d/mirrorlist', group: 'Packages' });
      if (f === 'suse') add({ id: 'pkg-fix', title: 'Verify and fix package dependencies', description: 'Checks every installed package and installs anything missing (zypper verify).', root: 'zypper --non-interactive refresh && zypper --non-interactive verify', group: 'Packages' });
    }
    if (s.tools.flatpak) add({ id: 'flatpak-repair', title: 'Repair Flatpak apps', description: 'Checks every Flatpak app and runtime for missing or damaged files and fixes them (flatpak repair). Use it when a Flatpak app will not start.', user: [['flatpak', ['repair', '--user']]], root: 'flatpak repair --system', group: 'Apps' });
    add({ id: 'menu-refresh', title: 'Refresh the app menu', description: 'Rebuilds the list of apps and their icons. Use it when a newly installed app does not appear in your menu.', user: [['update-desktop-database', ['-q', homePath('.local', 'share', 'applications')]], ['gtk-update-icon-cache', ['-q', '-t', '-f', homePath('.local', 'share', 'icons', 'hicolor')]], ['xdg-desktop-menu', ['forceupdate']]], group: 'Apps' });
    add({ id: 'font-cache', title: 'Rebuild the font cache', description: 'Fixes fonts that do not show up or look wrong after installing them (fc-cache).', user: [['fc-cache', ['-f']]], needs: 'fc-cache', group: 'Apps' });
    if (which('systemctl')) add({ id: 'audio-restart', title: 'Restart the sound system', description: 'Restarts PipeWire and WirePlumber. The quickest fix for no sound, a missing headset or crackling audio — without signing out.', user: [['systemctl', ['--user', 'restart', 'wireplumber', 'pipewire', 'pipewire-pulse']]], group: 'Hardware' });
    if (s.tools.nmcli) add({ id: 'network-restart', title: 'Restart networking', description: 'Turns networking off and on again (nmcli). Fixes a stuck Wi-Fi or wired connection. You will be offline for a few seconds.', user: [['nmcli', ['networking', 'off']], ['nmcli', ['networking', 'on']]], group: 'Hardware' });
    if (which('fwupdmgr')) add({ id: 'firmware-check', title: 'Check for firmware updates', description: 'Asks the Linux Vendor Firmware Service for BIOS, SSD, dock and peripheral updates (fwupdmgr). Nothing is installed; install updates from GNOME Firmware, Software or Discover.', user: [['fwupdmgr', ['refresh', '--force']], ['fwupdmgr', ['get-updates']]], group: 'Hardware' });
    if (s.desktop === 'kde') add({ id: 'plasma-restart', title: 'Restart the Plasma desktop', description: 'Restarts the panel and desktop (plasmashell) without closing your apps. Fixes a frozen panel or widgets.', user: [['systemctl', ['--user', 'restart', 'plasma-plasmashell.service']]], group: 'Desktop' });
    if (s.desktop === 'cinnamon') add({ id: 'cinnamon-restart', title: 'Restart the Cinnamon desktop', description: 'Reloads Cinnamon without closing your apps. Fixes a frozen panel or applets.', user: [['cinnamon-dbus-command', ['RestartCinnamon', '1']]], needs: 'cinnamon-dbus-command', group: 'Desktop' });
    return items.filter((r) => !r.needs || which(r.needs)).filter((r) => !r.user || r.user.some(([cmd]) => which(cmd)) || r.root);
  }
  async function repairsList() { return { ok: true, items: repairs().map(({ root, user, ...r }) => ({ ...r, admin: Boolean(root) && !user, mixed: Boolean(root && user) })) }; }
  async function repairRun(_event, payload = {}) {
    const r = repairs().find((x) => x.id === String(payload?.id || ''));
    if (!r) return { ok: false, message: 'This repair is not available on this system.' };
    const channel = { channel: 'installer:log', payload: { appId: 'tune-up' } };
    log('tune-up', `▶ ${r.title}`);
    let ok = true; let message = '';
    for (const [cmd, args] of (r.user || []).filter(([cmd]) => which(cmd))) {
      const res = await run(cmd, args, { timeout: 15 * 60 * 1000, ...channel });
      if (!res.ok && !(r.id === 'firmware-check' && /no updates|no upgrades|nothing to do|metadata.*up to date/i.test(res.output || ''))) { ok = false; message = lastLine(res); }
    }
    if (r.root) {
      const res = await runRoot(`( ${r.root}\n); echo "OPENCRATE_STEP:${r.id}:$?"`, { ...channel, idle: 30 * 60 * 1000 });
      const code = stepResults(res.output)[r.id];
      if (code !== 0) { ok = false; message = res.declined ? res.message : (lastLine(res) || `exit ${code ?? 'n/a'}`); }
      if (res.declined) return { ok: false, declined: true, message: res.message };
    }
    return { ok, message: ok ? `${r.title}: done.` : `${r.title}: did not finish. ${message}`.trim() };
  }

  const handlers = {
    'sysmon:specs': async () => specs(),
    'sysmon:sample': async () => sample(),
    'sysmon:processes': async (e, payload) => processes(e, payload),
    'sysmon:end-process': endProcess,
    'sysmon:stop': async () => ({ ok: true }),
    'startup:list': async () => ({ ok: true, items: startupEntries(), folder: USER_AUTOSTART }),
    'startup:set': startupSet,
    'startup:remove': startupRemove,
    'services:list': async () => servicesList(),
    'services:set': servicesSet,
    'repairs:list': async () => repairsList(),
    'repairs:run': repairRun
  };
  return { handlers, sample, specs, processes, endProcess, startupEntries, servicesList, repairs, parseCpuTimes, parseMeminfo, parseNetDev, parseDiskstats, setKey, SERVICES, SESSION_CRITICAL };
}

module.exports = { createLinuxSystemTools };
