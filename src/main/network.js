'use strict';
// OpenCrate 1.6.5 — Network: which apps are online and what they talk to, which apps accept
// incoming connections, short packet captures (Windows Packet Monitor / tcpdump) decoded in
// OpenCrate, and blocking an app from the internet with Windows Firewall rules.
//
// Nothing here turns the firewall off, installs a capture driver or keeps capturing in the
// background: a capture always has a time limit, needs one administrator approval, and its
// files live in a private temporary folder that is removed when the next capture starts or
// OpenCrate quits.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const dnsPromises = require('dns').promises;
const { spawn } = require('child_process');
const { app, dialog, shell } = require('electron');
const ctx = require('./context');
const { handleIpc, IS_LINUX } = ctx;
const { powershellLiteral, extractPowerShellJson, isPlainObject, isInsideWindowsDirectory } = require('./util');
const { runPowerShell, runProcess } = require('./processes');
const { runOpenCrateScript } = require('./scripts');
const decode = require('./net-decode');

const IS_WINDOWS = process.platform === 'win32';
const RULE_GROUP = 'OpenCrate';
const DURATIONS = [15, 30, 60, 120, 300, 600];
/** @type {[RegExp, string][]} */
const OWNER_HINTS = [
  [/(^|\.)1e100\.net$|(^|\.)google(usercontent|apis)?\.com$|(^|\.)gstatic\.com$/i, 'Google'],
  [/(^|\.)(amazonaws|aws)\.com$|(^|\.)cloudfront\.net$/i, 'Amazon'], [/(^|\.)akamai(technologies|edge)?\.(com|net)$|(^|\.)akamaitechnologies\.com$/i, 'Akamai (CDN)'],
  [/(^|\.)(microsoft|msedge|windowsupdate|azure|msn|live|office|bing)\.(com|net)$|(^|\.)trafficmanager\.net$/i, 'Microsoft'], [/(^|\.)cloudflare\.(com|net)$/i, 'Cloudflare'],
  [/(^|\.)(fbcdn|facebook|whatsapp|instagram)\.(com|net)$/i, 'Meta'], [/(^|\.)(steam(content|static|powered)?|valve)\.(com|net)$/i, 'Valve (Steam)'],
  [/(^|\.)discord(app)?\.(com|net|gg)$/i, 'Discord'], [/(^|\.)apple\.com$|(^|\.)icloud\.com$/i, 'Apple'], [/(^|\.)fastly\.net$/i, 'Fastly (CDN)'],
  [/(^|\.)spotify\.com$|(^|\.)scdn\.co$/i, 'Spotify'], [/(^|\.)nflx(video|ext)?\.(com|net)$|(^|\.)netflix\.com$/i, 'Netflix'], [/(^|\.)github(usercontent)?\.com$/i, 'GitHub']
];
function ownerHint(name) { const n = String(name || ''); for (const [re, label] of OWNER_HINTS) if (re.test(n)) return label; return ''; }

// ---------------------------------------------------------------- shared helpers
const names = new Map(); // ip -> { name, at }
const pendingReverse = new Set();
function rememberName(ip, name) { if (ip && name) names.set(String(ip).toLowerCase(), { name: String(name).slice(0, 253), at: Date.now() }); }
function nameFor(ip) { const n = names.get(String(ip).toLowerCase()); return n ? n.name : ''; }
// Reverse lookups for internet addresses we have no name for, a few at a time, cached.
function reverseLookups(ips) {
  for (const ip of ips) {
    const key = String(ip).toLowerCase();
    if (pendingReverse.size >= 8) break;
    if (names.has(key) || pendingReverse.has(key) || !net.isIP(ip) || decode.addressScope(ip) !== 'internet') continue;
    pendingReverse.add(key);
    const timer = new Promise((resolve) => setTimeout(() => resolve([]), 3000));
    Promise.race([dnsPromises.reverse(ip).catch(() => []), timer]).then((list) => {
      pendingReverse.delete(key);
      names.set(key, { name: Array.isArray(list) && list[0] ? `${list[0]}` : '', at: Date.now(), reverse: true });
    });
  }
}
function splitHostPort(text) {
  // "1.2.3.4:443", "[::1]:53", "*:5353", "0.0.0.0%lo:53", "[fe80::1]%wlan0:546", "[::ffff:1.2.3.4]:80"
  const s = String(text || '').trim();
  const i = s.lastIndexOf(':'); if (i < 0) return { addr: s, port: 0 };
  let addr = s.slice(0, i).replace(/%[^\]]*$/, '').replace(/%.*$/, ''); const port = Number(s.slice(i + 1)) || 0;
  addr = addr.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (addr === '*') addr = '0.0.0.0';
  return { addr, port };
}
const bindScope = (addr) => {
  const sc = decode.addressScope(addr);
  return sc === 'unspecified' ? 'all' : sc === 'loopback' ? 'this-pc' : 'one-network';
};

