// OpenCrate 1.6.5 — Windows tune-up / Linux tune-up → Network.
// Apps online (live), Open ports, and Packet capture with a decoded packet list.
const netState = {
  tab: 'apps', scope: 'all', search: '', paused: false, timer: null, busy: false, data: null, open: new Set(), tools: null,
  showLocalPorts: false,
  capture: { status: null, poll: null, filter: '', rows: [], matched: 0, total: 0, offset: 0, selected: null, detail: null, options: { duration: 30, protocol: '', port: '', ip: '' } }
};
const NET_REFRESH_MS = 6000;

function formatRate(bytesPerSecond) { return `${formatBytes(Math.round(bytesPerSecond))}/s`; }
function netScopeLabel(scope) { return scope === 'internet' ? 'Internet' : scope === 'local' ? 'Local network' : scope === 'multicast' || scope === 'broadcast' ? 'Local network (everyone)' : scope === 'loopback' ? 'This PC' : ''; }

// ---------------------------------------------------------------- live views
function startNetwork() {
  if (!api.netConnections) return;
  if (!netState.tools) api.netTools().then((t) => { netState.tools = t; if (netState.tab === 'capture') renderCapture(); }).catch(() => {});
  if (netState.tab !== 'capture') refreshNetwork();
  else refreshCaptureStatus();
  clearInterval(netState.timer);
  netState.timer = setInterval(() => { if (!document.hidden && !netState.paused && netState.tab !== 'capture') refreshNetwork(); }, NET_REFRESH_MS);
}
function stopNetwork() { clearInterval(netState.timer); netState.timer = null; }

async function refreshNetwork() {
  if (netState.busy) return;
  netState.busy = true;
  try { netState.data = await api.netConnections(); } catch (error) { netState.data = { ok: false, message: error.message }; }
  netState.busy = false;
  renderNetwork();
}

function renderNetwork() {
  const d = netState.data; if (!d) return;
  $('#net-count-apps').textContent = d.ok ? String(d.apps.length) : '';
  $('#net-count-ports').textContent = d.ok ? String(d.listening.filter((l) => l.bind !== 'this-pc').length) : '';
  if (netState.tab === 'apps') renderNetApps(); else if (netState.tab === 'ports') renderNetPorts();
}

function connectionLine(c) {
  const who = c.domain ? `${escapeHtml(c.domain)}<small>${escapeHtml(c.remote)}</small>` : `${escapeHtml(c.remote)}`;
  const owner = `<span class="net-owner">${escapeHtml(c.owner || '')}</span>`;
  return `<li><span class="net-remote">${who}</span>${owner}<span class="net-port">${escapeHtml(c.service ? `${c.rport} · ${c.service}` : String(c.rport))}</span><span class="net-scope ${escapeHtml(c.scope)}">${escapeHtml(netScopeLabel(c.scope))}</span><span class="net-state">${escapeHtml(c.proto)} ${escapeHtml(c.state === 'ESTABLISHED' ? 'connected' : c.state.toLowerCase().replace(/_/g, ' '))}</span></li>`;
}

