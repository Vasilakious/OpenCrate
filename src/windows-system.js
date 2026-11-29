'use strict';
// OpenCrate 1.6.1 — Windows system tools: system monitor (specs, live loads, temperatures, processes),
// startup apps, optional services and one-click repairs. The Linux version lives in linux-system.js;
// both answer the same IPC channels with the same shapes, so the interface is shared.
//
// Locale safety: everything is read through WMI/CIM class names, the registry and Get-Process, never
// through performance-counter paths (which Windows translates into the display language), and every
// value is passed back as JSON, which PowerShell always writes with invariant number formatting.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

function createWindowsSystemTools(deps) {
  const { runPowerShell, runOpenCrateScript, powershellLiteral, extractPowerShellJson, runProcess, shell, getStore, saveStore, notifyRenderer, app } = deps;
  const spawnImpl = deps.spawn || spawn;
  const log = (text) => { try { notifyRenderer('installer:log', { appId: 'tune-up', stream: 'system', text }); } catch { /* window gone */ } };
  const json = async (script, timeout = 60000) => { const r = await runPowerShell(script, timeout, 4 * 1024 * 1024); const d = extractPowerShellJson(r); return d.ok ? d.value : null; };
  const EMIT = "function OCOut($o) { [Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject $o -Depth 6 -Compress)) }\n";

  // ---------------------------------------------------------------- live sampler
  // One long-lived, hidden PowerShell process prints a JSON line every two seconds while the monitor tab
  // is open. It stops by itself when OpenCrate stops asking (heartbeat file older than 15 s), so it can
  // never outlive the app, and OpenCrate also kills it when the tab closes or the app quits.
  const sampler = { child: null, dir: null, beat: null, last: null, procs: null, buffer: '', lastAsk: 0, idleTimer: null, sessionId: null };
  const SAMPLER_SCRIPT = (beat) => `
$ErrorActionPreference = 'SilentlyContinue'
$beat = ${powershellLiteral(beat)}
[Console]::Out.WriteLine('OCSESSION:' + (Get-Process -Id $PID).SessionId)
while ($true) {
  if (-not (Test-Path -LiteralPath $beat)) { break }
  if (((Get-Date) - (Get-Item -LiteralPath $beat).LastWriteTime).TotalSeconds -gt 15) { break }
  $o = [ordered]@{}
  $rx = 0.0; $tx = 0.0
  foreach ($n in @(Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface)) { $rx += [double]$n.BytesReceivedPersec; $tx += [double]$n.BytesSentPersec }
  $o.rx = $rx; $o.tx = $tx
  $d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
  $o.rd = [double]$d.DiskReadBytesPersec; $o.wr = [double]$d.DiskWriteBytesPersec
  $pi = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -Filter "Name='_Total'"
  $o.perf = [double]$pi.PercentProcessorPerformance; $o.freq = [double]$pi.ProcessorFrequency
  $engines = @{}
  foreach ($e in @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine)) {
    if ($e.Name -match 'luid_(0x[0-9a-fA-F]+_0x[0-9a-fA-F]+)_phys_\\d+_eng_\\d+_engtype_(\\w+)') {
      $key = $Matches[1] + '|' + $Matches[2]
      if (-not $engines.ContainsKey($key)) { $engines[$key] = 0.0 }
      $engines[$key] += [double]$e.UtilizationPercentage
    }
  }
  $o.gpuEngines = @($engines.GetEnumerator() | ForEach-Object { [ordered]@{ k = $_.Key; v = $_.Value } })
  $o.gpuMem = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object { [ordered]@{ n = [string]$_.Name; d = [double]$_.DedicatedUsage; s = [double]$_.SharedUsage } })
  $o.zones = @(Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation | ForEach-Object { [ordered]@{ n = [string]$_.Name; k = [double]$_.HighPrecisionTemperature; t = [double]$_.Temperature } })
  $o.page = @(Get-CimInstance Win32_PageFileUsage | ForEach-Object { [ordered]@{ a = [double]$_.AllocatedBaseSize; u = [double]$_.CurrentUsage } })
  [Console]::Out.WriteLine('OCS:' + (ConvertTo-Json -InputObject $o -Depth 5 -Compress))
  if ((Get-Content -LiteralPath $beat -Raw) -match 'procs') {
    $ps = @(Get-Process | ForEach-Object { ,@([int]$_.Id, [string]$_.ProcessName, [double]$_.TotalProcessorTime.TotalSeconds, [double]$_.WorkingSet64, [int]$_.SessionId) })
    [Console]::Out.WriteLine('OCP:' + (ConvertTo-Json -InputObject $ps -Depth 3 -Compress))
  }
  Start-Sleep -Milliseconds 1800
}`;
  function heartbeat(wantProcs) {
    if (!sampler.beat) return;
    try { fs.writeFileSync(sampler.beat, wantProcs || (sampler.wantProcsUntil || 0) > Date.now() ? 'procs' : 'beat'); } catch { /* temp folder gone */ }
  }
  function stopSampler() {
    if (sampler.idleTimer) { clearTimeout(sampler.idleTimer); sampler.idleTimer = null; }
    if (sampler.child) { try { sampler.child.kill(); } catch { /* already gone */ } sampler.child = null; }
    if (sampler.dir) { try { fs.rmSync(sampler.dir, { recursive: true, force: true }); } catch { /* best effort */ } sampler.dir = null; sampler.beat = null; }
    sampler.buffer = ''; sampler.last = null;
  }
  function armIdle() {
    if (sampler.idleTimer) clearTimeout(sampler.idleTimer);
    sampler.idleTimer = setTimeout(stopSampler, 12000); sampler.idleTimer.unref?.();
  }
  function ensureSampler() {
    sampler.lastAsk = Date.now(); armIdle();
    if (sampler.child) { heartbeat(); return; }
    try {
      sampler.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencrate-monitor-'));
      sampler.beat = path.join(sampler.dir, 'heartbeat'); heartbeat();
      const script = `$ProgressPreference='SilentlyContinue'\r\n${SAMPLER_SCRIPT(sampler.beat)}`;
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      const child = spawnImpl('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      sampler.child = child; sampler.pid = child.pid;
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        sampler.buffer += chunk; if (sampler.buffer.length > 8 * 1024 * 1024) sampler.buffer = '';
        let i; while ((i = sampler.buffer.indexOf('\n')) >= 0) { const line = sampler.buffer.slice(0, i).trim(); sampler.buffer = sampler.buffer.slice(i + 1); handleLine(line); }
      });
      child.on('error', () => { if (sampler.child === child) sampler.child = null; });
      child.on('exit', () => { if (sampler.child === child) sampler.child = null; });
    } catch { stopSampler(); }
  }
  function handleLine(line) {
    try {
      if (line.startsWith('OCS:')) sampler.last = { at: Date.now(), ...JSON.parse(line.slice(4)) };
      else if (line.startsWith('OCP:')) sampler.procs = { at: Date.now(), rows: JSON.parse(line.slice(4)) };
      else if (line.startsWith('OCSESSION:')) sampler.sessionId = Number(line.slice(10));
    } catch { /* partial or garbled line */ }
  }

  // CPU from Node itself (os.cpus() times), so the headline numbers need no PowerShell at all.
  let prevCpu = null;
  function cpuSample() {
    const now = os.cpus().map((c) => { const t = c.times; const total = t.user + t.nice + t.sys + t.idle + t.irq; return { idle: t.idle, total }; });
    const before = prevCpu; prevCpu = now;
    if (!before || before.length !== now.length) return { total: null, perCore: now.map(() => null) };
    const pct = (a, b) => { const dt = a.total - b.total; return dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - (a.idle - b.idle) / dt) * 1000) / 10)) : 0; };
    const perCore = now.map((c, i) => pct(c, before[i]));
    const sum = (arr) => arr.reduce((acc, c) => ({ idle: acc.idle + c.idle, total: acc.total + c.total }), { idle: 0, total: 0 });
    return { total: pct(sum(now), sum(before)), perCore };
  }
  // NVIDIA's driver installs nvidia-smi.exe in System32; it gives the GPU temperature Windows does not expose.
  const NVIDIA_SMI = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
  let nvidiaCache = { at: 0, rows: [] };
  async function nvidia() {
    if (!fs.existsSync(NVIDIA_SMI)) return [];
    if (Date.now() - nvidiaCache.at < 1500) return nvidiaCache.rows;
    const r = await runProcess(NVIDIA_SMI, ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw', '--format=csv,noheader,nounits'], { timeout: 8000 });
    const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
    const rows = r.ok ? String(r.stdout || r.output || '').trim().split(/\r?\n/).filter(Boolean).map((line) => { const [name, util, used, total, temp, power] = line.split(',').map((x) => x.trim()); return { name, busy: n(util), vramUsed: n(used) === null ? null : n(used) * 1048576, vramTotal: n(total) === null ? null : n(total) * 1048576, celsius: n(temp), watts: n(power) }; }) : [];
    nvidiaCache = { at: Date.now(), rows }; return rows;
  }
  let specsCache = null;
  async function sample() {
    ensureSampler();
    const cpu = cpuSample(); const s = sampler.last;
    const total = os.totalmem(); const free = os.freemem();
    const pageAlloc = (s?.page || []).reduce((a, p) => a + (p.a || 0), 0) * 1048576; const pageUsed = (s?.page || []).reduce((a, p) => a + (p.u || 0), 0) * 1048576;
    const temps = (s?.zones || []).map((z, i) => { const k = z.k > 0 ? z.k / 10 : z.t; const c = k > 0 ? Math.round((k - 273.15) * 10) / 10 : null; return c !== null && c > -30 && c < 150 ? { id: `zone${i}`, chip: 'acpi', label: String(z.n || `Zone ${i + 1}`).replace(/^\\_TZ\./, ''), kind: 'system', celsius: c, high: null, critical: null } : null; }).filter(Boolean);
    // GPUs: busiest engine per adapter (what Task Manager shows), dedicated memory from the adapter counter.
    const adapters = new Map();
    for (const e of s?.gpuEngines || []) { const [luid] = String(e.k).split('|'); const a = adapters.get(luid) || { busy: 0 }; a.busy = Math.max(a.busy, Math.min(100, e.v || 0)); adapters.set(luid, a); }
    for (const m of s?.gpuMem || []) { const luid = (/luid_(0x[0-9a-fA-F]+_0x[0-9a-fA-F]+)/.exec(m.n) || [])[1]; if (!luid) continue; const a = adapters.get(luid) || { busy: null }; a.vramUsed = m.d; adapters.set(luid, a); }
    const names = (specsCache?.gpus || []).filter((g) => !/basic display|remote display|virtual/i.test(g.name));
    const nv = await nvidia();
    const gpus = [...adapters.values()].filter((a) => (a.vramUsed || 0) > 0 || (a.busy || 0) > 0).map((a, i) => {
      const spec = names[i]; const nvRow = spec && /nvidia/i.test(spec.name) ? nv.find((x) => spec.name.includes(x.name) || x.name.includes(spec.name.replace(/^NVIDIA\s+/i, ''))) || nv[0] : null;
      return { name: spec?.name || (adapters.size > 1 ? `GPU ${i + 1}` : 'GPU'), vendor: spec?.vendor || 'GPU', busy: Number.isFinite(a.busy) ? Math.round(a.busy * 10) / 10 : null, vramUsed: a.vramUsed ?? null, vramTotal: spec?.vram || nvRow?.vramTotal || null, celsius: nvRow?.celsius ?? null, watts: nvRow?.watts ?? null };
    });
    for (const g of gpus) if (Number.isFinite(g.celsius)) temps.push({ id: `gpu-${g.name}`, chip: 'nvidia', label: g.name, kind: 'gpu', celsius: g.celsius, high: null, critical: null });
    return {
      ok: true, at: Date.now(), platform: 'win32', warmingUp: !s,
      cpu: { total: cpu.total, perCore: cpu.perCore, mhz: s && s.freq > 0 ? Math.round((s.freq * (s.perf > 0 ? s.perf : 100)) / 100) : null, celsius: null, load: null },
      memory: { total, available: free, used: Math.max(0, total - free), cached: 0, swapTotal: pageAlloc, swapUsed: pageUsed },
      network: { rxPerSec: s ? Math.round(s.rx) : null, txPerSec: s ? Math.round(s.tx) : null },
      disk: { readPerSec: s ? Math.round(s.rd) : null, writePerSec: s ? Math.round(s.wr) : null },
      temps, fans: [], gpus, uptime: Math.round(os.uptime()),
      note: 'Windows only shares the ACPI thermal zone (and NVIDIA graphics) temperatures with apps. For processor core temperatures and fan speeds, use HWiNFO or LibreHardwareMonitor from the catalogue.'
    };
  }

  // ---------------------------------------------------------------- specs
  async function specs() {
    const v = await json(`${EMIT}$ErrorActionPreference='SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem; $cs = Get-CimInstance Win32_ComputerSystem; $cpu = @(Get-CimInstance Win32_Processor)[0]
$bb = Get-CimInstance Win32_BaseBoard; $bios = Get-CimInstance Win32_BIOS
$cv = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
  $q = $null
  try { foreach ($k in @(Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction Stop)) { $p = Get-ItemProperty $k.PSPath; if ($p.DriverDesc -eq $_.Name -and $p.'HardwareInformation.qwMemorySize') { $q = [double]$p.'HardwareInformation.qwMemorySize'; break } } } catch { }
  [ordered]@{ name = [string]$_.Name; vram = $(if ($q) { $q } else { [double]$_.AdapterRAM }); driver = [string]$_.DriverVersion; vendor = [string]$_.AdapterCompatibility } })
$disks = @(Get-PhysicalDisk | ForEach-Object { [ordered]@{ name = [string]$_.DeviceId; model = [string]$_.FriendlyName; size = [double]$_.Size; media = [string]$_.MediaType; bus = [string]$_.BusType } })
$vols = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [ordered]@{ mount = [string]$_.DeviceID; type = [string]$_.FileSystem; size = [double]$_.Size; free = [double]$_.FreeSpace } })
$bats = @(Get-CimInstance Win32_Battery | ForEach-Object { [ordered]@{ name = [string]$_.DeviceID; capacity = [int]$_.EstimatedChargeRemaining; status = [int]$_.BatteryStatus } })
$full = @(Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity | ForEach-Object { [double]$_.FullChargedCapacity })
$design = @(Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData | ForEach-Object { [double]$_.DesignedCapacity })
$cycles = @(Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount | ForEach-Object { [int]$_.CycleCount })
$page = (@(Get-CimInstance Win32_PageFileUsage) | Measure-Object -Property AllocatedBaseSize -Sum).Sum
OCOut ([ordered]@{
  caption = [string]$os.Caption; version = [string]$os.Version; build = [string]$os.BuildNumber; display = [string]$cv.DisplayVersion; ubr = [string]$cv.UBR; arch = [string]$os.OSArchitecture
  host = [string]$env:COMPUTERNAME; vendor = [string]$cs.Manufacturer; model = [string]$cs.Model; ram = [double]$cs.TotalPhysicalMemory; family = [string]$cs.SystemFamily
  board = (([string]$bb.Manufacturer + ' ' + [string]$bb.Product).Trim()); bios = (([string]$bios.Manufacturer + ' · ' + [string]$bios.SMBIOSBIOSVersion).Trim(' ', '·'))
  cpu = [string]$cpu.Name; cores = [int]$cpu.NumberOfCores; threads = [int]$cpu.NumberOfLogicalProcessors; maxMHz = [int]$cpu.MaxClockSpeed
  gpus = $gpus; disks = $disks; volumes = $vols; batteries = $bats; full = $full; design = $design; cycles = $cycles; page = [double]$page })`, 90000);
    if (!v) return { ok: false, message: 'Windows did not return the system specs.' };
    const vendorOf = (g) => (/nvidia/i.test(g.name + g.vendor) ? 'NVIDIA' : /amd|radeon|advanced micro/i.test(g.name + g.vendor) ? 'AMD' : /intel/i.test(g.name + g.vendor) ? 'Intel' : (g.vendor || 'GPU'));
    const MEDIA = { 3: 'Hard disk', 4: 'SSD', HDD: 'Hard disk', SSD: 'SSD' };
    const BAT = { 1: 'Discharging', 2: 'Charging', 3: 'Full', 4: 'Low', 5: 'Critical', 6: 'Charging', 7: 'Charging', 8: 'Charging', 9: 'Charging', 11: 'Charging' };
    const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
    const full = arr(v.full); const design = arr(v.design); const cycles = arr(v.cycles);
    const result = {
      ok: true, platform: 'win32',
      system: { distro: `${v.caption}${v.display ? ` ${v.display}` : ''}`.trim(), kernel: `${v.version}${v.ubr ? `.${v.ubr}` : ''}`, desktop: null, session: null, hostname: v.host || os.hostname(), arch: v.arch || os.arch(), uptime: Math.round(os.uptime()) },
      device: { vendor: v.vendor || null, product: [v.family, v.model].filter((x) => x && !/^(to be filled.*|default string|system product name|system version|not specified|none|o\.e\.m\.?)$/i.test(x)).join(' ') || null, board: v.board || null, bios: v.bios || null },
      cpu: { model: String(v.cpu || '').replace(/\s+/g, ' ').trim() || os.cpus()[0]?.model || 'Unknown processor', cores: v.cores || os.cpus().length, threads: v.threads || os.cpus().length, maxMHz: v.maxMHz || null, governor: null, arch: os.arch() },
      memory: { total: v.ram || os.totalmem(), swapTotal: (v.page || 0) * 1048576, zram: false },
      gpus: arr(v.gpus).map((g) => ({ name: g.name, vendor: vendorOf(g), driver: g.driver || null, vram: g.vram > 64 * 1048576 ? g.vram : null })),
      disks: arr(v.disks).filter((d) => d.size > 0).map((d) => ({ name: `Disk ${d.name}`, model: d.model || `Disk ${d.name}`, size: d.size, kind: /nvme/i.test(d.bus) ? 'NVMe SSD' : MEDIA[d.media] || (/usb/i.test(d.bus) ? 'USB drive' : 'Drive'), removable: /usb/i.test(d.bus) })),
      volumes: arr(v.volumes).filter((x) => x.size > 0).map((x) => ({ mount: x.mount, device: x.mount, type: x.type, size: x.size, used: x.size - x.free, free: x.free })),
      batteries: arr(v.batteries).map((b, i) => ({ name: b.name || `Battery ${i + 1}`, capacity: b.capacity, status: BAT[b.status] || null, health: full[i] && design[i] ? Math.min(100, Math.round((full[i] / design[i]) * 100)) : null, cycles: cycles[i] || null, chargeLimit: null, model: null }))
    };
    specsCache = result; return result;
  }

  // ---------------------------------------------------------------- processes
  const CRITICAL = new Set(['system', 'idle', 'registry', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'lsaiso', 'svchost', 'fontdrvhost', 'dwm', 'explorer', 'sihost', 'ctfmon', 'taskhostw', 'runtimebroker', 'startmenuexperiencehost', 'shellexperiencehost', 'searchhost', 'searchapp', 'textinputhost', 'msmpeng', 'nissrv', 'securityhealthservice', 'securityhealthsystray', 'sgrmbroker', 'spoolsv', 'audiodg', 'conhost', 'wudfhost', 'memory compression', 'secure system', 'smartscreen', 'applicationframehost', 'dllhost', 'wmiprvse', 'lockapp', 'useroobebroker', 'mpdefendercoreservice']);
  const ownName = path.basename(process.execPath, path.extname(process.execPath)).toLowerCase();
  const procHistory = [];
  async function processes(_event, payload = {}) {
    ensureSampler(); sampler.wantProcsUntil = Date.now() + 10000; heartbeat(true);
    const snap = sampler.procs;
    if (!snap) return { ok: true, at: Date.now(), count: 0, items: [], warmingUp: true };
    // Keep the last two distinct snapshots: CPU % is the difference between them.
    if (!procHistory.length || procHistory[procHistory.length - 1].at !== snap.at) { procHistory.push({ at: snap.at, cpu: new Map(snap.rows.map((r) => [r[0], r[2]])) }); if (procHistory.length > 2) procHistory.shift(); }
    const ref = procHistory.length === 2 ? procHistory[0] : null; const secs = ref ? Math.max(0.5, (snap.at - ref.at) / 1000) : 0; const cores = os.cpus().length || 1;
    const mySession = sampler.sessionId;
    const items = snap.rows.map(([pid, name, cpuSec, ws, session]) => {
      const was = ref?.cpu.get(pid);
      const cpu = ref && was !== undefined ? Math.max(0, Math.round(((cpuSec - was) / secs / cores) * 1000) / 10) : null;
      const lower = String(name).toLowerCase();
      const own = pid === process.pid || pid === sampler.pid || lower === ownName;
      const critical = CRITICAL.has(lower);
      const mine = mySession !== null && session === mySession;
      return { pid, name, cpu, memory: ws, threads: null, user: session === 0 ? 'system' : mine ? 'you' : 'other user', canEnd: mine && !own && !critical && pid > 4, why: !mine ? 'Owned by the system or another user.' : own ? 'This is part of OpenCrate.' : critical ? 'Ending this would close or break part of Windows.' : '' };
    });
    const sortBy = payload?.sort === 'memory' ? 'memory' : payload?.sort === 'name' ? 'name' : 'cpu';
    items.sort((a, b) => (sortBy === 'name' ? a.name.localeCompare(b.name) : sortBy === 'memory' ? b.memory - a.memory : (b.cpu ?? -1) - (a.cpu ?? -1) || b.memory - a.memory));
    const limit = Math.min(400, Math.max(10, Number(payload?.limit) || 120));
    return { ok: true, at: snap.at, count: items.length, items: items.slice(0, limit), warmingUp: !ref };
  }
  async function endProcess(_event, payload = {}) {
    const pid = Number(payload?.pid);
    if (!Number.isInteger(pid) || pid <= 4) return { ok: false, message: 'Unknown process.' };
    const row = (sampler.procs?.rows || []).find((r) => r[0] === pid);
    if (!row) return { ok: false, message: 'The process list changed. Refresh and try again.' };
    const [, name, , , session] = row; const lower = String(name).toLowerCase();
    if (String(payload?.name || name) !== name) return { ok: false, message: 'The process list changed. Refresh and try again.' };
    if (pid === process.pid || pid === sampler.pid || lower === ownName) return { ok: false, message: 'This is part of OpenCrate.' };
    if (CRITICAL.has(lower)) return { ok: false, message: 'Ending this would close or break part of Windows.' };
    if (sampler.sessionId === null || session !== sampler.sessionId) return { ok: false, message: 'OpenCrate only ends your own programs. System processes are managed by Windows.' };
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const r = await runProcess(taskkill, payload?.force ? ['/F', '/PID', String(pid)] : ['/PID', String(pid)], { timeout: 15000 });
    if (!r.ok) return { ok: false, message: payload?.force ? `${name} could not be stopped. It may belong to another user or be protected.` : `${name} did not accept the request to close. Use Force if it is not responding.` };
    return { ok: true, message: payload?.force ? `${name} was forced to quit.` : `${name} was asked to quit.` };
  }

  // ---------------------------------------------------------------- startup apps
  // The same places Task Manager reads, and the same StartupApproved switches it writes, so changes
  // here and in Task Manager → Startup apps always agree.
  const STARTUP_LIST = `${EMIT}$ErrorActionPreference='SilentlyContinue'
$out = @()
$approvedRoot = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved'
function Approved($hive, $sub, $name) { $k = Get-Item -LiteralPath ($hive + ':\\' + $approvedRoot + '\\' + $sub); if (-not $k) { return $true }; $b = $k.GetValue($name); if ($b -is [byte[]] -and $b.Length -gt 0) { return (($b[0] -band 1) -eq 0) }; return $true }
function Describe($cmd) { $exe = $null; if ($cmd -match '^\\s*"([^"]+\\.exe)"') { $exe = $Matches[1] } elseif ($cmd -match '^\\s*([^\\s"]+\\.exe)') { $exe = $Matches[1] }; if ($exe) { $exe = [Environment]::ExpandEnvironmentVariables($exe); try { $vi = (Get-Item -LiteralPath $exe -ErrorAction Stop).VersionInfo; return [ordered]@{ desc = [string]$vi.FileDescription; company = [string]$vi.CompanyName } } catch { } }; return [ordered]@{ desc = ''; company = '' } }
$sources = @(@('HKCU','Software\\Microsoft\\Windows\\CurrentVersion\\Run','Run','user'), @('HKLM','Software\\Microsoft\\Windows\\CurrentVersion\\Run','Run','machine'), @('HKLM','Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run','Run32','machine'))
foreach ($s in $sources) {
  $k = Get-Item -LiteralPath ($s[0] + ':\\' + $s[1]); if (-not $k) { continue }
  foreach ($n in $k.GetValueNames()) { if (-not $n) { continue }; $cmd = [string]$k.GetValue($n); $d = Describe $cmd
    $out += [ordered]@{ kind = 'reg'; hive = $s[0]; key = $s[1]; approved = $s[2]; scope = $s[3]; name = $n; exec = $cmd; desc = $d.desc; company = $d.company; enabled = (Approved $s[0] $s[2] $n) } }
}
$shellObj = New-Object -ComObject WScript.Shell
foreach ($f in @(@([Environment]::GetFolderPath('Startup'),'HKCU','user'), @([Environment]::GetFolderPath('CommonStartup'),'HKLM','machine'))) {
  if (-not $f[0] -or -not (Test-Path -LiteralPath $f[0])) { continue }
  foreach ($i in @(Get-ChildItem -LiteralPath $f[0] -File)) { if ($i.Name -eq 'desktop.ini') { continue }
    $target = ''; if ($i.Extension -eq '.lnk') { try { $target = [string]$shellObj.CreateShortcut($i.FullName).TargetPath } catch { } }
    $d = Describe ('"' + $target + '"')
    $out += [ordered]@{ kind = 'file'; hive = $f[1]; key = ''; approved = 'StartupFolder'; scope = $f[2]; name = $i.Name; path = $i.FullName; exec = $(if ($target) { $target } else { $i.FullName }); desc = $d.desc; company = $d.company; enabled = (Approved $f[1] 'StartupFolder' $i.Name) } }
}
OCOut @($out)`;
  let startupCache = [];
  const startupId = (e) => `${e.kind}|${e.hive}|${e.approved}|${e.name}`;
  async function startupList() {
    const v = await json(STARTUP_LIST, 60000);
    if (!v) return { ok: false, items: [], message: 'Windows did not return the startup apps.' };
    startupCache = (Array.isArray(v) ? v : [v]).filter((e) => e && e.name && !/opencrate/i.test(`${e.name} ${e.exec}`));
    const items = startupCache.map((e) => ({ id: startupId(e), name: String(e.name).replace(/\.lnk$/i, ''), comment: [e.desc, e.company].filter(Boolean).join(' · '), exec: String(e.exec || '').slice(0, 300), enabled: Boolean(e.enabled), source: e.scope === 'machine' ? 'system' : 'user', admin: e.scope === 'machine', removable: e.kind === 'file' && e.scope === 'user' }));
    items.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
    return { ok: true, items, platform: 'win32' };
  }
  async function startupSet(_event, payload = {}) {
    const id = String(payload?.id || ''); const enabled = payload?.enabled === true;
    if (!startupCache.length) await startupList();
    const e = startupCache.find((x) => startupId(x) === id);
    if (!e) return { ok: false, message: 'Unknown startup entry.' };
    // 02 = enabled, 03 + timestamp = disabled — the format Task Manager writes.
    const script = (resultFile) => `${EMIT}$ErrorActionPreference='Stop'
try {
  $path = ${powershellLiteral(`${e.hive}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\${e.approved}`)}
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
  $bytes = New-Object byte[] 12
  if (${enabled ? '$true' : '$false'}) { $bytes[0] = 2 } else { $bytes[0] = 3; $ft = [BitConverter]::GetBytes((Get-Date).ToFileTime()); [Array]::Copy($ft, 0, $bytes, 4, 8) }
  New-ItemProperty -LiteralPath $path -Name ${powershellLiteral(e.name)} -PropertyType Binary -Value $bytes -Force | Out-Null
  $r = [ordered]@{ ok = $true }
} catch { $r = [ordered]@{ ok = $false; message = $_.Exception.Message } }
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject $r -Compress) -Encoding UTF8` : ''}
OCOut $r`;
    const run = await runOpenCrateScript(script, e.scope === 'machine', 60000);
    const r = run.ok ? run.value?.[0] : null;
    if (!run.ok || !r?.ok) return { ok: false, declined: run.declined, message: run.message || r?.message || 'Windows did not accept the change.' };
    const name = String(e.name).replace(/\.lnk$/i, '');
    const list = await startupList();
    return { ok: true, message: enabled ? `${name} will start when you sign in.` : `${name} will no longer start when you sign in.`, items: list.items };
  }
  async function startupRemove(_event, payload = {}) {
    const id = String(payload?.id || '');
    if (!startupCache.length) await startupList();
    const e = startupCache.find((x) => startupId(x) === id);
    if (!e || e.kind !== 'file' || e.scope !== 'user') return { ok: false, message: 'Only shortcuts in your own Startup folder can be removed. Turn other entries off instead.' };
    const folder = path.resolve(String(e.path || '')); const startupDir = path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    if (path.dirname(folder).toLowerCase() !== startupDir.toLowerCase()) return { ok: false, message: 'That shortcut is not in your Startup folder.' };
    try { await shell.trashItem(folder); } catch (error) { return { ok: false, message: error.message }; }
    const list = await startupList();
    return { ok: true, message: `${String(e.name).replace(/\.lnk$/i, '')} was moved to the Recycle Bin.`, items: list.items };
  }

  // ---------------------------------------------------------------- optional services
  // Optional services only. Windows Update, Defender, the firewall, networking, audio and sign-in are never listed.
  const SERVICES = [
    { name: 'bthserv', label: 'Bluetooth', description: 'Lets you use Bluetooth headphones, mice, keyboards and controllers.', off: 'Turn off if this PC has no Bluetooth devices.' },
    { name: 'Spooler', label: 'Printing (Print Spooler)', description: 'Prints to local and network printers, and PDF printers.', off: 'Turn off if you never print from this PC, including “Print to PDF”.' },
    { name: 'Fax', label: 'Fax', description: 'Sends and receives faxes with a fax modem.', off: 'Safe to turn off on almost every PC.' },
    { name: 'WSearch', label: 'Windows Search indexing', description: 'Indexes your files so Start and File Explorer search find them by content.', off: 'Turn off to save disk activity on slower PCs; search still works, only more slowly.' },
    { name: 'SysMain', label: 'SysMain (app preloading)', description: 'Preloads apps you use often into memory so they open faster.', off: 'Usually best left on. Some people turn it off on PCs with little memory or a slow hard disk.' },
    { name: 'DiagTrack', label: 'Connected User Experiences and Telemetry', description: 'Sends diagnostic and usage data to Microsoft.', off: 'Turn off for privacy. Windows Update is not affected.' },
    { name: 'dmwappushservice', label: 'Device management message routing', description: 'Routes device-management and diagnostic messages.', off: 'Safe to turn off on home PCs that are not managed by an organisation.' },
    { name: 'XblAuthManager', also: ['XblGameSave', 'XboxNetApiSvc'], label: 'Xbox Live services', description: 'Sign-in, cloud saves and multiplayer for Xbox and Game Pass PC games.', off: 'Turn off if you never play Xbox or Game Pass games on this PC.' },
    { name: 'XboxGipSvc', label: 'Xbox accessories', description: 'Settings and firmware updates for Xbox controllers and accessories.', off: 'Turn off if you do not use Xbox accessories. Controllers still work for playing.' },
    { name: 'MapsBroker', label: 'Downloaded maps manager', description: 'Keeps offline maps for the Maps app up to date.', off: 'Safe to turn off if you do not use offline maps.' },
    { name: 'lfsvc', label: 'Geolocation', description: 'Tells apps where this PC is.', off: 'Turn off for privacy if no app needs your location.' },
    { name: 'RetailDemo', label: 'Retail demo', description: 'Runs the shop-display demo mode.', off: 'Safe to turn off.' },
    { name: 'PhoneSvc', label: 'Phone service', description: 'Handles phone calls on devices that can make them.', off: 'Safe to turn off on PCs without telephony.' },
    { name: 'WMPNetworkSvc', label: 'Windows Media Player network sharing', description: 'Shares your media library with other devices on the network.', off: 'Safe to turn off if you do not share media.' },
    { name: 'wisvc', label: 'Windows Insider service', description: 'Needed only for Windows Insider preview builds.', off: 'Safe to turn off if you are not a Windows Insider.' },
    { name: 'WbioSrvc', label: 'Windows Biometric (Hello)', description: 'Fingerprint and face sign-in with Windows Hello.', off: 'Leave on if you sign in with your face or a fingerprint.' },
    { name: 'RemoteRegistry', label: 'Remote Registry', description: 'Lets other computers change this PC\'s settings over the network.', off: 'Keep it off unless your IT department needs it.', security: true },
    { name: 'TermService', label: 'Remote Desktop', description: 'Lets other computers connect to this one with Remote Desktop.', off: 'Turn off unless you connect to this PC remotely.', security: true },
    { name: 'sshd', label: 'OpenSSH server', description: 'Lets other computers log in to this one over SSH.', off: 'Turn off unless you connect to this PC remotely.', security: true },
    { name: 'TeamViewer', label: 'TeamViewer background service', description: 'Lets TeamViewer accept remote connections even when the app is closed.', off: 'Turn off unless you need unattended remote access.', security: true },
    { name: 'AnyDesk', alt: ['AnyDeskMSI'], label: 'AnyDesk background service', description: 'Lets AnyDesk accept remote connections even when the app is closed.', off: 'Turn off unless you need unattended remote access.', security: true },
    { name: 'com.docker.service', label: 'Docker Desktop service', description: 'Background service for Docker Desktop.', off: 'Turn off to save memory when you are not using Docker.' },
    { name: 'VMAuthdService', also: ['VMnetDHCP', 'VMware NAT Service', 'VMUSBArbService'], label: 'VMware Workstation services', description: 'Background services for VMware virtual machines.', off: 'Turn off when you are not running virtual machines.' },
    { name: 'MySQL80', alt: ['MySQL', 'MariaDB'], label: 'MySQL / MariaDB database', description: 'A database server, usually installed for development.', off: 'Turn off when you are not using it.' },
    { name: 'Apache2.4', label: 'Apache web server', description: 'A web server, usually installed for development.', off: 'Turn off when you are not developing websites.' },
    { name: 'PlexUpdateService', label: 'Plex update service', description: 'Keeps Plex Media Server up to date in the background.', off: 'Turn off if you update Plex yourself.' },
    { name: 'AdobeARMservice', label: 'Adobe Acrobat update service', description: 'Checks for Acrobat and Reader updates in the background.', off: 'Acrobat can still update itself when it is open.' }
  ];
  const SERVICE_NAME = /^[A-Za-z0-9 ._-]{1,80}$/;
  async function servicesList() {
    const names = SERVICES.flatMap((s) => [s.name, ...(s.alt || [])]);
    const v = await json(`${EMIT}$ErrorActionPreference='SilentlyContinue'
OCOut @(Get-Service -Name @(${names.map(powershellLiteral).join(',')}) | ForEach-Object { [ordered]@{ name = [string]$_.Name; status = [string]$_.Status; start = [string]$_.StartType } })`, 60000);
    if (!v) return { ok: false, items: [], message: 'Windows did not return the list of services.' };
    const found = new Map((Array.isArray(v) ? v : [v]).filter(Boolean).map((x) => [x.name.toLowerCase(), x]));
    const items = [];
    for (const s of SERVICES) {
      const unit = [s.name, ...(s.alt || [])].find((n) => found.has(n.toLowerCase())); if (!unit) continue;
      const st = found.get(unit.toLowerCase());
      items.push({ unit, label: s.label, description: s.description, advice: s.off, security: Boolean(s.security), user: false, enabled: st.start !== 'Disabled', masked: false, running: st.status === 'Running', admin: true, startType: st.start });
    }
    return { ok: true, items, platform: 'win32' };
  }
  async function servicesSet(_event, payload = {}) {
    const unit = String(payload?.unit || ''); const enable = payload?.enabled === true;
    const def = SERVICES.find((s) => [s.name, ...(s.alt || [])].some((n) => n.toLowerCase() === unit.toLowerCase()));
    if (!def || !SERVICE_NAME.test(unit)) return { ok: false, message: 'OpenCrate only changes the services it lists.' };
    const store = getStore(); store.serviceBackup = store.serviceBackup && typeof store.serviceBackup === 'object' ? store.serviceBackup : {};
    const units = [unit, ...(def.also || [])].filter((n) => SERVICE_NAME.test(n));
    const restore = Object.fromEntries(units.map((n) => [n, ['Automatic', 'Manual'].includes(store.serviceBackup[n]) ? store.serviceBackup[n] : 'Manual']));
    const script = (resultFile) => `${EMIT}$ErrorActionPreference='Continue'
$out = @()
foreach ($n in @(${units.map(powershellLiteral).join(',')})) {
  $s = Get-Service -Name $n -ErrorAction SilentlyContinue; if (-not $s) { continue }
  $before = [string]$s.StartType
  try {
    ${enable
    ? `$mode = @{ ${Object.entries(restore).map(([k, val]) => `${powershellLiteral(k)} = ${powershellLiteral(val)}`).join('; ')} }[$n]; if (-not $mode) { $mode = 'Manual' }
    Set-Service -Name $n -StartupType $mode -ErrorAction Stop
    if ($mode -eq 'Automatic') { Start-Service -Name $n -ErrorAction SilentlyContinue }`
    : `Stop-Service -Name $n -Force -ErrorAction SilentlyContinue
    Set-Service -Name $n -StartupType Disabled -ErrorAction Stop`}
    $out += [ordered]@{ name = $n; ok = $true; before = $before }
  } catch { $out += [ordered]@{ name = $n; ok = $false; before = $before; message = $_.Exception.Message } }
}
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject @($out) -Compress) -Encoding UTF8` : ''}
OCOut @($out)`;
    const run = await runOpenCrateScript(script, true, 120000);
    if (!run.ok) return { ok: false, declined: run.declined, message: run.message };
    const rows = (run.value || []).flat().filter(Boolean);
    if (!enable) for (const r of rows) if (r.ok && r.before && r.before !== 'Disabled') store.serviceBackup[r.name] = r.before;
    saveStore();
    const main = rows.find((r) => String(r.name).toLowerCase() === unit.toLowerCase());
    if (!main?.ok) return { ok: false, message: `Could not change ${def.label}. ${main?.message || ''}`.trim() };
    return { ok: true, message: `${def.label}: ${enable ? 'on again' : 'stopped, and no longer starts with Windows'}.` };
  }

  // ---------------------------------------------------------------- repairs
  const SYS = (exe) => `$env:SystemRoot\\System32\\${exe}`;
  const REPAIRS = [
    { id: 'sfc', group: 'System files', title: 'Check and repair Windows system files', description: 'Runs System File Checker (sfc /scannow), which replaces damaged or missing Windows files with good copies. Takes 5–15 minutes.', admin: true, script: `& "${SYS('sfc.exe')}" /scannow | Out-Null; $code = $LASTEXITCODE` },
    { id: 'dism', group: 'System files', title: 'Repair the Windows component store', description: 'Runs DISM /RestoreHealth, which downloads fresh copies of damaged components from Windows Update. Run it before System File Checker if that one cannot fix everything. Can take 10–30 minutes.', admin: true, script: `& "${SYS('dism.exe')}" /Online /Cleanup-Image /RestoreHealth /NoRestart | Out-Null; $code = $LASTEXITCODE` },
    { id: 'chkdsk', group: 'System files', title: 'Scan drive C: for errors', description: 'Checks the file system on drive C: while Windows keeps running (chkdsk /scan). Anything it cannot fix online is fixed at the next restart.', admin: true, script: `& "${SYS('chkdsk.exe')}" C: /scan | Out-Null; $code = $LASTEXITCODE; if ($code -le 3) { $code = 0 }` },
    { id: 'dns-flush', group: 'Network', title: 'Clear the DNS cache', description: 'Forgets cached website addresses (ipconfig /flushdns). Fixes sites that moved or will not load while others do.', admin: false, script: `& "${SYS('ipconfig.exe')}" /flushdns | Out-Null; $code = $LASTEXITCODE` },
    { id: 'net-reset', group: 'Network', title: 'Reset the network stack', description: 'Resets Winsock and TCP/IP settings to their defaults (netsh winsock reset, netsh int ip reset). Fixes many “connected, no internet” problems. Restart afterwards; VPN and proxy apps may need reconfiguring.', admin: true, script: `& "${SYS('netsh.exe')}" winsock reset | Out-Null; $a = $LASTEXITCODE; & "${SYS('netsh.exe')}" int ip reset | Out-Null; $code = [Math]::Max($a, $LASTEXITCODE)` },
    { id: 'time-sync', group: 'Network', title: 'Sync the clock with the internet', description: 'Makes Windows fetch the correct time now (w32tm /resync). A wrong clock breaks secure websites and sign-ins.', admin: true, script: `Set-Service w32time -StartupType Manual -ErrorAction SilentlyContinue; Start-Service w32time -ErrorAction SilentlyContinue; & "${SYS('w32tm.exe')}" /resync /force | Out-Null; $code = $LASTEXITCODE` },
    { id: 'explorer-restart', group: 'Desktop', title: 'Restart Windows Explorer', description: 'Restarts the taskbar, Start menu and File Explorer without signing out. Fixes a frozen taskbar or missing tray icons.', admin: false, script: `Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process "$env:SystemRoot\\explorer.exe" }; $code = 0` },
    { id: 'icon-cache', group: 'Desktop', title: 'Refresh icons and thumbnails', description: 'Asks Windows to rebuild its icon cache (ie4uinit -show). Fixes blank or wrong icons.', admin: false, script: `& "${SYS('ie4uinit.exe')}" -show | Out-Null; $code = 0` },
    { id: 'audio-restart', group: 'Hardware', title: 'Restart the sound system', description: 'Restarts the Windows Audio services. The quickest fix for no sound or a missing headset without restarting the PC.', admin: true, script: 'Restart-Service -Name AudioEndpointBuilder -Force -ErrorAction Stop; Start-Service -Name Audiosrv -ErrorAction SilentlyContinue; $code = 0' },
    { id: 'print-queue', group: 'Hardware', title: 'Clear a stuck print queue', description: 'Stops the print spooler, deletes jobs that are stuck and starts it again.', admin: true, script: `Stop-Service -Name Spooler -Force -ErrorAction Stop; Get-ChildItem -LiteralPath "$env:SystemRoot\\System32\\spool\\PRINTERS" -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue; Start-Service -Name Spooler -ErrorAction Stop; $code = 0` },
    { id: 'winget-sources', group: 'Apps', title: 'Repair WinGet sources', description: 'Resets and refreshes WinGet\'s package sources (winget source reset, then update). Fixes “failed when searching source” and installs that cannot find packages.', admin: true, script: '$w = (Get-Command winget.exe -ErrorAction SilentlyContinue).Source; if (-not $w) { $w = "$env:LOCALAPPDATA\\Microsoft\\WindowsApps\\winget.exe" }; & $w source reset --force --disable-interactivity | Out-Null; & $w source update --disable-interactivity | Out-Null; $code = $LASTEXITCODE' },
    { id: 'store-reset', group: 'Apps', title: 'Reset the Microsoft Store cache', description: 'Clears the Microsoft Store cache (wsreset). Fixes Store downloads that are stuck. The Store opens when it is done.', admin: false, script: `Start-Process "${SYS('wsreset.exe')}"; $code = 0` }
  ];
  async function repairsList() { return { ok: true, items: REPAIRS.map(({ script, ...r }) => r), platform: 'win32' }; }
  async function repairRun(_event, payload = {}) {
    const r = REPAIRS.find((x) => x.id === String(payload?.id || ''));
    if (!r) return { ok: false, message: 'This repair is not available on this system.' };
    log(`▶ ${r.title}`);
    const script = (resultFile) => `${EMIT}$code = 1
try { ${r.script} } catch { $err = $_.Exception.Message }
$res = [ordered]@{ ok = ($code -eq 0); code = $code; message = [string]$err }
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject $res -Compress) -Encoding UTF8` : ''}
OCOut $res`;
    const run = await runOpenCrateScript(script, r.admin, 60 * 60 * 1000);
    if (!run.ok) return { ok: false, declined: run.declined, message: run.declined ? run.message : `${r.title}: did not finish. ${run.message || ''}`.trim() };
    const res = run.value?.[0] || {};
    log(res.ok ? `✓ ${r.title}` : `✗ ${r.title} (exit ${res.code})`);
    return { ok: Boolean(res.ok), message: res.ok ? `${r.title}: done.` : `${r.title}: did not finish. ${res.message || `Exit code ${res.code}.`}`.trim() };
  }

  const handlers = {
    'sysmon:specs': async () => specs(),
    'sysmon:sample': async () => sample(),
    'sysmon:processes': async (e, p) => processes(e, p),
    'sysmon:end-process': endProcess,
    'sysmon:stop': async () => { stopSampler(); return { ok: true }; },
    'startup:list': async () => startupList(),
    'startup:set': startupSet,
    'startup:remove': startupRemove,
    'services:list': async () => servicesList(),
    'services:set': servicesSet,
    'repairs:list': async () => repairsList(),
    'repairs:run': repairRun
  };
  return { handlers, stopSampler, sample, specs, processes, endProcess, startupList, servicesList, REPAIRS, SERVICES, CRITICAL, SAMPLER_SCRIPT, STARTUP_LIST, _sampler: sampler, _handleLine: handleLine, app };
}

module.exports = { createWindowsSystemTools };