// ---------------------------------------------------------------- live connections
const WIN_CONNECTIONS = `
$ErrorActionPreference = 'SilentlyContinue'
$t = @(Get-NetTCPConnection | ForEach-Object { ,@([string]$_.LocalAddress, [int]$_.LocalPort, [string]$_.RemoteAddress, [int]$_.RemotePort, [string]$_.State, [int]$_.OwningProcess) })
$u = @(Get-NetUDPEndpoint | ForEach-Object { ,@([string]$_.LocalAddress, [int]$_.LocalPort, [int]$_.OwningProcess) })
$ids = @($t | ForEach-Object { $_[5] }) + @($u | ForEach-Object { $_[2] }) | Sort-Object -Unique
$p = @(Get-Process -Id $ids | ForEach-Object { ,@([int]$_.Id, [string]$_.ProcessName, [string]$_.Path, [string]$_.Description) })
$svc = @(Get-CimInstance Win32_Service -Filter "State='Running'" | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { ,@([int]$_.ProcessId, [string]$_.DisplayName) })
$dns = @(Get-DnsClientCache | Where-Object { $_.Type -eq 1 -or $_.Type -eq 28 } | ForEach-Object { ,@([string]$_.Data, [string]$_.Entry) })
$fw = @(Get-NetFirewallRule -Group '${RULE_GROUP}' | ForEach-Object { $f = $_ | Get-NetFirewallApplicationFilter; ,@([string]$_.Name, [string]$_.Direction, [string]$f.Program, [string]$_.Enabled) })
[Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject @{ t = $t; u = $u; p = $p; s = $svc; d = $dns; f = $fw } -Depth 4 -Compress))
`;
const STATE_MAP = { Listen: 'LISTEN', Established: 'ESTABLISHED', TimeWait: 'TIME_WAIT', CloseWait: 'CLOSE_WAIT', SynSent: 'SYN_SENT', SynReceived: 'SYN_RECEIVED', FinWait1: 'FIN_WAIT', FinWait2: 'FIN_WAIT', LastAck: 'CLOSING', Closing: 'CLOSING', Closed: 'CLOSED', Bound: 'BOUND', DeleteTcb: 'CLOSING' };

let lastBlocked = [];
async function windowsSnapshot() {
  const result = await runPowerShell(WIN_CONNECTIONS, 30000, 4000000);
  const decoded = extractPowerShellJson(result);
  if (!decoded.ok || !isPlainObject(decoded.value)) return { ok: false, message: 'Windows did not return the list of connections.' };
  const v = decoded.value; const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const procs = new Map(); for (const [pid, n, p, d] of arr(v.p)) procs.set(Number(pid), { name: String(n || ''), path: String(p || ''), description: String(d || '') });
  const services = new Map(); for (const [pid, n] of arr(v.s)) { const l = services.get(Number(pid)) || []; l.push(String(n)); services.set(Number(pid), l); }
  for (const [ip, n] of arr(v.d)) rememberName(ip, n);
  lastBlocked = arr(v.f).map(([name, direction, program, enabled]) => ({ rule: String(name), direction: String(direction), program: String(program || ''), enabled: /true|1/i.test(String(enabled)) }));
  const sockets = [];
  for (const [la, lp, ra, rp, st, pid] of arr(v.t)) sockets.push({ proto: 'TCP', la: String(la), lp: Number(lp), ra: String(ra), rp: Number(rp), state: STATE_MAP[String(st)] || String(st).toUpperCase(), pid: Number(pid) });
  for (const [la, lp, pid] of arr(v.u)) sockets.push({ proto: 'UDP', la: String(la), lp: Number(lp), ra: '', rp: 0, state: 'OPEN', pid: Number(pid) });
  const proc = (pid) => {
    const p = procs.get(pid);
    if (pid === 0) return { name: 'System Idle', path: '', description: '' };
    if (pid === 4) return { name: 'System', path: '', description: 'Windows kernel' };
    return p || { name: `Process ${pid}`, path: '', description: '' };
  };
  return { ok: true, sockets, proc, services };
}