function renderNetApps() {
  const d = netState.data; const box = $('#net-apps-body'); if (!box || !d) return;
  if (!d.ok) { box.innerHTML = `<div class="empty-panel">${escapeHtml(d.message || 'Network connections are not available.')}</div>`; return; }
  const q = netState.search.trim().toLowerCase();
  const apps = d.apps.map((a) => {
    const conns = a.connections.filter((c) => netState.scope === 'all' || (netState.scope === 'internet' ? c.scope === 'internet' : c.scope !== 'internet'));
    return { ...a, shown: conns };
  }).filter((a) => a.shown.length && (!q || `${a.name} ${a.process} ${a.services.join(' ')} ${a.shown.map((c) => `${c.domain} ${c.remote} ${c.owner}`).join(' ')}`.toLowerCase().includes(q)));
  const totalInternet = d.apps.reduce((n, a) => n + a.internet, 0);
  const blockedPrograms = [...new Map((d.blocked || []).map((b) => [b.program.toLowerCase(), b])).values()];
  const summary = `<div class="net-summary"><span><strong>${d.apps.length}</strong> ${escapeHtml('apps online')}</span><span><strong>${totalInternet}</strong> ${escapeHtml('internet connections')}</span>${d.rates ? `<span>${escapeHtml('Speeds are measured for TCP connections between refreshes.')}</span>` : `<span>${escapeHtml('To see how much data each app uses, run a short packet capture.')}</span>`}${netState.paused ? `<span class="net-paused">${escapeHtml('Paused')}</span>` : ''}</div>`;
  const blocked = d.canBlock && blockedPrograms.length ? `<section class="net-blocked"><h3>${escapeHtml('Blocked by OpenCrate')}</h3><ul>${blockedPrograms.map((b) => `<li><span title="${escapeHtml(b.program)}">${escapeHtml(b.program.split('\\').pop())}</span><small>${escapeHtml(b.program)}</small><button class="button button-quiet" data-net-unblock="${escapeHtml(b.program)}">Allow again</button></li>`).join('')}</ul></section>` : '';
  const partial = d.partial ? `<p class="fine-print">${escapeHtml('Connections of apps run by other users or by the system are listed as “System” — Linux only shows their owner to administrators.')}</p>` : '';
  const rows = apps.map((a) => {
    const open = netState.open.has(a.key);
    const rate = a.rate && (a.rate.up + a.rate.down) > 0 ? `<span class="net-rate">↑ ${escapeHtml(formatRate(a.rate.up))} · ↓ ${escapeHtml(formatRate(a.rate.down))}</span>` : '';
    const svc = a.services.length ? `<small class="net-services" title="${escapeHtml(a.services.join(', '))}">${escapeHtml(a.services.slice(0, 3).join(', '))}${a.services.length > 3 ? '…' : ''}</small>` : '';
    const where = [a.internet ? `${a.internet} internet` : '', a.local ? `${a.local} local` : ''].filter(Boolean).join(' · ');
    const canBlock = d.canBlock && a.path && !/^[a-z]:\\windows\\/i.test(a.path);
    const action = !d.canBlock ? '' : a.blocked ? `<button class="button button-quiet" data-net-unblock="${escapeHtml(a.path)}">Allow again</button>` : canBlock ? `<button class="button button-quiet net-block" data-net-block="${escapeHtml(a.path)}" data-net-name="${escapeHtml(a.name)}">Block internet</button>` : '';
    const top = a.shown.filter((c) => c.scope === 'internet').map((c) => c.owner || c.domain || '').filter(Boolean);
    const topText = [...new Set(top)].slice(0, 3).join(', ');
    return `<li class="net-app${open ? ' open' : ''}${a.blocked ? ' blocked' : ''}"><div class="net-app-row"><button class="net-app-toggle" data-net-app="${escapeHtml(a.key)}" aria-expanded="${open}"><span class="net-chevron" aria-hidden="true">▸</span><span class="net-app-name"><strong>${escapeHtml(a.name || 'Unknown')}</strong>${a.process && a.process !== a.name ? `<small>${escapeHtml(a.process)}</small>` : ''}${svc}</span></button><span class="net-app-where">${escapeHtml(where)}${topText ? `<small>${escapeHtml(`talks to ${topText}`)}</small>` : ''}</span>${rate}${a.blocked ? `<span class="net-badge blocked">${escapeHtml('Blocked')}</span>` : ''}<span class="net-app-actions">${action}</span></div>${open ? `<ul class="net-conns">${a.shown.slice(0, 80).map(connectionLine).join('')}</ul>${a.shown.length > 80 ? `<p class="fine-print">${escapeHtml(`and ${a.shown.length - 80} more`)}</p>` : ''}` : ''}</li>`;
  }).join('');
  box.innerHTML = `${summary}${blocked}${rows ? `<ul class="net-apps">${rows}</ul>` : `<div class="empty-panel">${escapeHtml(q ? 'No app matches your search.' : 'No app is connected right now.')}</div>`}${partial}
    ${!d.canBlock ? `<p class="fine-print">${escapeHtml('Linux has no built-in way to block a single app. OpenSnitch and Portmaster (in Explore) ask you which apps may go online.')} <button class="text-button" data-net-plan="opensnitch">${escapeHtml('Add OpenSnitch to the plan')}</button></p>` : `<p class="fine-print">${escapeHtml('“Block internet” adds two Windows Firewall rules for that program (in and out). The firewall stays on; parts of Windows itself cannot be blocked here.')}</p>`}`;
}