// Linux: ss shows every socket; process names for other users' sockets need root, so those show as "System".
let lastLinuxBytes = new Map(); let lastLinuxAt = 0;
async function linuxSnapshot() {
  const r = await runProcess('ss', ['-tunapiH'], { timeout: 15000, maxOutput: 4000000, env: { ...process.env, LC_ALL: 'C' } });
  const out = String(r.stdout || r.output || '');
  if (!out && r.code !== 0) return { ok: false, message: 'The ss tool (part of iproute2) is needed to list connections.' };
  const sockets = []; const procs = new Map(); const now = Date.now();
  let last = null; const bytes = new Map();
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    if (/^\s/.test(line)) { // TCP details for the previous socket
      if (last) { const sent = /bytes_sent:(\d+)/.exec(line); const recv = /bytes_received:(\d+)/.exec(line); if (sent || recv) bytes.set(last.key, { sent: Number(sent ? sent[1] : 0), recv: Number(recv ? recv[1] : 0), pid: last.pid }); }
      continue;
    }
    const cols = line.trim().split(/\s+/);
    if (cols.length < 6) { last = null; continue; }
    const [netid, state, , , local, peer] = cols;
    if (netid !== 'tcp' && netid !== 'udp') { last = null; continue; }
    const l = splitHostPort(local); const p = splitHostPort(peer);
    const users = /users:\(\("([^"]+)",pid=(\d+)/.exec(line);
    const pid = users ? Number(users[2]) : 0;
    if (users && !procs.has(pid)) {
      let exe = ''; try { exe = fs.readlinkSync(`/proc/${pid}/exe`); } catch { /* another user's process */ }
      procs.set(pid, { name: users[1], path: exe, description: '' });
    }
    const st = state === 'ESTAB' ? 'ESTABLISHED' : state === 'UNCONN' ? 'OPEN' : state.replace(/-/g, '_');
    const s = { proto: netid.toUpperCase(), la: l.addr, lp: l.port, ra: p.addr === '0.0.0.0' && p.port === 0 ? '' : p.addr, rp: p.port, state: st, pid };
    sockets.push(s); last = { key: `${s.la}|${s.lp}|${s.ra}|${s.rp}`, pid };
  }
  // per-socket byte counters -> per-process speed since the last refresh (TCP only)
  const rates = new Map(); const dt = lastLinuxAt ? (now - lastLinuxAt) / 1000 : 0;
  if (dt > 0.5) for (const [key, b] of bytes) {
    const prev = lastLinuxBytes.get(key); if (!prev) continue;
    const up = Math.max(0, b.sent - prev.sent) / dt; const down = Math.max(0, b.recv - prev.recv) / dt;
    const cur = rates.get(b.pid) || { up: 0, down: 0 }; cur.up += up; cur.down += down; rates.set(b.pid, cur);
  }
  lastLinuxBytes = bytes; lastLinuxAt = now;
  const proc = (pid) => procs.get(pid) || { name: pid ? `Process ${pid}` : '', path: '', description: '' };
  return { ok: true, sockets, proc, services: new Map(), rates, partial: process.getuid && process.getuid() !== 0 };
}

async function connections() {
  const snap = IS_WINDOWS ? await windowsSnapshot() : IS_LINUX ? await linuxSnapshot() : { ok: false, message: 'Not available on this system.' };
  if (!snap.ok) return { ok: false, message: snap.message, apps: [], listening: [] };
  const apps = new Map(); const listening = []; const remoteIps = new Set();
  for (const s of snap.sockets) {
    const pr = s.pid ? snap.proc(s.pid) : { name: '', path: '', description: '' };
    const label = pr.description && pr.description.length < 60 ? pr.description : pr.name;
    const key = s.pid ? (pr.path || pr.name || `pid:${s.pid}`).toLowerCase() : 'system';
    const listen = s.state === 'LISTEN' || (s.proto === 'UDP' && !s.ra);
    if (listen) {
      if (s.lp === 0) continue;
      // UDP client sockets (DNS lookups, calls, QUIC) sit in the dynamic port range: not "open" to anyone.
      if (s.proto === 'UDP' && s.lp >= 32768 && !decode.serviceName(s.lp)) continue;
      listening.push({ proto: s.proto, address: s.la, port: s.lp, bind: bindScope(s.la), service: decode.serviceName(s.lp), risky: decode.RISKY_LISTEN_PORTS[s.lp] || '', pid: s.pid, name: label || (s.pid ? pr.name : ''), path: pr.path, services: (snap.services.get(s.pid) || []).slice(0, 6) });
      continue;
    }
    if (!s.ra || s.state === 'TIME_WAIT' || s.state === 'CLOSED') continue;
    const scope = decode.addressScope(s.ra);
    if (scope === 'loopback' || scope === 'unspecified') continue;
    const a = apps.get(key) || { key, name: label || pr.name || '', process: pr.name, path: pr.path, pids: new Set(), services: new Set(), connections: [] };
    a.pids.add(s.pid); for (const sv of snap.services.get(s.pid) || []) a.services.add(sv);
    if (a.connections.length < 200) a.connections.push({ proto: s.proto, local: `${s.la}`, lport: s.lp, remote: s.ra, rport: s.rp, state: s.state, scope });
    apps.set(key, a);
    if (scope === 'internet') remoteIps.add(s.ra);
  }
  reverseLookups(remoteIps);
  const blockedPrograms = new Set(lastBlocked.filter((r) => r.enabled).map((r) => r.program.toLowerCase()));
  const list = [...apps.values()].map((a) => {
    const rate = snap.rates ? [...a.pids].reduce((acc, pid) => { const r = snap.rates.get(pid); return r ? { up: acc.up + r.up, down: acc.down + r.down } : acc; }, { up: 0, down: 0 }) : null;
    const conns = a.connections.map((c) => { const n = nameFor(c.remote); return { ...c, domain: n, owner: ownerHint(n), service: decode.serviceName(c.rport) }; });
    return { key: a.key, name: a.name || (a.key === 'system' ? 'System' : a.process), process: a.process, path: a.path, pids: [...a.pids].filter(Boolean).slice(0, 12), services: [...a.services].slice(0, 8), internet: conns.filter((c) => c.scope === 'internet').length, local: conns.filter((c) => c.scope !== 'internet').length, connections: conns, rate, blocked: Boolean(a.path && blockedPrograms.has(a.path.toLowerCase())) };
  }).sort((x, y) => (y.rate ? y.rate.up + y.rate.down : 0) - (x.rate ? x.rate.up + x.rate.down : 0) || y.internet - x.internet || y.connections.length - x.connections.length);
  listening.sort((a, b) => Number(a.bind === 'this-pc') - Number(b.bind === 'this-pc') || Number(Boolean(b.risky)) - Number(Boolean(a.risky)) || a.port - b.port);
  // one row per program+port+protocol (IPv4 and IPv6 sockets of the same listener)
  const seen = new Set(); const uniqueListening = [];
  for (const l of listening) { const k = `${l.proto}|${l.port}|${l.pid}|${l.bind}`; if (seen.has(k)) continue; seen.add(k); uniqueListening.push(l); }
  return { ok: true, platform: IS_WINDOWS ? 'windows' : 'linux', apps: list, listening: uniqueListening.slice(0, 300), blocked: lastBlocked, partial: Boolean(snap.partial), rates: Boolean(snap.rates), canBlock: IS_WINDOWS, at: Date.now() };
}

// ---------------------------------------------------------------- tools on this PC
function findWireshark() {
  if (IS_WINDOWS) {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files']) {
      if (!base) continue; const p = path.join(base, 'Wireshark', 'Wireshark.exe'); try { if (fs.existsSync(p)) return p; } catch { /* keep looking */ }
    }
    return null;
  }
  for (const dir of String(process.env.PATH || '/usr/bin:/bin').split(':').concat(['/usr/bin', '/usr/local/bin'])) {
    const p = path.join(dir, 'wireshark'); try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* keep looking */ }
  }
  return null;
}
function findLinuxTool(name) {
  for (const dir of ['/usr/sbin', '/usr/bin', '/sbin', '/bin', '/usr/local/sbin', '/usr/local/bin']) { const p = path.join(dir, name); try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* next */ } }
  return null;
}
function linuxInstallHint() {
  let id = ''; try { const t = fs.readFileSync('/etc/os-release', 'utf8'); id = `${(/^ID=(.*)$/m.exec(t) || [])[1] || ''} ${(/^ID_LIKE=(.*)$/m.exec(t) || [])[1] || ''}`.replace(/"/g, ''); } catch { /* unknown */ }
  if (/arch|manjaro|endeavour/i.test(id)) return 'sudo pacman -S tcpdump';
  if (/fedora|rhel|centos|suse/i.test(id)) return /suse/i.test(id) ? 'sudo zypper install tcpdump' : 'sudo dnf install tcpdump';
  return 'sudo apt install tcpdump';
}
function tools() {
  const capture = IS_WINDOWS ? (fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'PktMon.exe')) ? 'pktmon' : null) : IS_LINUX ? (findLinuxTool('tcpdump') ? 'tcpdump' : null) : null;
  return { ok: true, platform: IS_WINDOWS ? 'windows' : 'linux', capture, wireshark: findWireshark(), installHint: !capture && IS_LINUX ? linuxInstallHint() : '', pkexec: IS_LINUX ? Boolean(findLinuxTool('pkexec')) : true, durations: DURATIONS };
}

// ---------------------------------------------------------------- capture
/** @type {{ state: string, id: number, dir: string, started: number, max: number, message: string, file: string, rows: any[], packets: any[], summary: any, buffer: Buffer|null, filters: any, declined?: boolean }} */
let capture = { state: 'idle', id: 0, dir: '', started: 0, max: 0, message: '', file: '', rows: [], packets: [], summary: null, buffer: null, filters: null };

function cleanupCaptureDir() {
  if (capture.dir) { try { fs.rmSync(capture.dir, { recursive: true, force: true }); } catch { /* best effort */ } }
}
// Quitting during a capture: tell the capture script to stop and to delete its own folder when it is
// done (it may still be running as administrator for a second or two). Otherwise just delete it.
app.on('will-quit', () => {
  if (!capture.dir) return;
  if (['starting', 'capturing', 'processing'].includes(capture.state)) { try { fs.writeFileSync(path.join(capture.dir, 'stop'), 'quit'); } catch { /* gone */ } return; }
  cleanupCaptureDir();
});
// Folders left behind by a crash or power cut: removed at the next start (best effort).
setTimeout(() => {
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (!/^opencrate-capture-/.test(name)) continue;
      const full = path.join(os.tmpdir(), name);
      try { if (Date.now() - fs.statSync(full).mtimeMs > 60 * 60 * 1000) fs.rmSync(full, { recursive: true, force: true }); } catch { /* in use or not ours */ }
    }
  } catch { /* no temp folder */ }
}, 20000).unref?.();