const RISK_TEXT = {
  'Remote Desktop': 'Lets other devices control this PC. Keep it only if you use Remote Desktop, and never open it to the internet.',
  'SMB (file sharing)': 'Shares files and printers with your network. Fine at home; turn sharing off on public Wi-Fi.',
  'NetBIOS / file sharing': 'Old file-sharing protocol. Fine at home; turn sharing off on public Wi-Fi.',
  'VNC (remote desktop)': 'Lets other devices see and control this PC. Make sure it has a strong password.',
  SSH: 'Lets other devices log in to this PC. Make sure only key or strong-password logins are allowed.',
  Telnet: 'An old, unencrypted remote login. Turn it off unless you really need it.',
  FTP: 'Unencrypted file transfer. Passwords travel in plain text.'
};
function renderNetPorts() {
  const d = netState.data; const box = $('#net-ports-body'); if (!box || !d) return;
  if (!d.ok) { box.innerHTML = `<div class="empty-panel">${escapeHtml(d.message || 'Open ports are not available.')}</div>`; return; }
  const list = d.listening.filter((l) => netState.showLocalPorts || l.bind !== 'this-pc');
  const bindText = { all: 'Every network', 'one-network': 'One network', 'this-pc': 'This PC only' };
  const risky = list.filter((l) => l.risky && l.bind !== 'this-pc');
  box.innerHTML = `${risky.length ? `<div class="net-findings">${risky.slice(0, 6).map((l) => `<p class="net-finding warn"><strong>${escapeHtml(`${l.risky} is open (port ${l.port})`)}</strong> ${escapeHtml(RISK_TEXT[l.risky] || 'Make sure you need it.')}</p>`).join('')}</div>` : `<p class="net-finding ok">${escapeHtml('No remote-control or file-sharing ports are open to your network.')}</p>`}
    <div class="proc-table net-table" role="table" aria-label="Open ports"><div class="proc-row proc-head net-port-row" role="row"><span role="columnheader">App</span><span role="columnheader">Port</span><span role="columnheader">What it is</span><span role="columnheader">Reachable from</span></div>
    ${list.length ? list.map((l) => `<div class="proc-row net-port-row${l.risky && l.bind !== 'this-pc' ? ' risky' : ''}" role="row"><span role="cell" class="proc-name" title="${escapeHtml(l.path || l.name)}">${escapeHtml(l.name || 'System')}${l.services.length ? `<small>${escapeHtml(l.services.slice(0, 2).join(', '))}</small>` : ''}</span><span role="cell">${escapeHtml(`${l.port} ${l.proto}`)}</span><span role="cell">${escapeHtml(l.service || '—')}</span><span role="cell"><span class="net-scope ${l.bind === 'this-pc' ? 'loopback' : 'local'}">${escapeHtml(bindText[l.bind] || l.bind)}</span></span></div>`).join('') : `<div class="empty-panel">${escapeHtml('No app is waiting for incoming connections.')}</div>`}</div>
    <p class="fine-print">${escapeHtml('An open port means an app is waiting for connections. Your firewall and router decide whether others can actually reach it — “Every network” means it would accept them from any network this PC joins.')}</p>`;
}

// ---------------------------------------------------------------- packet capture
const CAPTURE_QUICK = [
  ['', 'All packets'], ['new', 'New connections'], ['dns', 'Name lookups'], ['unencrypted', 'Unencrypted'],
  ['in', 'Incoming'], ['out', 'Outgoing'], ['internet', 'Internet only'], ['reset', 'Refused or reset']
];
function durationLabel(s) { return s < 60 ? `${s} seconds` : s === 60 ? '1 minute' : `${s / 60} minutes`; }

async function refreshCaptureStatus() {
  try { netState.capture.status = await api.netCaptureStatus(); } catch (error) { netState.capture.status = { state: 'error', message: error.message }; }
  const st = netState.capture.status.state;
  if (st === 'starting' || st === 'capturing' || st === 'processing') {
    if (!netState.capture.poll) netState.capture.poll = setInterval(refreshCaptureStatus, 1000);
  } else if (netState.capture.poll) { clearInterval(netState.capture.poll); netState.capture.poll = null; if (st === 'done') { netState.capture.offset = 0; await loadPackets(); } }
  if (st === 'done' && !netState.capture.rows.length && netState.capture.total === 0) await loadPackets();
  renderCapture();
}

async function loadPackets(append = false) {
  const c = netState.capture;
  const r = await api.netCapturePackets({ filter: c.filter, offset: append ? c.rows.length : 0, limit: 300 }).catch(() => null);
  if (!r || !r.ok) return;
  c.rows = append ? c.rows.concat(r.rows) : r.rows; c.matched = r.matched; c.total = r.total;
  if (!append) { c.selected = null; c.detail = null; }
}