/** Validated capture options. Anything unexpected is dropped rather than passed to a command line. */
function captureOptions(payload) {
  const p = isPlainObject(payload) ? payload : {};
  const duration = DURATIONS.includes(Number(p.duration)) ? Number(p.duration) : 30;
  const protocol = ['tcp', 'udp', 'icmp'].includes(p.protocol) ? p.protocol : '';
  const port = Number.isInteger(Number(p.port)) && Number(p.port) >= 1 && Number(p.port) <= 65535 && String(p.port).trim() !== '' ? Number(p.port) : 0;
  const ip = typeof p.ip === 'string' && net.isIP(p.ip.trim()) ? p.ip.trim() : '';
  return { duration, protocol, port, ip };
}
function pktmonFilterArgs(o) {
  const parts = [];
  if (o.protocol) parts.push('-t', o.protocol.toUpperCase());
  if (o.ip) parts.push('-i', o.ip);
  if (o.port) parts.push('-p', String(o.port));
  return parts;
}
function tcpdumpFilter(o) {
  const parts = [];
  if (o.protocol) parts.push(o.protocol === 'icmp' ? '(icmp or icmp6)' : o.protocol);
  if (o.ip) parts.push(`host ${o.ip}`);
  if (o.port) parts.push(`port ${o.port}`);
  return parts.join(' and ');
}

function windowsCaptureScript(dir, o) {
  const etl = path.join(dir, 'capture.etl'); const out = path.join(dir, 'capture.pcapng'); const stop = path.join(dir, 'stop'); const sock = path.join(dir, 'sockets.txt');
  const filters = pktmonFilterArgs(o);
  return (resultFile) => `
$ErrorActionPreference = 'Continue'
$r = [ordered]@{ ok = $false; message = ''; busy = $false; old = $false }
$sample = {
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($c in @(Get-NetTCPConnection -ErrorAction SilentlyContinue)) { $lines.Add("T|$($c.LocalAddress)|$($c.LocalPort)|$($c.RemoteAddress)|$($c.RemotePort)|$($c.OwningProcess)") }
  foreach ($c in @(Get-NetUDPEndpoint -ErrorAction SilentlyContinue)) { $lines.Add("U|$($c.LocalAddress)|$($c.LocalPort)|||$($c.OwningProcess)") }
  foreach ($p in @(Get-Process -ErrorAction SilentlyContinue)) { $d = ''; try { $d = [string]$p.Description } catch {}; $lines.Add("P|$($p.Id)|$($p.ProcessName)|$d") }
  [IO.File]::AppendAllLines(${powershellLiteral(sock)}, $lines)
}
$added = $false
try {
  ${filters.length ? `& pktmon filter remove 2>&1 | Out-Null
  $f = (& pktmon filter add OpenCrate ${filters.map((x) => powershellLiteral(x)).join(' ')} 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { $r.message = "Packet Monitor refused the filter: $f"; throw 'filter' }
  $added = $true` : ''}
  # Capture at the network adapters only, so each packet is logged once (not once per driver layer).
  $s = (& pktmon start --capture --comp nics --pkt-size 512 --file-name ${powershellLiteral(etl)} --file-size 200 --log-mode circular 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0 -and $s -notmatch '(?i)already') { $s = (& pktmon start --capture --pkt-size 512 --file-name ${powershellLiteral(etl)} --file-size 200 --log-mode circular 2>&1 | Out-String) }
  if ($LASTEXITCODE -ne 0) { if ($s -match '(?i)already') { $r.busy = $true; $r.message = 'Packet Monitor is already capturing for another tool. Stop that capture first (pktmon stop).'; throw 'busy' }; $r.message = "Packet Monitor did not start: $s"; throw 'start' }
  [IO.File]::WriteAllText(${powershellLiteral(path.join(dir, 'started'))}, '1')
  $t0 = Get-Date
  while (-not (Test-Path -LiteralPath ${powershellLiteral(stop)}) -and ((Get-Date) - $t0).TotalSeconds -lt ${o.duration}) { & $sample; Start-Sleep -Milliseconds 1500 }
  & $sample
  & pktmon stop 2>&1 | Out-Null
  $c = (& pktmon etl2pcap ${powershellLiteral(etl)} --out ${powershellLiteral(out)} 2>&1 | Out-String)
  if (Test-Path -LiteralPath ${powershellLiteral(out)}) { $r.ok = $true } else { $r.old = $true; $r.message = "This version of Windows could not convert the capture: $c" }
} catch {
  if (-not $r.message) { $r.message = [string]$_ }
} finally {
  if (-not $r.busy) { & pktmon stop 2>&1 | Out-Null }
  if ($added) { & pktmon filter remove 2>&1 | Out-Null }
  if (Test-Path -LiteralPath ${powershellLiteral(etl)}) { Remove-Item -LiteralPath ${powershellLiteral(etl)} -Force -ErrorAction SilentlyContinue }
  if ((Test-Path -LiteralPath ${powershellLiteral(stop)}) -and ((Get-Content -LiteralPath ${powershellLiteral(stop)} -Raw -ErrorAction SilentlyContinue) -match 'quit')) { Remove-Item -LiteralPath ${powershellLiteral(dir)} -Recurse -Force -ErrorAction SilentlyContinue }
}
${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value (ConvertTo-Json -InputObject $r -Compress) -Encoding UTF8` : ''}
`;
}

function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }
function linuxCaptureScript(dir, o) {
  const file = path.join(dir, 'capture.pcap'); const stop = path.join(dir, 'stop'); const sock = path.join(dir, 'sockets.txt');
  const filter = tcpdumpFilter(o);
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0; const gid = typeof process.getgid === 'function' ? process.getgid() : 0;
  return `export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
T=$(command -v tcpdump) || { echo OPENCRATE_NO_TCPDUMP; exit 3; }
"$T" -i any -nn -U -s 512 -Z root -w ${shq(file)}${filter ? ` ${filter}` : ''} 2>${shq(path.join(dir, 'tcpdump.log'))} &
P=$!
sleep 1
kill -0 $P 2>/dev/null || { cat ${shq(path.join(dir, 'tcpdump.log'))}; echo OPENCRATE_TCPDUMP_FAILED; exit 4; }
: > ${shq(path.join(dir, 'started'))}
END=$(( $(date +%s) + ${o.duration} ))
while [ ! -e ${shq(stop)} ] && kill -0 $P 2>/dev/null && [ "$(date +%s)" -lt "$END" ]; do
  ss -tunapH >> ${shq(sock)} 2>/dev/null; echo '--' >> ${shq(sock)}
  sleep 1
done
ss -tunapH >> ${shq(sock)} 2>/dev/null
kill -INT $P 2>/dev/null; wait $P 2>/dev/null
chown ${uid}:${gid} ${shq(file)} ${shq(sock)} ${shq(path.join(dir, 'tcpdump.log'))} 2>/dev/null; chmod 600 ${shq(file)} 2>/dev/null
# OpenCrate quit during the capture: remove this capture's own folder (an exact path, no wildcards).
if [ -f ${shq(stop)} ] && grep -q quit ${shq(stop)} 2>/dev/null; then rm -rf -- ${shq(dir)}; fi
echo OPENCRATE_CAPTURE_DONE
`;
}

// Who owned which socket during the capture, from the samples written next to the capture.
function socketOwners(dir) {
  const byLocal = new Map(); const byFull = new Map(); const pnames = new Map();
  let text = ''; try { text = fs.readFileSync(path.join(dir, 'sockets.txt'), 'utf8'); } catch { return () => null; }
  const add = (proto, la, lp, ra, rp, pid, name) => {
    if (!lp || !pid) return;
    const owner = { pid, name };
    byLocal.set(`${proto}|${lp}`, owner);
    if (ra) byFull.set(`${proto}|${lp}|${String(ra).toLowerCase()}|${rp}`, owner);
  };
  const pending = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line === '--') continue;
    if (IS_WINDOWS) {
      const f = line.split('|');
      if (f[0] === 'P') { const d = f.slice(3).join('|'); pnames.set(Number(f[1]), d && d.length < 60 ? d : f[2]); continue; }
      if (f[0] === 'T' || f[0] === 'U') pending.push([f[0] === 'T' ? 'TCP' : 'UDP', f[1], Number(f[2]), f[3], Number(f[4]), Number(f[5])]);
    } else {
      const cols = line.trim().split(/\s+/); if (cols.length < 6 || (cols[0] !== 'tcp' && cols[0] !== 'udp')) continue;
      const l = splitHostPort(cols[4]); const p = splitHostPort(cols[5]);
      const u = /users:\(\("([^"]+)",pid=(\d+)/.exec(line); if (!u) continue;
      add(cols[0].toUpperCase(), l.addr, l.port, p.addr, p.port, Number(u[2]), u[1]);
    }
  }
  for (const [proto, la, lp, ra, rp, pid] of pending) add(proto, la, lp, ra, rp, pid, pnames.get(pid) || (pid === 4 ? 'System' : `Process ${pid}`));
  return (proto, la, lp, ra, rp) => byFull.get(`${proto}|${lp}|${String(ra).toLowerCase()}|${rp}`) || byLocal.get(`${proto}|${lp}`) || null;
}

function localAddresses() {
  const set = new Set();
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) set.add(String(a.address).toLowerCase().replace(/%.*$/, ''));
  return set;
}

function finishCapture(id, file) {
  if (capture.id !== id) return;
  capture.state = 'processing';
  try {
    const buffer = fs.readFileSync(file);
    const parsed = decode.readCapture(buffer);
    if (!parsed.ok) { capture.state = 'error'; capture.message = parsed.message || 'The capture could not be read.'; return; }
    const local = localAddresses();
    const { rows, names: learned } = decode.analyzeCapture(parsed.packets, { localAddresses: local, socketOwner: socketOwners(capture.dir) });
    for (const [ip, n] of learned) rememberName(ip, n);
    Object.assign(capture, { state: 'done', file, buffer, packets: parsed.packets, rows, summary: { ...decode.summarize(rows), truncated: Boolean(parsed.truncated), maxPackets: decode.MAX_PACKETS }, message: '' });
  } catch (error) {
    capture.state = 'error'; capture.message = `The capture could not be read. ${error.message}`;
  }
}

async function startCapture(payload) {
  if (['starting', 'capturing', 'processing'].includes(capture.state)) return { ok: false, message: 'A capture is already running.' };
  const t = tools();
  if (!t.capture) return { ok: false, missing: true, installHint: t.installHint, message: IS_WINDOWS ? 'Windows Packet Monitor (pktmon) was not found. It is part of Windows 10 version 2004 and newer.' : 'tcpdump is needed to capture packets on Linux.' };
  const o = captureOptions(payload);
  cleanupCaptureDir();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencrate-capture-'));
  const id = capture.id + 1;
  capture = { state: 'starting', id, dir, started: Date.now(), max: o.duration, message: '', file: '', rows: [], packets: [], summary: null, buffer: null, filters: o };
  const run = IS_WINDOWS
    ? runOpenCrateScript(windowsCaptureScript(dir, o), true, (o.duration + 180) * 1000).then((res) => {
      if (capture.id !== id) return;
      const v = res.ok && res.value && res.value[0];
      if (!res.ok) { capture.state = 'error'; capture.declined = Boolean(res.declined); capture.message = res.message || 'The capture did not run.'; return; }
      if (!v || !v.ok) { capture.state = 'error'; capture.message = (v && v.message) || 'Packet Monitor did not produce a capture.'; return; }
      finishCapture(id, path.join(dir, 'capture.pcapng'));
    })
    : runProcess('pkexec', ['/bin/sh', '-c', linuxCaptureScript(dir, o)], { timeout: (o.duration + 120) * 1000, maxOutput: 20000 }).then((res) => {
      if (capture.id !== id) return;
      const text = String(res.stdout || res.output || '');
      if (res.code === 126 || (res.code === 127 && !/OPENCRATE_/.test(text))) { capture.state = 'error'; capture.declined = true; capture.message = 'The password prompt was cancelled, so nothing was captured.'; return; }
      if (/OPENCRATE_NO_TCPDUMP/.test(text)) { capture.state = 'error'; capture.message = 'tcpdump is needed to capture packets on Linux.'; return; }
      if (!/OPENCRATE_CAPTURE_DONE/.test(text)) { capture.state = 'error'; capture.message = `tcpdump stopped unexpectedly. ${text.replace(/OPENCRATE_\w+/g, '').trim().slice(-400)}`; return; }
      finishCapture(id, path.join(dir, 'capture.pcap'));
    });
  run.catch((error) => { if (capture.id === id) { capture.state = 'error'; capture.message = error.message; } });
  return { ok: true, id, duration: o.duration };
}
function stopCapture() {
  if (!capture.dir || !['starting', 'capturing'].includes(capture.state)) return { ok: true };
  try { fs.writeFileSync(path.join(capture.dir, 'stop'), '1'); } catch { /* finished already */ }
  return { ok: true };
}
function captureStatus() {
  if (capture.state === 'starting' && capture.dir && fs.existsSync(path.join(capture.dir, 'started'))) { capture.state = 'capturing'; capture.started = Date.now(); }
  const elapsed = capture.started ? Math.round((Date.now() - capture.started) / 1000) : 0;
  return { ok: true, state: capture.state, id: capture.id, elapsed: Math.min(elapsed, capture.max || elapsed), max: capture.max, message: capture.message, declined: Boolean(capture.declined), summary: capture.state === 'done' ? capture.summary : null, filters: capture.filters, canSave: capture.state === 'done' && Boolean(capture.file) };
}
function capturePackets(payload) {
  const p = isPlainObject(payload) ? payload : {};
  if (capture.state !== 'done') return { ok: false, rows: [], total: 0, matched: 0 };
  const offset = Math.max(0, Math.min(Number(p.offset) || 0, capture.rows.length));
  const limit = Math.max(1, Math.min(Number(p.limit) || 300, 1000));
  const test = decode.compileFilter(typeof p.filter === 'string' ? p.filter : '');
  const out = []; let matched = 0;
  for (const r of capture.rows) { if (!test(r)) continue; if (matched >= offset && out.length < limit) out.push(r); matched++; }
  return { ok: true, rows: out, total: capture.rows.length, matched, offset };
}
function capturePacket(payload) {
  const i = Number(isPlainObject(payload) ? payload.index : payload);
  const pk = capture.state === 'done' && Number.isInteger(i) ? capture.packets[i] : null;
  if (!pk) return { ok: false, message: 'That packet is no longer available.' };
  const d = decode.decodePacket(pk.linkType, pk.data, true);
  const bytes = pk.data.subarray(0, 512);
  return { ok: true, index: i, row: capture.rows[i], layers: d.layers || [], hex: bytes.toString('hex'), captured: pk.data.length, length: pk.origLen };
}
async function saveCapture() {
  if (capture.state !== 'done' || !capture.file) return { ok: false, message: 'There is no capture to save.' };
  const ext = path.extname(capture.file).slice(1);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
  const result = await dialog.showSaveDialog(ctx.mainWindow, { title: 'Save capture', defaultPath: path.join(app.getPath('documents'), `OpenCrate-capture-${stamp}.${ext}`), filters: [{ name: 'Packet capture', extensions: [ext] }] });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try { fs.copyFileSync(capture.file, result.filePath); return { ok: true, path: result.filePath, message: 'Capture saved. You can open it in Wireshark.' }; } catch (error) { return { ok: false, message: error.message }; }
}
function openInWireshark() {
  const ws = findWireshark();
  if (!ws) return { ok: false, missing: true, message: 'Wireshark is not installed.' };
  if (capture.state !== 'done' || !capture.file) return { ok: false, message: 'There is no capture to open.' };
  try { const child = spawn(ws, [capture.file], { detached: true, stdio: 'ignore', windowsHide: false }); child.on('error', () => {}); child.unref(); return { ok: true }; } catch (error) { return { ok: false, message: error.message }; }
}

// ---------------------------------------------------------------- blocking (Windows Firewall)
function validProgram(p) {
  const s = String(p || '');
  if (!/^[A-Za-z]:\\[^<>"|?*\r\n]+\.exe$/i.test(s) || s.length > 400) return 'Only a program file (.exe) can be blocked.';
  if (isInsideWindowsDirectory(s)) return 'Parts of Windows itself cannot be blocked here — that could cut off your internet or Windows Update.';
  if (path.resolve(s).toLowerCase() === path.resolve(process.execPath).toLowerCase()) return 'OpenCrate cannot block itself.';
  return '';
}
async function blockApp(payload) {
  if (!IS_WINDOWS) return { ok: false, message: 'Blocking apps is available on Windows. On Linux, use OpenSnitch or Portmaster.' };
  const p = isPlainObject(payload) ? payload : {};
  const problem = validProgram(p.path); if (problem) return { ok: false, message: problem };
  const label = String(p.name || path.basename(p.path)).replace(/[\r\n]/g, ' ').slice(0, 80);
  const res = await runOpenCrateScript((resultFile) => `
$ErrorActionPreference = 'Stop'
$r = [ordered]@{ ok = $false; message = '' }
try {
  Get-NetFirewallRule -Group '${RULE_GROUP}' -ErrorAction SilentlyContinue | Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -eq ${powershellLiteral(p.path)} } | Remove-NetFirewallRule
  foreach ($dir in 'Outbound','Inbound') {
    New-NetFirewallRule -DisplayName ("OpenCrate: block " + ${powershellLiteral(label)} + " ($dir)") -Group '${RULE_GROUP}' -Direction $dir -Action Block -Program ${powershellLiteral(p.path)} -Profile Any -Description 'Created by OpenCrate. Remove it in OpenCrate (Windows tune-up -> Network) or in Windows Defender Firewall.' | Out-Null
  }
  $r.ok = $true
} catch { $r.message = [string]$_ }
Set-Content -LiteralPath ${powershellLiteral(resultFile || '')} -Value (ConvertTo-Json -InputObject $r -Compress) -Encoding UTF8
`, true, 120000);
  const v = res.ok && res.value && res.value[0];
  if (!res.ok) return { ok: false, declined: Boolean(res.declined), message: res.message };
  return v && v.ok ? { ok: true, message: `${label} can no longer reach the internet or your network.` } : { ok: false, message: (v && v.message) || 'Windows Firewall did not accept the rule.' };
}
async function unblockApp(payload) {
  if (!IS_WINDOWS) return { ok: false, message: 'Not available on this system.' };
  const p = isPlainObject(payload) ? payload : {};
  const program = String(p.path || '');
  if (!program || program.length > 400) return { ok: false, message: 'Nothing to unblock.' };
  const res = await runOpenCrateScript((resultFile) => `