function packetInfo(r) {
  if (r.dns) {
    const q = r.dns.q[0] ? r.dns.q[0].name : '';
    if (!r.dns.r) return `Lookup ${q}${r.dns.q[0] && r.dns.q[0].type !== 'A' ? ` (${r.dns.q[0].type})` : ''}`;
    if (r.dns.rc === 3) return `Answer: ${q} does not exist`;
    const a = r.dns.a.filter((x) => x.type !== 'CNAME').map((x) => x.data);
    return a.length ? `Answer: ${q} → ${a.slice(0, 2).join(', ')}${a.length > 2 ? '…' : ''}` : `Answer for ${q}`;
  }
  if (r.sni) return `Opens an encrypted connection to ${r.sni}`;
  if (r.http) return `Unencrypted ${r.http.method} ${r.http.host}${r.http.path.slice(0, 60)}`;
  if (r.quic) return 'Encrypted web traffic (QUIC / HTTP/3)';
  if (r.proto === 'TCP') {
    if (r.fl & 4) return 'Connection refused or reset';
    if ((r.fl & 2) && !(r.fl & 16)) return 'Asks to open a connection';
    if ((r.fl & 2) && (r.fl & 16)) return 'Accepts the connection';
    if (r.fl & 1) return 'Closes the connection';
    if (r.tlsData) return `Encrypted data · ${r.pl} bytes`;
    return r.pl ? `Data · ${r.pl} bytes` : 'Acknowledgement';
  }
  if (r.proto === 'ICMP' || r.proto === 'ICMPv6') return ({ 0: 'Ping answer', 8: 'Ping', 3: 'Destination unreachable', 11: 'Time exceeded', 128: 'Ping', 129: 'Ping answer', 135: 'Looks for a device on the network', 136: 'A device answers', 133: 'Looks for the router', 134: 'The router announces itself' })[r.icmp] || `${r.proto} message`;
  if (r.proto === 'ARP') return r.arp === 1 ? `Who has ${r.dst}?` : `${r.src} is here`;
  if (r.proto === 'UDP') return r.pl ? `Data · ${r.pl} bytes` : 'Empty datagram';
  return r.proto || r.l3 || 'Unknown';
}
function protocolLabel(r) {
  if (r.dns) return 'DNS'; if (r.quic) return 'QUIC'; if (r.sni || r.tlsData) return 'TLS'; if (r.http) return 'HTTP';
  return r.proto || r.l3 || '?';
}
function hexDump(hex) {
  const bytes = hex.match(/../g) || []; const lines = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const ascii = chunk.map((b) => { const n = parseInt(b, 16); return n >= 32 && n < 127 ? String.fromCharCode(n) : '·'; }).join('');
    lines.push(`${i.toString(16).padStart(4, '0')}  ${chunk.join(' ').padEnd(47, ' ')}  ${ascii}`);
  }
  return lines.join('\n');
}

function captureForm(t) {
  const o = netState.capture.options;
  const durations = (t && t.durations) || [15, 30, 60, 120, 300, 600];
  return `<div class="net-capture-form">
    <label>${escapeHtml('How long')}<select id="net-cap-duration" class="settings-select">${durations.map((s) => `<option value="${s}"${Number(o.duration) === s ? ' selected' : ''}>${escapeHtml(durationLabel(s))}</option>`).join('')}</select></label>
    <label>${escapeHtml('Protocol')}<select id="net-cap-protocol" class="settings-select"><option value="">${escapeHtml('Any')}</option><option value="tcp"${o.protocol === 'tcp' ? ' selected' : ''}>TCP</option><option value="udp"${o.protocol === 'udp' ? ' selected' : ''}>UDP</option><option value="icmp"${o.protocol === 'icmp' ? ' selected' : ''}>ICMP (ping)</option></select></label>
    <label>${escapeHtml('Port')}<input id="net-cap-port" class="settings-input" inputmode="numeric" placeholder="${escapeHtml('any')}" value="${escapeHtml(o.port)}" maxlength="5"></label>
    <label>${escapeHtml('Address')}<input id="net-cap-ip" class="settings-input" placeholder="${escapeHtml('any')}" value="${escapeHtml(o.ip)}" maxlength="45" spellcheck="false"></label>
    <button class="button button-primary" id="net-cap-start">${escapeHtml('Start capture')}</button>
  </div>`;
}

function renderCapture() {
  const box = $('#net-capture-body'); if (!box) return;
  const t = netState.tools; const c = netState.capture; const s = c.status || { state: 'idle' };
  if (!t) { box.innerHTML = `<div class="empty-panel">${escapeHtml('Checking the capture tools…')}</div>`; return; }
  const intro = `<div class="net-capture-intro"><p>${escapeHtml(t.platform === 'windows'
    ? 'Records the packets that pass through your network adapters for a short time, using Packet Monitor, which is built into Windows. It needs administrator approval each time.'
    : 'Records the packets that pass through your network adapters for a short time, using tcpdump. It asks for your password each time.')}</p><p class="fine-print">${escapeHtml('OpenCrate keeps the first 512 bytes of each packet — enough for addresses, names and headers. The capture stays on this PC and is deleted when OpenCrate closes, unless you save it. Encrypted traffic (most of it) stays unreadable; you see where it goes, not what it says.')}</p></div>`;
  if (!t.capture) {
    box.innerHTML = `${intro}<div class="net-finding warn">${t.platform === 'windows'
      ? escapeHtml('Packet Monitor (pktmon) was not found. It is part of Windows 10 version 2004 and newer — update Windows to use packet capture.')
      : `${escapeHtml('tcpdump is needed for packet capture. Install it with your package manager:')}<div class="net-code"><code id="net-install-hint">${escapeHtml(t.installHint)}</code><button class="text-button" data-net-copy="net-install-hint">${escapeHtml('Copy')}</button></div>`}</div>`;
    return;
  }
  let body = '';
  if (s.state === 'starting' || s.state === 'capturing') {
    const pct = s.max ? Math.min(100, Math.round((s.elapsed / s.max) * 100)) : 0;
    body = `<div class="net-capture-live"><div><strong>${escapeHtml(s.state === 'starting' ? 'Waiting for administrator approval…' : 'Capturing…')}</strong><span>${escapeHtml(s.state === 'capturing' ? `${s.elapsed} of ${s.max} seconds` : 'Approve the prompt to start.')}</span></div><div class="net-progress"><i data-net-progress="${pct}"></i></div><button class="button button-quiet" id="net-cap-stop">${escapeHtml('Stop now')}</button></div>`;
  } else if (s.state === 'processing') {
    body = `<div class="net-capture-live"><div><strong>${escapeHtml('Reading the capture…')}</strong></div></div>`;
  } else {
    body = captureForm(t) + (s.state === 'error' ? `<p class="net-finding ${s.declined ? '' : 'warn'}">${escapeHtml(s.message || 'The capture did not run.')}</p>` : '');
  }
  box.innerHTML = `${intro}${body}${s.state === 'done' && s.summary ? captureResults(s.summary, t) : ''}`;
  // widths through the DOM: the page's security policy does not allow inline style attributes
  const bar = box.querySelector('[data-net-progress]'); if (bar) bar.style.width = `${bar.dataset.netProgress}%`;
  for (const el of box.querySelectorAll('[data-net-bar]')) el.style.width = `${Math.max(2, Number(el.dataset.netBar) || 0)}%`;
}