$ErrorActionPreference = 'Stop'
$r = [ordered]@{ ok = $false; message = ''; removed = 0 }
try {
  $rules = @(Get-NetFirewallRule -Group '${RULE_GROUP}' -ErrorAction SilentlyContinue | Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -eq ${powershellLiteral(program)} })
  $rules | Remove-NetFirewallRule
  $r.removed = $rules.Count; $r.ok = $true
} catch { $r.message = [string]$_ }
Set-Content -LiteralPath ${powershellLiteral(resultFile || '')} -Value (ConvertTo-Json -InputObject $r -Compress) -Encoding UTF8
`, true, 120000);
  const v = res.ok && res.value && res.value[0];
  if (!res.ok) return { ok: false, declined: Boolean(res.declined), message: res.message };
  return v && v.ok ? { ok: true, message: 'The app can reach the internet again.' } : { ok: false, message: (v && v.message) || 'The rule could not be removed.' };
}

handleIpc('net:tools', async () => tools());
handleIpc('net:connections', async () => (IS_WINDOWS || IS_LINUX ? connections() : { ok: false, message: 'Not available on this system.', apps: [], listening: [] }));
handleIpc('net:capture-start', async (_event, payload) => startCapture(payload));
handleIpc('net:capture-stop', async () => stopCapture());
handleIpc('net:capture-status', async () => captureStatus());
handleIpc('net:capture-packets', async (_event, payload) => capturePackets(payload));
handleIpc('net:capture-packet', async (_event, payload) => capturePacket(payload));
handleIpc('net:capture-save', async () => saveCapture());
handleIpc('net:open-wireshark', async () => openInWireshark());
handleIpc('net:block', async (_event, payload) => blockApp(payload));
handleIpc('net:unblock', async (_event, payload) => unblockApp(payload));

module.exports = { splitHostPort, ownerHint, captureOptions, pktmonFilterArgs, tcpdumpFilter, windowsCaptureScript, linuxCaptureScript, socketOwners, validProgram, _capture: () => capture, _finishCapture: finishCapture, _setCapture: (c) => { capture = { ...capture, ...c }; } };