function captureResults(sum, t) {
  const c = netState.capture;
  const f = sum.findings;
  const findings = [];
  if (f.unencrypted.length) findings.push(['warn', `Unencrypted traffic to ${f.unencrypted.slice(0, 3).map((u) => u.name).join(', ')}${f.unencrypted.length > 3 ? '…' : ''}`, 'Anyone on the same network could read it. Prefer apps and sites that use HTTPS.']);
  if (f.incoming.length) findings.push(['warn', `${f.incoming.reduce((n, x) => n + x.count, 0)} incoming connection attempt(s) from the internet`, `To ${f.incoming.slice(0, 3).map((x) => `port ${x.port}${x.service ? ` (${x.service})` : ''}`).join(', ')}. If you didn't set this up, check Open ports and your router's port forwarding.`]);
  if (f.dnsServers.length) findings.push(['', `Name lookups went to ${f.dnsServers.map((d) => d.ip).join(', ')}`, f.dnsServers.some((d) => d.scope === 'internet') ? 'A public DNS server answers your lookups directly.' : 'Your router answers your lookups (it usually asks your internet provider).']);
  if (f.lookups) findings.push(['', `${f.lookups} different names looked up`, 'Every website and service starts with a lookup — the Name lookups filter shows them all.']);
  if (f.resets > 20) findings.push(['', `${f.resets} connections were refused or reset`, 'A few are normal. Many can mean an app keeps retrying a server that is down or blocked.']);
  if (!findings.length) findings.push(['ok', 'Nothing unusual found', 'No unencrypted traffic and no incoming attempts from the internet.']);
  const apps = sum.apps.slice(0, 12);
  const dests = sum.destinations.filter((d) => d.scope === 'internet').slice(0, 12);
  const maxApp = Math.max(1, ...apps.map((a) => a.up + a.down));
  const filterChips = CAPTURE_QUICK.map(([v, label]) => `<button class="net-chip${c.filter === v ? ' active' : ''}" data-net-quick="${escapeHtml(v)}" aria-pressed="${c.filter === v}">${escapeHtml(label)}</button>`).join('');
  const rows = c.rows.map((r) => `<div class="proc-row net-pkt-row${c.selected === r.i ? ' selected' : ''}" role="row" tabindex="0" data-net-pkt="${r.i}"><span role="cell">${r.i + 1}</span><span role="cell">${(r.t / 1000).toFixed(3)}</span><span role="cell" class="proc-name" title="${escapeHtml(r.app || '')}">${escapeHtml(r.app || '—')}</span><span role="cell" class="net-dir ${escapeHtml(r.dir)}" title="${escapeHtml(r.dir === 'out' ? 'Sent' : r.dir === 'in' ? 'Received' : '')}">${r.dir === 'out' ? '↑' : r.dir === 'in' ? '↓' : '⟲'}</span><span role="cell" class="net-addr" title="${escapeHtml(`${r.src}${r.sp ? `:${r.sp}` : ''} → ${r.dst}${r.dp ? `:${r.dp}` : ''}`)}">${escapeHtml(r.domain || r.remote || r.dst)}${r.dir === 'in' ? `<small>${escapeHtml(r.sp ? `from port ${r.sp}` : '')}</small>` : `<small>${escapeHtml(r.dp ? `port ${r.dp}` : '')}</small>`}</span><span role="cell">${escapeHtml(protocolLabel(r))}</span><span role="cell">${r.len}</span><span role="cell" class="net-info">${escapeHtml(packetInfo(r))}</span></div>`).join('');
  return `<section class="net-results">
    <div class="net-results-head"><h3>${escapeHtml('Capture results')}</h3><div class="net-results-actions"><button class="button button-quiet" id="net-cap-save">${escapeHtml('Save capture…')}</button><button class="button button-quiet" id="net-cap-wireshark">${escapeHtml(t.wireshark ? 'Open in Wireshark' : 'Get Wireshark')}</button></div></div>
    <div class="net-stats"><div><strong>${sum.packets.toLocaleString()}</strong><span>${escapeHtml('packets')}</span></div><div><strong>${escapeHtml(formatBytes(sum.bytesIn))}</strong><span>${escapeHtml('received')}</span></div><div><strong>${escapeHtml(formatBytes(sum.bytesOut))}</strong><span>${escapeHtml('sent')}</span></div><div><strong>${escapeHtml(`${(sum.duration / 1000).toFixed(sum.duration < 10000 ? 1 : 0)} s`)}</strong><span>${escapeHtml('recorded')}</span></div></div>
    ${sum.truncated ? `<p class="fine-print">${escapeHtml(`The capture was very large; the first ${sum.maxPackets.toLocaleString()} packets are shown. Save it to open everything in Wireshark.`)}</p>` : ''}
    <div class="net-findings">${findings.map(([tone, title, text]) => `<p class="net-finding ${tone}"><strong>${escapeHtml(title)}</strong> ${escapeHtml(text)}</p>`).join('')}</div>
    <div class="net-two">
      <section class="privacy-card"><h3>${escapeHtml('Which apps used the network')}</h3><ul class="net-bars">${apps.map((a) => `<li><span class="net-bar-name" title="${escapeHtml(a.remotes.join(', '))}">${escapeHtml(a.name || 'Other / unknown')}</span><span class="net-bar"><i data-net-bar="${Math.round(((a.up + a.down) / maxApp) * 100)}"></i></span><span class="net-bar-val">↑ ${escapeHtml(formatBytes(a.up))} · ↓ ${escapeHtml(formatBytes(a.down))}</span></li>`).join('') || `<li class="privacy-empty">${escapeHtml('No app traffic was recorded.')}</li>`}</ul></section>
      <section class="privacy-card"><h3>${escapeHtml('Where the traffic went')}</h3><ul class="net-dests">${dests.map((d) => `<li><span title="${escapeHtml(d.ip)}">${escapeHtml(d.domain || d.ip)}${d.apps.length ? `<small>${escapeHtml(d.apps.join(', '))}</small>` : ''}</span><span>${escapeHtml(formatBytes(d.up + d.down))}</span></li>`).join('') || `<li class="privacy-empty">${escapeHtml('No internet traffic was recorded.')}</li>`}</ul></section>
    </div>
    <h3 class="net-packets-title">${escapeHtml('Packets')}</h3>
    <div class="net-chips net-quick" role="group" aria-label="Quick filters">${filterChips}</div>
    <div class="net-toolbar"><div class="search-wrap compact net-filter"><span class="search-icon">⌕</span><input id="net-cap-filter" type="search" value="${escapeHtml(c.filter)}" placeholder="${escapeHtml('Filter: e.g. dns · port:443 · app:chrome · domain:google · out internet · not tcp')}" aria-label="Filter packets" spellcheck="false"></div><span class="net-count">${escapeHtml(`Showing ${c.rows.length.toLocaleString()} of ${c.matched.toLocaleString()} matching · ${c.total.toLocaleString()} in total`)}</span></div>
    <div class="proc-table net-table net-pkts" role="table" aria-label="Packets"><div class="proc-row proc-head net-pkt-row" role="row"><span role="columnheader">#</span><span role="columnheader">${escapeHtml('Time')}</span><span role="columnheader">App</span><span role="columnheader"></span><span role="columnheader">${escapeHtml('To / from')}</span><span role="columnheader">${escapeHtml('Protocol')}</span><span role="columnheader">${escapeHtml('Bytes')}</span><span role="columnheader">${escapeHtml('What happened')}</span></div>${rows || `<div class="empty-panel">${escapeHtml('No packet matches this filter.')}</div>`}</div>
    ${c.rows.length < c.matched ? `<button class="button button-quiet net-more" id="net-pkt-more">${escapeHtml(`Show more (${(c.matched - c.rows.length).toLocaleString()} left)`)}</button>` : ''}
    ${c.detail ? packetDetail(c.detail) : ''}
    <details class="net-help"><summary>${escapeHtml('How the filter works')}</summary><p>${escapeHtml('Words must all match. Use “or” for alternatives and “not” (or a minus sign) to exclude.')}</p><ul><li><code>dns</code>, <code>tcp</code>, <code>udp</code>, <code>https</code>, <code>quic</code>, <code>icmp</code>, <code>arp</code></li><li><code>in</code> / <code>out</code>, <code>internet</code> / <code>local</code></li><li><code>new</code> ${escapeHtml('(connection starts)')}, <code>reset</code>, <code>unencrypted</code></li><li><code>port:443</code>, <code>ip:192.168.1.10</code>, <code>app:steam</code>, <code>domain:microsoft</code></li><li>${escapeHtml('Any other word searches apps, names and addresses.')}</li></ul></details>
  </section>`;
}

function packetDetail(d) {
  const r = d.row || {};
  return `<section class="privacy-card net-detail" aria-label="Packet details"><header><h3>${escapeHtml(`Packet ${d.index + 1}`)}</h3><span class="net-detail-meta">${escapeHtml(`${d.length} bytes${d.captured < d.length ? ` · first ${d.captured} kept` : ''}${r.app ? ` · ${r.app}` : ''}`)}</span><button class="text-button" id="net-detail-close">${escapeHtml('Close')}</button></header>
    ${d.layers.map((l) => `<div class="net-layer"><strong>${escapeHtml(l.name)}</strong><dl>${l.fields.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl></div>`).join('')}
    <details><summary>${escapeHtml('Raw bytes')}</summary><pre class="net-hex">${escapeHtml(hexDump(d.hex))}</pre></details></section>`;
}

// ---------------------------------------------------------------- events
function setNetTab(tab) {
  netState.tab = tab;
  for (const b of $$('[data-net-tab]')) { const on = b.dataset.netTab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); }
  for (const name of ['apps', 'ports', 'capture']) $(`#net-view-${name}`)?.classList.toggle('hidden', name !== tab);
  $('#net-pause')?.classList.toggle('hidden', tab === 'capture');
  if (tab === 'capture') { if (!netState.tools) api.netTools().then((t) => { netState.tools = t; renderCapture(); }).catch(() => {}); refreshCaptureStatus(); }
  else if (netState.data) renderNetwork(); else refreshNetwork();
}

async function startCaptureFromForm() {
  const o = netState.capture.options;
  o.duration = Number($('#net-cap-duration')?.value || 30); o.protocol = $('#net-cap-protocol')?.value || '';
  o.port = String($('#net-cap-port')?.value || '').trim(); o.ip = String($('#net-cap-ip')?.value || '').trim();
  if (o.port && !(/^\d{1,5}$/.test(o.port) && Number(o.port) >= 1 && Number(o.port) <= 65535)) { notify('The port must be a number from 1 to 65535.', 'warning'); return; }
  if (o.ip && !/^[0-9a-fA-F:.]{2,45}$/.test(o.ip)) { notify('The address must be an IP address, like 192.168.1.10.', 'warning'); return; }
  netState.capture.rows = []; netState.capture.total = 0; netState.capture.matched = 0; netState.capture.detail = null; netState.capture.selected = null;
  const r = await api.netCaptureStart({ duration: o.duration, protocol: o.protocol, port: o.port ? Number(o.port) : '', ip: o.ip }).catch((error) => ({ ok: false, message: error.message }));
  if (!r.ok) { notify(r.message || 'The capture did not start.', 'warning'); return; }
  refreshCaptureStatus();
}

function wireNetwork() {
  const panel = $('#tuneup-panel-network'); if (!panel) return;
  panel.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-net-tab]'); if (tab) { setNetTab(tab.dataset.netTab); return; }
    const scope = e.target.closest('[data-net-scope]');
    if (scope) { netState.scope = scope.dataset.netScope; for (const b of $$('[data-net-scope]')) { const on = b === scope; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); } renderNetApps(); return; }
    if (e.target.closest('#net-pause')) { netState.paused = !netState.paused; const b = $('#net-pause'); b.textContent = netState.paused ? 'Resume' : 'Pause'; b.setAttribute('aria-pressed', String(netState.paused)); if (!netState.paused) refreshNetwork(); else renderNetwork(); return; }
    const appBtn = e.target.closest('[data-net-app]'); if (appBtn) { const k = appBtn.dataset.netApp; if (netState.open.has(k)) netState.open.delete(k); else netState.open.add(k); renderNetApps(); return; }
    const block = e.target.closest('[data-net-block]');
    if (block) {
      const name = block.dataset.netName || 'This app'; const program = block.dataset.netBlock;
      showModal({ title: `Block ${name} from the internet?`, body: 'OpenCrate adds two Windows Firewall rules for this program, so it can no longer reach the internet or your network. Windows asks for administrator approval. You can allow it again here at any time.', confirmText: 'Block it', icon: '⛔' }, async () => {
        const r = await api.netBlock({ path: program, name }).catch((error) => ({ ok: false, message: error.message }));
        notify(r.message || (r.ok ? 'Blocked.' : 'The app was not blocked.'), r.ok ? 'success' : 'warning'); refreshNetwork();
      });
      return;
    }
    const unblock = e.target.closest('[data-net-unblock]');
    if (unblock) { unblock.disabled = true; const r = await api.netUnblock({ path: unblock.dataset.netUnblock }).catch((error) => ({ ok: false, message: error.message })); notify(r.message || '', r.ok ? 'success' : 'warning'); refreshNetwork(); return; }
    const plan = e.target.closest('[data-net-plan]'); if (plan) { addToPlan(plan.dataset.netPlan); return; }
    const copy = e.target.closest('[data-net-copy]'); if (copy) { navigator.clipboard?.writeText($(`#${copy.dataset.netCopy}`).textContent).then(() => notify('Copied.', 'success')).catch(() => {}); return; }
    if (e.target.closest('#net-cap-start')) { startCaptureFromForm(); return; }
    if (e.target.closest('#net-cap-stop')) { await api.netCaptureStop(); refreshCaptureStatus(); return; }
    if (e.target.closest('#net-cap-save')) { const r = await api.netCaptureSave().catch((error) => ({ ok: false, message: error.message })); if (!r.canceled) notify(r.message || (r.ok ? 'Saved.' : 'The capture was not saved.'), r.ok ? 'success' : 'warning'); return; }
    if (e.target.closest('#net-cap-wireshark')) {
      const r = await api.netOpenWireshark().catch((error) => ({ ok: false, message: error.message }));
      if (r.missing) { addToPlan('wireshark'); return; }
      if (!r.ok) notify(r.message || 'Wireshark did not open.', 'warning'); return;
    }
    const quick = e.target.closest('[data-net-quick]'); if (quick) { netState.capture.filter = quick.dataset.netQuick; await loadPackets(); renderCapture(); return; }
    if (e.target.closest('#net-pkt-more')) { await loadPackets(true); renderCapture(); return; }
    if (e.target.closest('#net-detail-close')) { netState.capture.detail = null; netState.capture.selected = null; renderCapture(); return; }
    const row = e.target.closest('[data-net-pkt]'); if (row) showPacket(Number(row.dataset.netPkt));
  });
  panel.addEventListener('keydown', (e) => { const row = e.target.closest('[data-net-pkt]'); if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); showPacket(Number(row.dataset.netPkt)); } });
  panel.addEventListener('input', (e) => {
    if (e.target.id === 'net-search') { netState.search = e.target.value; renderNetApps(); }
    if (e.target.id === 'net-cap-filter') {
      clearTimeout(netState.capture.filterTimer);
      netState.capture.filterTimer = setTimeout(async () => { netState.capture.filter = e.target.value; await loadPackets(); const pos = e.target.selectionStart; renderCapture(); const f = $('#net-cap-filter'); if (f) { f.focus(); try { f.setSelectionRange(pos, pos); } catch { /* fine */ } } }, 250);
    }
  });
  panel.addEventListener('change', (e) => { if (e.target.id === 'net-ports-local') { netState.showLocalPorts = e.target.checked; renderNetPorts(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.tuneupTab === 'network' && netState.tab !== 'capture' && !netState.paused) refreshNetwork(); });
}
async function showPacket(index) {
  const c = netState.capture; c.selected = index;
  const d = await api.netCapturePacket(index).catch(() => null);
  c.detail = d && d.ok ? d : null; renderCapture();
  $('.net-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
