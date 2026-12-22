'use strict';
// Tune-up: system monitor, startup apps and services, repairs, cleanup, preferences, system controls and tweaks.
// ---------------------------------------------------------------- Linux: system monitor
const MON_POINTS = 120; // two minutes at one sample every second (1.7.1: twice as often as before)
const mon = { timer: null, procTimer: null, busy: false, paused: false, specs: null, last: null, hist: { cpu: [], mem: [], swap: [], rx: [], tx: [], rd: [], wr: [], cpuT: [], gpuT: [], gpu: [] }, procs: [], procSort: 'cpu' };
const pushHist = (key, v) => { const a = mon.hist[key]; a.push(Number.isFinite(v) ? v : null); if (a.length > MON_POINTS) a.shift(); };
function formatRate(bps) { return Number.isFinite(bps) ? `${formatBytes(bps)}/s` : '—'; }
function formatUptime(sec) { const d = Math.floor(sec / 86400); const h = Math.floor((sec % 86400) / 3600); const m = Math.floor((sec % 3600) / 60); return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`; }
function cssVar(name, fallback) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; }
// Small dependency-free line chart. series: [{ data, color, fill }]; max: fixed top or 'auto'.
function drawChart(canvas, series, { max = 100 } = {}) {
  if (!canvas || !canvas.isConnected) return;
  const dpr = window.devicePixelRatio || 1; const w = canvas.clientWidth; const h = canvas.clientHeight; if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const top = max === 'auto' ? Math.max(1, ...series.flatMap((x) => x.data.filter(Number.isFinite))) * 1.15 : max;
  ctx.strokeStyle = cssVar('--line', '#232c38'); ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) { const y = Math.round((h / 4) * i) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  for (const s of series) {
    const pts = s.data.map((v, i) => (Number.isFinite(v) ? [w - ((s.data.length - 1 - i) * w) / (MON_POINTS - 1), h - 2 - (Math.min(v, top) / top) * (h - 4)] : null));
    const runs = []; let cur = []; for (const p of pts) { if (p) cur.push(p); else if (cur.length) { runs.push(cur); cur = []; } } if (cur.length) runs.push(cur);
    for (const r of runs) {
      if (s.fill) { ctx.beginPath(); ctx.moveTo(r[0][0], h); for (const [x, y] of r) ctx.lineTo(x, y); ctx.lineTo(r[r.length - 1][0], h); ctx.closePath(); ctx.globalAlpha = 0.14; ctx.fillStyle = s.color; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.beginPath(); r.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.strokeStyle = s.color; ctx.lineWidth = 1.6; ctx.stroke();
    }
  }
}
function monCard(id, title, extra = '') { return `<article class="monitor-card" id="mon-${id}"><div class="monitor-card-head"><span>${escapeHtml(title)}</span><strong id="mon-${id}-value">—</strong></div><small id="mon-${id}-sub">&nbsp;</small><canvas class="monitor-chart" id="mon-${id}-chart" aria-hidden="true"></canvas>${extra}</article>`; }
function renderMonitorShell(sample) {
  const gpus = sample?.gpus || [];
  $('#monitor-grid').innerHTML = monCard('cpu', 'Processor', '<div class="core-bars" id="mon-cores" aria-hidden="true"></div>') + monCard('mem', 'Memory')
    + gpus.map((g, i) => monCard(`gpu${i}`, `Graphics · ${g.vendor}`)).join('') + monCard('net', 'Network') + monCard('disk', 'Disk activity')
    + `<article class="monitor-card monitor-temps" id="mon-temps"><div class="monitor-card-head"><span>Temperatures</span><strong id="mon-temps-value">—</strong></div><small id="mon-temps-sub">&nbsp;</small><canvas class="monitor-chart" id="mon-temps-chart" aria-hidden="true"></canvas><div class="sensor-list" id="mon-sensors"></div></article>`;
  mon.gpuCount = gpus.length;
  layoutMonitorGrid();
}
// Each part in its own text node, so the interface translation can match every part separately.
function joinParts(list, sep = ' · ') { return list.filter(Boolean).map((p) => `<span>${escapeHtml(String(p))}</span>`).join(`<span class="sep">${sep}</span>`); }
const SPEC = {
  cores: (n) => `${n} cores`, threads: (n) => `${n} threads`, upTo: (ghz) => `up to ${ghz} GHz`, swap: (size) => `swap ${size}`, pageFile: (size) => `page file ${size}`, noSwap: () => 'no swap',
  vram: (size) => `${size} VRAM`, vramUse: (used, total) => `VRAM ${used} / ${total}`, driver: (name) => `driver ${name}`, removable: () => 'removable',
  health: (pct) => `health ${pct}%`, cycles: (n) => `${n} cycles`, chargeLimit: (pct) => `charge limit ${pct}%`, graphicsN: (n) => `Graphics ${n}`, driveN: (name) => `Drive ${name}`, batteryN: (name) => `Battery ${name}`
};
const BATTERY_STATUS = { Charging: 'Charging', Discharging: 'Discharging', Full: 'Full', 'Not charging': 'Not charging', Unknown: 'Unknown' };
const REPAIR_GROUPS = { Packages: 'Packages', Apps: 'Apps', Hardware: 'Hardware', Desktop: 'Desktop', 'System files': 'System files', Network: 'Network' };
// Keep the monitor grid free of gaps: the temperatures card takes the rest of the last row
// (at least two columns); if only one column would be left, the card before it widens instead.
function layoutMonitorGrid() {
  const grid = $('#monitor-grid'); const temps = $('#mon-temps'); if (!grid || !temps) return;
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
  const cards = [...grid.querySelectorAll('.monitor-card:not(.monitor-temps)')];
  cards.forEach((c) => { c.style.gridColumn = ''; });
  if (cols < 2) { temps.style.gridColumn = ''; return; }
  const used = cards.length % cols; let left = cols - used;
  if (left === 1 && cards.length) { cards[cards.length - 1].style.gridColumn = 'span 2'; left = cols; }
  temps.style.gridColumn = `span ${Math.max(2, left)}`;
}
function legend(items) { return items.map(([tone, label]) => `<i class="lg lg-${tone}"></i>${escapeHtml(label)}`).join(' '); }
function renderMonitorSample(s) {
  if (!s?.ok) return;
  if (!$('#mon-cpu') || mon.gpuCount !== (s.gpus || []).length) renderMonitorShell(s);
  const green = cssVar('--green', '#b7f36b'); const cyan = cssVar('--cyan', '#84d8d0'); const orange = cssVar('--orange', '#ffb779');
  const set = (id, value, sub) => { const v = $(`#mon-${id}-value`); if (v) v.textContent = value; const t = $(`#mon-${id}-sub`); if (t && sub !== undefined) t.innerHTML = sub || '&nbsp;'; };
  pushHist('cpu', s.cpu.total);
  set('cpu', Number.isFinite(s.cpu.total) ? `${Math.round(s.cpu.total)}%` : '…', joinParts([s.cpu.mhz ? `${(s.cpu.mhz / 1000).toFixed(2)} GHz` : '', Number.isFinite(s.cpu.celsius) ? `${Math.round(s.cpu.celsius)} °C` : '', s.cpu.load?.length ? `Load ${s.cpu.load.map((x) => x.toFixed(2)).join(' / ')}` : '']));
  drawChart($('#mon-cpu-chart'), [{ data: mon.hist.cpu, color: green, fill: true }]);
  const cores = $('#mon-cores'); if (cores) { const per = s.cpu.perCore || []; if (cores.children.length !== per.length) cores.innerHTML = per.map(() => '<span></span>').join(''); per.forEach((v, i) => { const el = cores.children[i]; const pct = Number.isFinite(v) ? v : 0; el.style.setProperty('--v', `${pct}%`); el.title = `${Math.round(pct)}%`; }); }
  const m = s.memory; const memPct = m.total ? (m.used / m.total) * 100 : null; pushHist('mem', memPct); pushHist('swap', m.swapTotal ? (m.swapUsed / m.swapTotal) * 100 : null);
  set('mem', `${formatBytes(m.used)} / ${formatBytes(m.total)}`, `${legend([['cyan', `In use ${Math.round(memPct || 0)}%`]])}${m.swapTotal ? `  ${legend([['orange', IS_LINUX ? `Swap ${formatBytes(m.swapUsed)} / ${formatBytes(m.swapTotal)}` : `Page file ${formatBytes(m.swapUsed)} / ${formatBytes(m.swapTotal)}`]])}` : ''}`);
  drawChart($('#mon-mem-chart'), [{ data: mon.hist.mem, color: cyan, fill: true }, { data: mon.hist.swap, color: orange }]);
  (s.gpus || []).forEach((g, i) => {
    const key = `gpu${i}`; mon.hist[key] = mon.hist[key] || []; mon.hist[`${key}t`] = mon.hist[`${key}t`] || [];
    pushHist(key, g.busy); pushHist(`${key}t`, g.celsius);
    set(key, Number.isFinite(g.busy) ? `${Math.round(g.busy)}%` : (Number.isFinite(g.celsius) ? `${Math.round(g.celsius)} °C` : '—'), joinParts([g.name, g.vramTotal ? SPEC.vramUse(formatBytes(g.vramUsed), formatBytes(g.vramTotal)) : '', Number.isFinite(g.celsius) ? `${Math.round(g.celsius)} °C` : '', Number.isFinite(g.watts) ? `${Math.round(g.watts)} W` : '', Number.isFinite(g.busy) ? '' : 'Load is not reported by this driver']));
    drawChart($(`#mon-${key}-chart`), Number.isFinite(g.busy) ? [{ data: mon.hist[key], color: green, fill: true }] : [{ data: mon.hist[`${key}t`], color: orange }], { max: Number.isFinite(g.busy) ? 100 : 110 });
  });
  pushHist('rx', s.network.rxPerSec); pushHist('tx', s.network.txPerSec);
  set('net', `↓ ${formatRate(s.network.rxPerSec)}`, `${legend([['green', `Download ${formatRate(s.network.rxPerSec)}`], ['cyan', `Upload ${formatRate(s.network.txPerSec)}`]])}`);
  drawChart($('#mon-net-chart'), [{ data: mon.hist.rx, color: green, fill: true }, { data: mon.hist.tx, color: cyan }], { max: 'auto' });
  pushHist('rd', s.disk.readPerSec); pushHist('wr', s.disk.writePerSec);
  set('disk', formatRate((s.disk.readPerSec || 0) + (s.disk.writePerSec || 0)), `${legend([['green', `Read ${formatRate(s.disk.readPerSec)}`], ['orange', `Write ${formatRate(s.disk.writePerSec)}`]])}`);
  drawChart($('#mon-disk-chart'), [{ data: mon.hist.rd, color: green, fill: true }, { data: mon.hist.wr, color: orange }], { max: 'auto' });
  const gpuT = (s.gpus || []).map((g) => g.celsius).find(Number.isFinite);
  pushHist('cpuT', Number.isFinite(s.cpu.celsius) ? s.cpu.celsius : (s.temps || []).filter((t) => t.kind === 'system').map((t) => t.celsius)[0]); pushHist('gpuT', gpuT);
  const temps = s.temps || [];
  set('temps', Number.isFinite(s.cpu.celsius) ? `${Math.round(s.cpu.celsius)} °C` : (temps.length ? `${Math.round(Math.max(...temps.map((t) => t.celsius)))} °C` : '—'), temps.length ? legend([...(Number.isFinite(s.cpu.celsius) ? [['orange', 'Processor']] : []), ...(Number.isFinite(gpuT) ? [['cyan', 'Graphics']] : [])]) : (IS_LINUX ? 'No temperature sensors are exposed on this machine (common in virtual machines).' : 'Windows shares no temperature sensors on this PC.'));
  drawChart($('#mon-temps-chart'), [{ data: mon.hist.cpuT, color: orange }, { data: mon.hist.gpuT, color: cyan }], { max: 110 });
  renderMonitorHealth(s, memPct);
  const order = { cpu: 0, gpu: 1, disk: 2, system: 3, wifi: 4, other: 5 };
  const kindLabel = { cpu: 'Processor', gpu: 'Graphics', disk: 'Drive', system: 'Motherboard', wifi: 'Wi-Fi', other: 'Sensor' };
  const sensors = [...temps].sort((a, b) => order[a.kind] - order[b.kind] || b.celsius - a.celsius).slice(0, 12);
  const fans = (s.fans || []).filter((f) => f.rpm > 0).slice(0, 6);
  const sensorNote = s.note && !temps.some((t) => t.kind === 'cpu') ? `<p class="sensor-note">${escapeHtml(s.note)}</p>` : '';
  $('#mon-sensors').innerHTML = sensorNote + sensors.map((t) => { const hot = (t.critical && t.celsius >= t.critical - 10) || (!t.critical && t.celsius >= 90); return `<div class="sensor${hot ? ' hot' : ''}"><span>${joinParts([kindLabel[t.kind], t.label])}</span><b>${t.celsius.toFixed(0)} °C</b></div>`; }).join('') + fans.map((f) => `<div class="sensor"><span>${joinParts(['Fan', f.label])}</span><b>${f.rpm} RPM</b></div>`).join('');
}
// One plain sentence about how the PC is doing (the main read-out in Simple mode).
function renderMonitorHealth(s, memPct) {
  const el = $('#monitor-health'); if (!el) return;
  const recent = mon.hist.cpu.slice(-8).filter(Number.isFinite);
  const cpuAvg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
  const hot = Number.isFinite(s.cpu.celsius) && s.cpu.celsius >= 90;
  const issues = [];
  if (hot) issues.push('Your processor is running hot. Make sure the air vents are not blocked.');
  if (Number.isFinite(memPct) && memPct >= 90) issues.push('Memory is nearly full. Closing apps you are not using will help.');
  if (cpuAvg >= 90) issues.push('The processor has been very busy for a while.');
  el.className = `monitor-health ${issues.length ? 'warn' : 'ok'}`;
  el.textContent = issues.length ? issues.join(' ') : 'Everything looks normal.';
}
function renderSpecs(sp) {
  if (!sp?.ok) { $('#monitor-specs-body').innerHTML = '<div class="empty-panel">System specs could not be read.</div>'; return; }
  const row = (k, v) => (v ? `<div class="spec-row"><span>${escapeHtml(k)}</span><b>${Array.isArray(v) ? joinParts(v) : escapeHtml(String(v))}</b></div>` : '');
  const rowParts = (k, list) => (list.filter(Boolean).length ? row(k, list.filter(Boolean)) : '');
  const vols = (sp.volumes || []).map((v) => { const pct = v.size ? Math.round((v.used / v.size) * 100) : 0; return `<div class="spec-volume"><div><b>${escapeHtml(v.mount)}</b><span>${escapeHtml(v.type)} · ${formatBytes(v.free)} free of ${formatBytes(v.size)}</span></div><div class="spec-bar${pct >= 90 ? ' full' : ''}"><i data-pct="${pct}"></i></div></div>`; }).join('');
  const bats = (sp.batteries || []).map((b) => rowParts(SPEC.batteryN(b.name), [Number.isFinite(b.capacity) ? `${b.capacity}%` : '', BATTERY_STATUS[b.status] || b.status, Number.isFinite(b.health) ? SPEC.health(b.health) : '', Number.isFinite(b.cycles) && b.cycles > 0 ? SPEC.cycles(b.cycles) : '', Number.isFinite(b.chargeLimit) && b.chargeLimit < 100 ? SPEC.chargeLimit(b.chargeLimit) : ''])).join('');
  $('#monitor-specs-body').innerHTML = `<div class="spec-columns"><div class="spec-group"><h4>System</h4>${row(L('Windows', 'Distribution'), sp.system.distro)}${row(L('Version', 'Kernel'), sp.system.kernel)}${rowParts('Desktop', [sp.system.desktop, sp.system.session ? sp.system.session.toUpperCase() : ''])}${row('Computer name', sp.system.hostname)}${row('Uptime', formatUptime(sp.system.uptime))}${row('Device', [sp.device.vendor, sp.device.product].filter(Boolean).join(' '))}${row('Motherboard', sp.device.board)}${row('BIOS', sp.device.bios)}</div>`
    + `<div class="spec-group"><h4>Hardware</h4>${row('Processor', sp.cpu.model)}${rowParts('Cores', [SPEC.cores(sp.cpu.cores), SPEC.threads(sp.cpu.threads), sp.cpu.maxMHz ? SPEC.upTo((sp.cpu.maxMHz / 1000).toFixed(2)) : ''])}${row('CPU governor', sp.cpu.governor)}${rowParts('Memory', [formatBytes(sp.memory.total), sp.memory.swapTotal ? (IS_LINUX ? SPEC.swap(`${formatBytes(sp.memory.swapTotal)}${sp.memory.zram ? ' (zram)' : ''}`) : SPEC.pageFile(formatBytes(sp.memory.swapTotal))) : (IS_LINUX ? SPEC.noSwap() : '')])}${(sp.gpus || []).map((g, i) => rowParts(sp.gpus.length > 1 ? SPEC.graphicsN(i + 1) : 'Graphics', [g.name, g.vram ? SPEC.vram(formatBytes(g.vram)) : '', g.driver ? SPEC.driver(g.driver) : ''])).join('')}${(sp.disks || []).map((d) => rowParts(SPEC.driveN(d.name), [d.model, d.kind, formatBytes(d.size), d.removable ? SPEC.removable() : ''])).join('')}${bats}</div></div>`
    + (vols ? `<h4 class="spec-volumes-title">Storage</h4><div class="spec-volumes">${vols}</div>` : '');
  $$('#monitor-specs-body .spec-bar i[data-pct]').forEach((el) => { el.style.width = `${Number(el.dataset.pct) || 0}%`; });
  syncBatterySection(sp);
}
function specsText() {
  const sp = mon.specs; if (!sp?.ok) return '';
  const lines = [IS_LINUX ? `OS: ${sp.system.distro} (kernel ${sp.system.kernel}, ${sp.system.arch})` : `OS: ${sp.system.distro} (version ${sp.system.kernel}, ${sp.system.arch})`, sp.system.desktop ? `Desktop: ${[sp.system.desktop, sp.system.session].filter(Boolean).join(' / ')}` : '', sp.device.vendor || sp.device.product ? `Device: ${[sp.device.vendor, sp.device.product].filter(Boolean).join(' ')}` : '', `CPU: ${sp.cpu.model} (${sp.cpu.cores}C/${sp.cpu.threads}T)`, `Memory: ${formatBytes(sp.memory.total)}${sp.memory.swapTotal ? `, swap ${formatBytes(sp.memory.swapTotal)}` : ''}`,
    ...(sp.gpus || []).map((g) => `GPU: ${g.name}${g.driver ? ` (driver ${g.driver})` : ''}`), ...(sp.disks || []).map((d) => `Drive: ${d.model} ${d.kind} ${formatBytes(d.size)}`)];
  return lines.filter(Boolean).join('\n');
}
async function monitorTick() {
  if (mon.busy || mon.paused || document.hidden) return;
  mon.busy = true;
  try { const s = await api.getSystemSample(); mon.last = s; renderMonitorSample(s); } catch { /* next tick */ } finally { mon.busy = false; }
}
async function loadProcesses() {
  if (mon.paused || document.hidden || !$('#proc-table')) return;
  let r; try { r = await api.getProcesses({ sort: mon.procSort, limit: 150 }); } catch { return; }
  if (!r?.ok) return; mon.procs = r.items || []; if ($('#procs-count')) $('#procs-count').textContent = String(r.count || ''); renderProcesses();
}
function renderProcesses() {
  const q = ($('#proc-search')?.value || '').trim().toLowerCase();
  const rows = mon.procs.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.pid) === q).slice(0, 80);
  $('#proc-table').innerHTML = `<div class="proc-row proc-head" role="row"><span role="columnheader">Name</span><span role="columnheader">PID</span><span role="columnheader">Processor</span><span role="columnheader">Memory</span><span role="columnheader">Owner</span><span></span></div>`
    + (rows.length ? rows.map((p) => `<div class="proc-row" role="row"><span role="cell" class="proc-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span><span role="cell">${p.pid}</span><span role="cell">${Number.isFinite(p.cpu) ? `${p.cpu.toFixed(1)}%` : '…'}</span><span role="cell">${formatBytes(p.memory)}</span><span role="cell">${escapeHtml(p.user)}</span><span role="cell" class="proc-actions">${p.canEnd ? `<button class="text-button" data-proc-end="${p.pid}" data-proc-name="${escapeHtml(p.name)}">End</button><button class="text-button danger" data-proc-kill="${p.pid}" data-proc-name="${escapeHtml(p.name)}">Force</button>` : `<span class="proc-locked" title="${escapeHtml(p.why)}">🔒</span>`}</span></div>`).join('') : '<div class="empty-panel">No matching processes.</div>');
}
async function startMonitor() {
  if (!api.getSystemSample) return;
  if (isSimpleMode() && !mon.timer) $('#monitor-specs')?.removeAttribute('open');
  if (!mon.specs) { api.getSystemSpecs().then((sp) => { mon.specs = sp; renderSpecs(sp); }).catch(() => renderSpecs(null)); }
  else if (!$('#monitor-specs-body')?.children.length) renderSpecs(mon.specs);
  if (mon.timer) return;
  await monitorTick(); window.setTimeout(monitorTick, 700);
  mon.timer = window.setInterval(monitorTick, 1000);
  // Simple mode keeps the process list tucked away until it is opened (with a warning).
  syncSimpleProcs();
  if (!isSimpleMode() || mon.procsOpen) startProcessPolling();
}
function startProcessPolling() { if (mon.procTimer) return; loadProcesses(); mon.procTimer = window.setInterval(loadProcesses, 2000); }
function syncSimpleProcs() {
  const open = !isSimpleMode() || mon.procsOpen;
  $('#monitor-procs')?.classList.toggle('expanded', Boolean(mon.procsOpen));
  const toggle = $('#procs-simple-toggle');
  if (toggle) { toggle.textContent = mon.procsOpen ? 'Hide running programs' : 'Show running programs'; toggle.setAttribute('aria-expanded', open ? 'true' : 'false'); }
}
function toggleSimpleProcs() {
  mon.procsOpen = !mon.procsOpen; syncSimpleProcs();
  if (mon.procsOpen) startProcessPolling(); else if (mon.procTimer) { window.clearInterval(mon.procTimer); mon.procTimer = null; }
}
function stopMonitor() {
  if (mon.timer && api.stopMonitor) api.stopMonitor().catch(() => {});
  if (mon.timer) { window.clearInterval(mon.timer); mon.timer = null; }
  if (mon.procTimer) { window.clearInterval(mon.procTimer); mon.procTimer = null; }
}

// ---------------------------------------------------------------- Linux: startup apps and services
async function loadStartupAndServices() {
  if (!api.getStartupApps) return;
  // Simple mode keeps to startup apps; the services list stays tucked away behind a warning
  // until it is opened (like the advanced tweaks).
  const simple = isSimpleMode();
  const wantServices = !simple || Boolean(state.showServices);
  $('#tuneup-panel-startup .startup-columns')?.classList.toggle('simple-startup', !wantServices);
  $('#services-collapsed')?.classList.toggle('hidden', !simple || wantServices);
  $('#services-warning')?.classList.toggle('hidden', !simple || !wantServices);
  if (!insights.boot) loadBootImpact();
  const [st, sv] = await Promise.all([api.getStartupApps().catch(() => null), wantServices ? api.getServices().catch(() => null) : null]);
  state.startupData = st; state.servicesData = sv;
  renderStartup(st); if (wantServices) renderServices(sv);
}
function setServicesShown(on) {
  state.showServices = Boolean(on);
  loadStartupAndServices();
  window.requestAnimationFrame(() => $(on ? '#services-warning' : '#services-collapsed')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
}
function renderStartup(r) {
  const items = r?.items || [];
  $('#startup-list').innerHTML = items.length ? items.map((x) => `<div class="startup-row${x.enabled ? '' : ' is-off'}"><div class="settings-copy"><strong>${escapeHtml(x.name)}${x.admin ? ' <span class="admin-badge">🛡 admin</span>' : ''}</strong><p>${escapeHtml(x.comment || x.exec)}</p><small>${x.source === 'system' ? L('For all users of this PC', 'Added by your system or an installed package') : L('Just for you', 'Added by you or an app')}</small></div><div class="startup-actions">${x.enabled ? startupImpactFor(x) : ''}${x.removable ? `<button class="text-button" data-startup-remove="${escapeHtml(x.id)}">Remove</button>` : ''}<label class="switch" title="${x.enabled ? 'Starts when you sign in' : 'Does not start'}"><input type="checkbox" data-startup-toggle="${escapeHtml(x.id)}" ${x.enabled ? 'checked' : ''} aria-label="${escapeHtml(x.name)}"><span class="switch-slider"></span></label></div></div>`).join('')
    : '<div class="empty-panel">Nothing starts automatically when you sign in, apart from your desktop itself.</div>';
}
function renderServices(r) {
  const items = r?.items || [];
  $('#services-list').innerHTML = !r?.ok ? `<div class="empty-panel">${escapeHtml(r?.message || 'Services could not be read.')}</div>` : items.length ? items.map((x) => `<div class="startup-row service-row${x.enabled ? '' : ' is-off'}"><div class="settings-copy"><strong>${escapeHtml(x.label)} ${x.admin ? '<span class="admin-badge">🛡 admin</span>' : ''}${x.security ? ' <span class="security-badge">network-facing</span>' : ''}</strong><p><span>${escapeHtml(x.description)}</span> <span>${escapeHtml(x.advice)}</span></p><small>${joinParts([x.unit, x.running ? 'running now' : 'not running', x.startType === 'Manual' ? 'starts when needed' : x.enabled ? 'starts at boot' : x.masked || x.startType === 'Disabled' ? 'turned off' : 'does not start at boot'])}</small></div>${x.enabled ? serviceImpactFor(x) : ''}<label class="switch"><input type="checkbox" data-service-toggle="${escapeHtml(x.unit)}" ${x.enabled ? 'checked' : ''} aria-label="${escapeHtml(x.label)}"><span class="switch-slider"></span></label></div>`).join('')
    : '<div class="empty-panel">None of the optional services OpenCrate knows about are installed here.</div>';
}

// ---------------------------------------------------------------- Linux: repairs
async function loadRepairs() {
  if (!api.getRepairs) return;
  const r = await api.getRepairs().catch(() => null); const all = r?.items || [];
  // Simple mode: the everyday fixes only (sound, network, printing, the desktop, app menu, Flatpak).
  const simple = isSimpleMode();
  const items = simple ? all.filter((x) => SIMPLE_REPAIRS.has(x.id)) : all;
  $('#repair-simple-note')?.classList.toggle('hidden', !simple || items.length === all.length);
  const groups = [...new Set(items.map((x) => x.group))];
  $('#repair-grid').innerHTML = items.length ? groups.map((g) => `<section class="repair-box"><h3 class="repair-group">${escapeHtml(REPAIR_GROUPS[g] || g)}</h3>${items.filter((x) => x.group === g).map((x) => `<article class="repair-card"><div><strong>${escapeHtml(x.title)}${x.admin || x.mixed ? ' <span class="admin-badge">🛡 admin</span>' : ''}</strong><p title="${escapeHtml(x.description)}">${escapeHtml(x.description)}</p></div><button class="button button-quiet" data-repair="${escapeHtml(x.id)}">Run</button></article>`).join('')}</section>`).join('')
    : '<div class="empty-panel">No repairs are available for this system.</div>';
}

const SIMPLE_REPAIRS = new Set(['audio-restart', 'network-restart', 'dns-flush', 'print-queue', 'explorer-restart', 'time-sync', 'flatpak-repair', 'pkg-fix', 'menu-refresh', 'plasma-restart', 'cinnamon-restart', 'icon-cache']);
const TUNEUP_TABS = ['monitor', 'network', 'cleanup', 'tweaks', 'prefs', 'startup', 'repair', 'privacy'];
// Windows tune-up is split into three tabs (like Installed), so each section is one click away.
function setTuneupTab(tab) {
  state.tuneupTab = TUNEUP_TABS.includes(tab) ? tab : 'tweaks';
  for (const name of TUNEUP_TABS) {
    const active = name === state.tuneupTab;
    const button = $(`#tuneup-tabs [data-tuneup-tab="${name}"]`);
    if (button) { button.classList.toggle('active', active); button.setAttribute('aria-selected', active ? 'true' : 'false'); button.tabIndex = active ? 0 : -1; }
    $(`#tuneup-panel-${name}`)?.classList.toggle('hidden', !active);
  }
  if (state.tuneupTab === 'tweaks' && !state.debloat.length) loadDebloat();
  if (state.tuneupTab === 'cleanup' && !state.cleanup.length) loadCleanup();
  if (state.tuneupTab === 'prefs' && !state.prefsLoaded) loadPreferences();
  if (state.tuneupTab === 'monitor') startMonitor(); else stopMonitor();
  if (state.tuneupTab === 'startup') loadStartupAndServices();
  if (state.tuneupTab === 'repair') { loadRepairs(); if (IS_LINUX) loadSources(); }
  if (state.tuneupTab === 'privacy') loadPrivacy();
  if (state.tuneupTab === 'network') startNetwork(); else stopNetwork();
  updateTuneupCounts();
}
function updateTuneupCounts() {
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const applied = (state.debloat || []).filter((item) => item.applied).length;
  set('#tuneup-count-tweaks', applied ? String(applied) : '');
  const reclaim = Object.values(state.cleanupSizes || {}).reduce((sum, row) => sum + (row && row.bytes > 0 ? row.bytes : 0), 0);
  set('#tuneup-count-cleanup', reclaim > 0 ? formatBytes(reclaim) : '');
}
async function loadCleanup() {
  try {
    const result = await api.getCleanup();
    state.cleanup = result.items || [];
    state.settings.autoCleanup = result.autoCleanup || 'off';
    state.settings.lastAutoCleanupAt = result.lastAutoCleanupAt || null;
    renderCleanup();
  } catch { state.cleanup = []; }
}
function cleanupTotalBytes() {
  return [...state.cleanupSelection].reduce((sum, id) => { const s = state.cleanupSizes[id]; return sum + (s && s.bytes > 0 ? s.bytes : 0); }, 0);
}
function renderCleanup() {
  updateTuneupCounts();
  const host = $('#cleanup-list'); if (!host) return;
  const scanned = Object.keys(state.cleanupSizes).length > 0;
  const busy = state.cleanupScanning || state.cleanupRunning || Boolean(state.operationId);
  $('#cleanup-scan').disabled = busy;
  $('#cleanup-scan').textContent = state.cleanupScanning ? 'Scanning…' : 'Scan for reclaimable space ↻';
  $('#cleanup-run').disabled = !state.cleanupSelection.size || busy;
  $('#cleanup-run').textContent = state.cleanupRunning ? 'Cleaning…' : (state.cleanupSelection.size ? `Clean selected (${state.cleanupSelection.size})` : 'Clean selected');
  const total = cleanupTotalBytes();
  $('#cleanup-total-value').textContent = scanned ? (total > 0 ? formatBytes(total) : (state.cleanupSelection.size ? '0 B' : '—')) : '—';
  host.innerHTML = state.cleanup.map((t) => cleanupRow(t)).join('');
  if (state.focus?.kind === 'cleanup') renderFocus();
}
function cleanupRow(t, focus = false) {
    const checked = state.cleanupSelection.has(t.id);
    const size = state.cleanupSizes[t.id];
    const sizeText = state.cleanupScanning ? '<span class="cleanup-size scanning">scanning…</span>'
      : size ? `<span class="cleanup-size${(size.bytes > 0 || size.freed > 0) ? ' has' : ''}">${size.emptied ? 'emptied' : size.unknown ? 'ready' : formatBytes(size.bytes)}${size.freed > 0 ? ` · freed ${formatBytes(size.freed)}` : ''}</span>`
      : '<span class="cleanup-size">—</span>';
    const open = focus === true;
    return `<div class="cleanup-item tweak-row${t.risk === 'High' ? ' caution-high' : t.risk === 'Medium' ? ' caution-medium' : ''}${checked ? ' selected' : ''}${open ? ' open' : ''}"><input type="checkbox" class="tweak-check" data-cleanup-check="${escapeHtml(t.id)}" ${checked ? 'checked' : ''} aria-label="${escapeHtml(t.label)}"><div class="tweak-main"><div class="tweak-title"><strong>${escapeHtml(t.label)}</strong>${t.elevated ? '<span class="tweak-icon" title="Needs administrator approval">🛡</span>' : ''}${t.risk === 'High' || t.risk === 'Medium' ? `<span class="risk-pill ${t.risk === 'High' ? 'risk-high' : 'risk-medium'}">${t.risk === 'High' ? 'Permanent' : 'Check first'}</span>` : ''}</div><p class="tweak-desc">${escapeHtml(eli5Text('cleanup', t.id, t.description))}</p>${t.caution ? `<p class="cleanup-caution ${t.risk === 'High' ? 'is-high' : 'is-medium'}"><b>${t.risk === 'High' ? '⚠ Cannot be undone.' : '⚠ Be careful.'}</b> ${escapeHtml(t.caution)}</p>` : ''}${open ? `<div class="tweak-more"><span>${escapeHtml(t.benefit)}</span>${t.elevated ? '<span>Needs administrator approval</span>' : ''}</div>` : ''}</div><div class="tweak-actions">${sizeText}<button type="button" class="eye-button" data-cleanup-details="${escapeHtml(t.id)}" aria-expanded="${open}" title="${open ? 'Hide details' : 'More details'}" aria-label="${escapeHtml(open ? `Hide details: ${t.label}` : `More details: ${t.label}`)}">${EYE_ICON}</button></div></div>`;
}
async function scanCleanup() {
  if (state.cleanupScanning || state.cleanupRunning) return;
  state.cleanupScanning = true; renderCleanup();
  try {
    const result = await api.scanCleanup({ ids: state.cleanup.map((t) => t.id) });
    if (result.ok) { const sizes = {}; for (const [id, info] of Object.entries(result.targets || {})) sizes[id] = { bytes: info.bytes, files: info.files, unknown: info.unknown, accessible: info.accessible }; state.cleanupSizes = sizes; }
    else notify(result.message || 'Could not measure reclaimable space.', 'warning');
  } catch (error) { notify(`Scan failed: ${error.message}`, 'error'); }
  finally { state.cleanupScanning = false; renderCleanup(); }
}
async function runCleanup() {
  const ids = [...state.cleanupSelection]; if (!ids.length || state.cleanupRunning) return;
  const items = state.cleanup.filter((t) => ids.includes(t.id));
  const needsAdmin = items.some((t) => t.elevated);
  const total = cleanupTotalBytes();
  const body = `${ids.length} location(s) selected${total > 0 ? `, about ${formatBytes(total)} reclaimable` : ''}.

${items.map((t) => `• ${t.label}`).join('\n')}

${needsAdmin ? L('Normal locations are cleaned first without administrator rights. Windows then asks once for approval to clean only the admin-level locations; if you decline, the rest stays cleaned. ', 'Normal locations are cleaned first. Your password is needed once for the locations marked admin only. ') : ''}${L('Files in use and very recent temporary files are skipped. This permanently deletes the listed temporary and cache files.', 'Recently changed files are skipped. This permanently deletes the listed cache files; package caches and logs are cleaned by your package manager and systemd.')}`;
  const ok = await askModal({ title: 'Clean the selected locations?', body, confirmText: needsAdmin ? 'Clean (approve admin prompt)' : 'Clean selected', icon: '🧹' });
  if (!ok) return;
  state.cleanupRunning = true; renderCleanup();
  try {
    const result = await api.runCleanup({ ids });
    if (result.ok) {
      for (const [id, info] of Object.entries(result.targets || {})) { state.cleanupSizes[id] = { ...(state.cleanupSizes[id] || {}), bytes: 0, freed: info.freed > 0 ? info.freed : 0, emptied: info.deleted < 0, unknown: false }; }
      notify(`Freed ${formatBytes(result.freed)}${result.deleted > 0 ? ` across ${result.deleted} item(s)` : ''}${result.errors ? (IS_LINUX ? ` · ${result.errors} item(s) could not be cleaned` : ` · ${result.errors} item(s) were in use and skipped`) : ''}.`, result.errors ? 'warning' : 'success');
      if (result.adminDeclined) notify(result.message, 'warning');
      state.cleanupSelection.clear();
    } else if (result.declined) notify(result.message, 'warning');
    else notify(result.message || 'The cleanup could not be completed.', 'error');
  } catch (error) { notify(`Cleanup failed: ${error.message}`, 'error'); }
  finally { state.cleanupRunning = false; renderCleanup(); }
}
// "Customize preferences": live Windows switches, DNS, multiplane overlay and power plan.
const PREF_TEXT = {
  'bsod-verbose': ['Detailed blue-screen (BSoD) information', 'Shows the technical stop-code details on a crash screen instead of the sad face.'],
  'dark-theme': ['Dark theme for Windows', 'Use dark mode for Windows and apps.'],
  'long-paths': ['Enable long file paths', 'Allows paths longer than 260 characters for apps that support it, such as developer tools.'],
  'file-extensions': ['Show file extensions', 'Shows .exe, .pdf and other extensions in File Explorer so disguised files are easier to spot.'],
  'hidden-files': ['Show hidden files', 'Shows hidden files and folders in File Explorer.'],
  'game-mode': ['Game Mode', 'Lets Windows prioritise games and pause some background work while you play.'],
  'lock-screen-off': ['Skip the lock screen', 'Go straight to the sign-in box instead of the picture lock screen.'],
  'logon-blur': ['Sign-in screen blur', 'Blurs the background image on the sign-in screen.'],
  'logon-verbose': ['Detailed sign-in and shutdown messages', 'Shows what Windows is doing (for example “Applying user settings”) while signing in or shutting down.'],
  'new-outlook': ['New Outlook for Windows', 'Uses the new Outlook app instead of classic Outlook, where both are installed.'],
  'mouse-acceleration': ['Mouse acceleration', 'Enhance pointer precision. Many gamers turn this off for consistent aim.'],
  'numlock-startup': ['Num Lock on at startup', 'Turns Num Lock on at the sign-in screen and when you sign in.'],
  's0-network': ['Network connectivity in Modern Standby', 'Keeps Wi-Fi/Ethernet connected while the PC sleeps on mains power (laptops and modern-standby PCs).'],
  's3-sleep': ['Classic S3 sleep instead of Modern Standby', 'Uses traditional sleep on PCs whose firmware still supports it, which can stop a laptop draining in your bag. Restart required.'],
  'scrollbars-visible': ['Always show scrollbars', 'Keeps scrollbars visible instead of hiding them until you hover.'],
  'settings-home': ['Settings home page', 'Shows the Home page (with recommendations) when Settings opens.'],
  'start-bing-search': ['Bing web results in Start search', 'Includes web results from Bing when you search from the Start menu.'],
  'start-recommendations': ['Start menu recommendations', 'Shows the Recommended section in Start. Turning it off also disables Windows Spotlight on the lock screen.'],
  'sticky-keys': ['Sticky Keys shortcut', 'Pressing Shift five times offers to turn on Sticky Keys. Many gamers turn the shortcut off.'],
  'battery-percentage': ['Battery percentage in the system tray', 'Shows the battery percentage next to the battery icon (laptops, recent Windows 11).'],
  'taskbar-centered': ['Centred taskbar icons', 'Centres the taskbar icons; turn off to align them left like Windows 10.'],
  'taskbar-search': ['Search icon on the taskbar', 'Shows the search icon on the taskbar.'],
  'taskbar-task-view': ['Task View button on the taskbar', 'Shows the Task View (virtual desktops) button.'],
  'window-snapping': ['Window snapping', 'Snap windows to screen edges and corners by dragging them.']
};
async function loadPreferences() {
  const grid = $('#prefs-grid'); if (!grid) return;
  try {
    const r = await api.getPreferences();
    if (!r?.ok) { grid.innerHTML = `<div class="empty-panel">${escapeHtml(r?.message || L('Could not read the current Windows settings.', 'Could not read your desktop settings.'))}</div>`; return; }
    state.prefs = r.items || []; state.prefsLoaded = true; state.prefsNote = r.note || '';
    if (r.mpo) $('#mpo-select').value = r.mpo;
    $('#prefs-elevated-note')?.classList.toggle('hidden', !r.elevated);
    renderPreferences();
  } catch (error) { grid.innerHTML = `<div class="empty-panel">${escapeHtml(`${L('Could not read the current Windows settings', 'Could not read your desktop settings')}: ${error.message}`)}</div>`; }
  loadDns(); loadPowerPlan();
}
function renderPreferences() {
  const grid = $('#prefs-grid'); if (!grid) return;
  const text = (p) => PREF_TEXT[p.id] || (p.label ? [p.label, p.description || ''] : null);
  const items = state.prefs.filter((p) => text(p)).sort((a, b) => text(a)[0].localeCompare(text(b)[0]));
  grid.innerHTML = (items.length ? '' : `<div class="empty-panel">${escapeHtml(state.prefsNote || 'No switches are available for this desktop.')}</div>`) + items.map((p) => { const [label, rawDesc] = text(p); const desc = eli5Text('pref', p.id, rawDesc); return `<div class="pref-row${state.prefsBusy.has(p.id) ? ' busy' : ''}"><label class="switch"><input type="checkbox" data-pref="${escapeHtml(p.id)}" ${p.on ? 'checked' : ''} aria-label="${escapeHtml(label)}"><span class="switch-slider"></span></label><span class="pref-copy"><strong>${escapeHtml(label)}${p.admin ? ' <span class="admin-badge" title="Needs administrator approval">🛡 admin</span>' : ''}</strong><small>${escapeHtml(desc)}</small></span></div>`; }).join('') || '<div class="empty-panel">No preferences are available.</div>';
}
async function togglePreference(id, on) {
  const pref = state.prefs.find((p) => p.id === id); if (!pref || state.prefsBusy.has(id)) return;
  state.prefsBusy.add(id); renderPreferences();
  try {
    const r = await api.setPreference({ id, on });
    if (r.ok) { pref.on = Boolean(r.on); notify(`${PREF_TEXT[id]?.[0] || pref.label || id}: ${pref.on ? 'on' : 'off'}.`, 'success'); }
    else notify(r.message || L('Windows did not accept the change.', 'Your desktop did not accept the change.'), r.declined ? 'warning' : 'error');
  } catch (error) { notify(`Could not change this setting: ${error.message}`, 'error'); }
  finally { state.prefsBusy.delete(id); renderPreferences(); }
}
async function loadDns() {
  try {
    const r = await api.getDns(); if (!r?.ok) return;
    $('#dns-select').innerHTML = r.providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}${p.servers.length ? ` (${escapeHtml(p.servers[0])})` : ''}</option>`).join('');
    $('#dns-select').value = r.provider;
    const servers = r.adapters?.[0]?.servers?.join(', ');
    $('#dns-current').textContent = servers ? `Current DNS on ${r.adapters[0].name}: ${servers}.` : 'Choose which DNS service resolves website names on every connected adapter.';
  } catch { /* leave defaults */ }
}
async function loadPowerPlan() {
  if (IS_LINUX) return loadPowerProfile();
  try {
    const r = await api.getPowerPlan(); if (!r?.ok) return;
    $('#power-plan-status').textContent = r.installed ? `Ultimate Performance is installed${r.active ? ' and active' : ` (active plan: ${r.activeName})`}. Not for laptops: it shortens battery life and adds heat.` : `Not installed (active plan: ${r.activeName || 'unknown'}). Not for laptops: it shortens battery life and adds heat.`;
    $('#power-plan-add').disabled = Boolean(r.installed && r.active); $('#power-plan-remove').disabled = !r.installed;
  } catch { /* leave defaults */ }
}
async function loadLauncherShortcuts(state0) {
  if (!IS_LINUX || !api.getShortcuts) return;
  let r = state0;
  if (!r) { try { r = await api.getShortcuts(); } catch { return; } }
  if (!r?.ok || !r.supported) return;
  const menu = $('#launcher-menu-toggle'); const desk = $('#launcher-desktop-toggle'); const dock = $('#launcher-dock-toggle');
  if (menu) { menu.checked = Boolean(r.menu?.on); menu.disabled = Boolean(r.menu?.managedByPackage); }
  if ($('#launcher-menu-note')) $('#launcher-menu-note').textContent = r.menu?.managedByPackage ? 'Your OpenCrate package (.deb or .rpm) adds this for you. Search for OpenCrate with the Super key.' : 'Lets you find OpenCrate with the Super key or in your app list.';
  if (desk) { desk.checked = Boolean(r.desktop?.on); desk.disabled = r.desktop?.available === false; }
  if ($('#launcher-desktop-note')) {
    $('#launcher-desktop-note').textContent = r.desktop?.available === false ? 'Your desktop folder could not be found.'
      : (r.desktop?.iconsShown === false ? 'Your desktop does not show icons by default (plain GNOME), so the shortcut is saved in your Desktop folder but not shown. Use the app menu or the dock instead.' : 'Puts an OpenCrate icon on your desktop. Linux packages never add desktop icons themselves, so OpenCrate adds one the first time it runs.');
  }
  $('#launcher-dock-card')?.classList.toggle('hidden', !r.dock?.supported);
  if (dock) dock.checked = Boolean(r.dock?.on);
}
async function setLauncherShortcut(target, input) {
  input.disabled = true;
  let r; try { r = await api.setShortcut(target, input.checked); } catch (error) { r = { ok: false, message: error.message }; }
  input.disabled = false;
  if (!r?.ok) input.checked = !input.checked;
  notify(r?.message || (r?.ok ? 'Done.' : 'That did not work.'), r?.ok ? 'success' : 'error');
  await loadLauncherShortcuts(r?.state);
}
async function loadPowerProfile() {
  try {
    const r = await api.getPowerPlan(); const select = $('#power-profile-select'); if (!r?.ok || !select) return;
    select.disabled = !r.available; $('#power-profile-apply').disabled = !r.available;
    for (const option of select.options) option.disabled = r.available && !r.profiles.includes(option.value);
    if (r.active) select.value = r.active;
    $('#power-profile-status').textContent = r.available ? `Active profile: ${r.active || 'unknown'}. Performance uses more power and makes laptops warmer; Power saver lowers speed to save battery.` : (r.message || 'Power profiles are not available on this system.');
  } catch { /* leave defaults */ }
}
// Linux tune-up: what OpenCrate detected and what it supports here.
function renderDistroBanner() {
  const host = $('#distro-banner'); const d = state.systemStatus?.distro; if (!host || !IS_LINUX || !d) return;
  const full = d.supportLevel === 'full';
  const level = full ? `Supported · ${d.familyLabel}` : d.immutable ? 'Image-based system · Flatpak apps only' : 'Not in the supported list yet';
  host.className = `distro-banner linux-only ${full ? 'is-supported' : 'is-limited'}`;
  host.innerHTML = `<span class="distro-mark" aria-hidden="true">🐧</span><div><strong>${escapeHtml(d.prettyName || d.name || 'Linux')} · ${escapeHtml(d.desktopLabel || '')}</strong><span>${full ? joinParts(['Supported', d.familyLabel]) : escapeHtml(level)}</span>${full ? '' : `<p>${escapeHtml(d.immutable ? 'OpenCrate leaves image-based systems to their own updater; cleanup and Flatpak tools still work.' : `Sorry — OpenCrate's system options are tailored to ${(d.supportedDistros || []).slice(0, 8).join(', ')} and their relatives. Cleanup of your own files and Flatpak apps still work.`)}</p>`}</div>`;
}
async function runSystemControl(button, call, after) {
  button.disabled = true;
  try { const r = await call(); notify(r.message || (r.ok ? 'Done.' : L('Windows did not accept the change.', 'The change was not accepted.')), r.ok ? 'success' : r.declined ? 'warning' : 'error'); if (after) await after(r); }
  catch (error) { notify(`Could not apply this change: ${error.message}`, 'error'); }
  finally { button.disabled = false; }
}
async function loadDebloat() { const result = await api.getDebloat(); state.debloat = result.items || []; state.debloatNote = result.distro?.note || ''; renderDebloat(); detectDebloat(); }
// 1.6.7: ask Windows what is already set (read only), then mark those tweaks. Runs after the list
// is shown, so a slow read never holds up the page.
async function detectDebloat() {
  if (IS_LINUX || !api.detectDebloat) return;
  try {
    const r = await api.detectDebloat();
    if (!r?.ok) return;
    state.debloatDetected = r.states || {};
    renderDebloat();
  } catch { /* keep showing OpenCrate's own record */ }
}
// What Windows says compared with what OpenCrate recorded.
function tweakSystemState(item) {
  const found = state.debloatDetected?.[item.id];
  if (!found || item.action) return { alreadySet: false, changedBack: false, notInstalled: false };
  const notInstalled = found === 'not-installed' && !item.removed;
  const alreadySet = !item.applied && !item.removed && (found === 'set' || notInstalled);
  const changedBack = Boolean(item.applied) && found === 'not-set';
  return { alreadySet, changedBack, notInstalled };
}
// Done = nothing left to apply: OpenCrate applied it (and it is still in place) or Windows already has it.
function tweakIsDone(item) {
  if (item.action) return false;
  const st = tweakSystemState(item);
  return (Boolean(item.applied) && !st.changedBack) || st.alreadySet;
}
// Compact tweak row (1.5.8): title, small risk pill, 🛡 for admin, one-line description; the 👁
// button expands the full description and details (kind, category, restart).
function debloatCard(item, focus = false) {
  const checked = state.debloatSelection.has(item.id);
  const sys = tweakSystemState(item);
  const done = (item.applied && !sys.changedBack) || item.removed || sys.alreadySet;
  const open = focus === true;
  const riskClass = item.risk === 'High' ? 'risk-high' : item.risk === 'Medium' ? 'risk-medium' : 'risk-low';
  const status = item.action ? (item.applied || item.removed ? 'Ran before' : '')
    : sys.changedBack ? 'Changed back outside OpenCrate'
    : sys.notInstalled ? 'Not installed'
    : sys.alreadySet ? 'Already set in Windows'
    : done ? 'Applied' : (item.manualAction ? 'Manual change in Windows Settings' : '');
  const kind = item.action ? 'One-time action' : item.reversible ? 'Reversible · Undo after applying' : 'App removal · reinstall separately';
  const undo = item.reversible && !item.action && (item.applied || item.backupAvailable) ? `<button type="button" class="mini-action" data-undo-debloat="${escapeHtml(item.id)}">${item.applied ? 'Undo' : 'Restore'}</button>` : '';
  return `<div class="tweak-row debloat-card${done && !item.action ? ' applied' : ''}${sys.alreadySet ? ' already-set' : ''}${sys.changedBack ? ' changed-back' : ''}${checked ? ' selected' : ''}${open ? ' open' : ''}" data-tweak-row="${escapeHtml(item.id)}">
    <input type="checkbox" class="tweak-check" data-debloat-check="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} aria-label="${escapeHtml(item.title)}">
    <div class="tweak-main"><div class="tweak-title"><strong>${escapeHtml(item.title)}</strong>${item.admin ? '<span class="tweak-icon" title="Needs administrator approval">🛡</span>' : ''}<span class="risk-pill ${riskClass}">${escapeHtml(item.risk)}</span>${status ? `<span class="tweak-status">${done ? '✓ ' : ''}${escapeHtml(status)}</span>` : ''}</div>
    <p class="tweak-desc">${escapeHtml(eli5Text('tweak', item.id, item.description))}</p>
    ${open ? `<div class="tweak-more"><span>${escapeHtml(kind)}</span><span>${escapeHtml(item.category)}</span>${item.restart ? '<span>Restart needed</span>' : ''}${item.admin ? '<span>Needs administrator approval</span>' : ''}</div>` : ''}</div>
    <div class="tweak-actions">${undo}<button type="button" class="eye-button" data-tweak-details="${escapeHtml(item.id)}" aria-expanded="${open}" title="${open ? 'Hide details' : 'More details'}" aria-label="${escapeHtml(open ? `Hide details: ${item.title}` : `More details: ${item.title}`)}">${EYE_ICON}</button></div></div>`;
}
function renderDebloat() {
  updateTuneupCounts();
  const reversible = state.debloat.filter((x) => x.reversible && !x.action).length;
  $('#debloat-meta').textContent = IS_LINUX ? `${state.debloat.length} options for your system · ${reversible} reversible · ${state.debloat.filter((x) => x.admin).length} ask for your password` : `${state.debloat.length} options · ${reversible} reversible · ${state.debloat.filter((x) => x.kind === 'appx').length} app removals · ${state.debloat.filter((x) => x.admin).length} need administrator approval`;
  $('#debloat-apply').disabled = !state.debloatSelection.size;
  $('#debloat-apply').textContent = state.debloatSelection.size ? `Apply selected changes (${state.debloatSelection.size})` : 'Apply selected changes';
  const q = state.debloatSearch.trim().toLowerCase();
  // Battery options mean nothing on a desktop PC: hide them once the system info says there is no battery.
  if (state.hasBattery === undefined) {
    if (mon && mon.specs) state.hasBattery = Boolean(mon.specs.batteries && mon.specs.batteries.length);
    else if (!state.batteryProbe && typeof api.getSystemSpecs === 'function') { state.batteryProbe = true; api.getSystemSpecs().then((sp) => { if (mon && !mon.specs && sp && sp.ok) mon.specs = sp; state.hasBattery = Boolean(sp && sp.batteries && sp.batteries.length); renderDebloat(); }).catch(() => {}); }
  }
  const visible = state.debloat.filter((item) => !(state.hasBattery === false && /battery/i.test(item.id)) && [item.title, item.description, item.category, item.risk].join(' ').toLowerCase().includes(q));
  const essential = visible.filter((x) => x.tier !== 'advanced'); const advanced = visible.filter((x) => x.tier === 'advanced');
  const box = (title, sub, items, cls, extra = '') => `<section class="debloat-tier tweak-box ${cls}"><div class="debloat-tier-head"><h3>${title}</h3><span>${sub}</span></div>${extra}<div class="tweak-rows">${items.map(debloatCard).join('')}</div></section>`;
  const simple = isSimpleMode();
  // Advanced tweaks always sit under a distinct warning. In Simple mode they stay collapsed into a
  // slim bar until opened, and the Essential box then uses the full width (no empty half page).
  const advancedWarning = `<div class="advanced-warning" role="note"><div class="advanced-warning-icon" aria-hidden="true">⚠</div><div><strong>Advanced tweaks — for experienced users</strong><p>${escapeHtml(L('These change deeper Windows behaviour, remove built-in apps or need administrator rights. Some cannot be undone with one click. Only apply what you understand, and create a restore point first.', 'These change deeper system behaviour or need your password. Some cannot be undone with one click. Only apply what you understand, and create a system snapshot first.'))}</p></div></div>`;
  const collapsed = simple && !state.showAdvancedTweaks;
  const essentialBox = essential.length ? box('Essential tweaks', 'Safe for most PCs', essential, 'tier-essential') : '';
  let advancedBox = '';
  if (advanced.length && collapsed) advancedBox = `<div class="advanced-collapsed-bar"><span class="advanced-warning-icon" aria-hidden="true">⚠</span><div><strong>${escapeHtml(`${advanced.length} advanced tweaks are hidden in Simple mode`)}</strong><span>${escapeHtml(L('They change deeper Windows behaviour and are meant for experienced users.', 'They change deeper system behaviour and are meant for experienced users.'))}</span></div><button class="button button-quiet" type="button" id="advanced-reveal">Show advanced tweaks</button></div>`;
  else if (advanced.length) advancedBox = box('Advanced tweaks — caution', 'Read each description before applying', advanced, 'tier-advanced', advancedWarning + (simple ? '<button class="button button-quiet advanced-reveal" type="button" id="advanced-hide">Hide advanced tweaks</button>' : ''));
  const grid = $('#debloat-grid');
  // 1.6.4: the collapsed bar sits at the top of the right-hand column, where the advanced tweaks open.
  grid.classList.toggle('tweaks-split', Boolean(essentialBox && advanced.length));
  grid.classList.toggle('tweaks-full', !(essentialBox && advanced.length));
  grid.classList.toggle('advanced-collapsed', Boolean(advanced.length && collapsed));
  grid.innerHTML = (state.debloatNote && IS_LINUX ? `<div class="empty-panel distro-note">${escapeHtml(state.debloatNote)}</div>` : '') + ((essentialBox + advancedBox) || '<div class="empty-panel">No tune-up options match your search.</div>');
  $('#advanced-reveal')?.addEventListener('click', () => { state.showAdvancedTweaks = true; renderDebloat(); });
  $('#advanced-hide')?.addEventListener('click', () => { state.showAdvancedTweaks = false; renderDebloat(); });
  if (state.focus?.kind === 'tweak') renderFocus();
}
function selectTweakPreset(name) {
  const ids = state.catalog?.tweakPresets?.[name] || [];
  state.debloatSelection = new Set(ids.filter((id) => state.debloat.some((x) => x.id === id && !tweakIsDone(x))));
  renderDebloat();
  notify(name === 'minimal' ? `Minimal preset selected (${state.debloatSelection.size} items not yet applied).` : `Standard preset selected (${state.debloatSelection.size} items not yet applied).`, 'info');
}
async function applyDebloatSelection() {
  const ids = [...state.debloatSelection]; if (!ids.length) return;
  if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
  const items = ids.map((id) => state.debloat.find((x) => x.id === id)).filter(Boolean);
  const removals = items.filter((x) => x.kind === 'appx').length;
  const needsAdmin = items.some((x) => x.admin);
  const hasRestorePoint = ids.includes('restore-point-create');
  const body = `${ids.length} changes are selected.${removals ? ` ${removals} remove optional apps and cannot be automatically restored.` : ''} Settings are backed up so you can undo them.${needsAdmin ? L(' Windows will ask once for administrator approval for the system-level changes.', ' Your password is needed once for the system-level changes.') : ''}${hasRestorePoint ? ' A restore point is created first.' : ' Tip: include “Create a restore point” for an extra safety net.'}`;
  showModal({ title: L('Apply selected Windows changes?', 'Apply selected changes?'), body, confirmText: needsAdmin ? L('Apply (approve admin prompt)', 'Apply (enter password)') : 'Apply selected', icon: '🛠' }, async () => {
    if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
    state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
    openInstallDrawer(IS_LINUX ? `Applying ${ids.length} Linux tune-up change(s)` : `Applying ${ids.length} Windows tune-up change(s)`, { kicker: L('WINDOWS TUNE-UP', 'LINUX TUNE-UP'), unit: 'changes processed', pausable: false, status: 'Applying selected changes…' });
    setBusy(true, '', { cancellable: false }); updateQueueProgress(0, ids.length);
    appendOutput(IS_LINUX ? `Applying ${ids.length} selected change(s)…\n` : `Applying ${ids.length} selected change(s) for the current Windows user…\n`);
    let completed = 0; let manual = 0; let failed = 0; let processed = 0; let restartRecommended = false;
    const systemIds = ids.filter((id) => state.debloat.find((x) => x.id === id)?.system);
    const legacyIds = ids.filter((id) => !systemIds.includes(id));
    try {
      if (systemIds.length) {
        $('#drawer-status').textContent = `Applying ${systemIds.length} system change(s)…`;
        appendOutput(`\n=== System changes (${systemIds.length}) ===\n`, { scroll: true });
        let r;
        try { r = await api.applySystemTweaks({ ids: systemIds }); }
        catch (error) { r = { ok: false, message: `Request failed: ${error.message || 'Unknown error.'}` }; }
        if (!r.ok) { appendOutput(`${r.message || 'The system changes could not be applied.'}\n`, { scroll: true }); failed += systemIds.length; }
        else {
          for (const id of systemIds) {
            const one = r.results?.[id] || { ok: false, message: 'No result was returned.' };
            appendOutput(`${one.ok ? '✓' : '✗'} ${one.message || ''}\n`, { scroll: true });
            if (one.ok) completed++; else failed++;
          }
          restartRecommended = Boolean(r.restartRecommended);
        }
        processed += systemIds.length; updateQueueProgress(processed, ids.length);
      }
      for (const id of legacyIds) {
        const item = state.debloat.find((x) => x.id === id);
        const title = item?.title || id;
        $('#drawer-status').textContent = `Applying ${title}…`;
        appendOutput(`\n=== ${title} ===\n`, { scroll: true });
        let r;
        try { r = await api.applyDebloat({ id }); }
        catch (error) { r = { ok: false, message: `Request failed: ${error.message || 'Unknown error.'}` }; }
        appendOutput(`${r.message || (r.ok ? 'Completed.' : 'Could not apply this change.')}\n${r.output ? `${r.output}\n` : ''}`, { scroll: true });
        if (r.ok) completed++; else if (r.manualAction) manual++; else failed++;
        processed++; updateQueueProgress(processed, ids.length);
      }
    } finally {
      state.debloatSelection.clear();
      try { await loadDebloat(); } catch { /* the list refreshes next time the page opens */ }
      await finishCurrentOperation(); state.installing = false; renderPlan();
    }
    const summary = `${completed} of ${ids.length} changes applied${manual ? ` · ${manual} requires a manual Windows Settings change` : ''}${failed ? ` · ${failed} could not be applied` : ''}.${restartRecommended ? L(' Restart Windows to finish some changes.', ' Restart to finish some changes.') : ''}`;
    $('#drawer-title').textContent = L('Windows tune-up finished', 'Linux tune-up finished');
    $('#drawer-status').textContent = summary;
    appendOutput(`\n${summary}\n`, { scroll: true });
    notify(summary, failed ? 'error' : manual ? 'warning' : 'success');
  });
}
async function undoDebloat(id) {
  const item = state.debloat.find((x) => x.id === id);
  if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
  showModal({ title: `Undo ${item?.title || 'this setting'}?`, body: IS_LINUX ? (item?.admin ? 'OpenCrate will restore the previous setting. Your password is needed once.' : 'OpenCrate will restore the previous setting for your account.') : item?.admin ? 'OpenCrate will restore the saved previous values, including system settings and service start types. Windows will ask for administrator approval.' : 'OpenCrate will restore the saved previous registry values for the current Windows user.', confirmText: 'Undo change', icon: '↶' }, async () => {
    if (state.operationId) { notify('Another operation is already running. Wait for it to finish first.', 'warning'); return; }
    const title = item?.title || 'this setting';
    state.operationId = newOperationId(); state.cancelRequested = false; state.installing = true; renderPlan();
    openInstallDrawer(`Undoing ${title}`, { kicker: L('WINDOWS TUNE-UP', 'LINUX TUNE-UP'), unit: 'changes processed', pausable: false, status: 'Restoring saved values…' });
    setBusy(true, '', { cancellable: false }); updateQueueProgress(0, 1);
    let r;
    try {
      try { r = await api.undoDebloat({ id }); }
      catch (error) { r = { ok: false, message: `Request failed: ${error.message || 'Unknown error.'}` }; }
      appendOutput(`${r.message || ''}\n${r.output ? `${r.output}\n` : ''}`, { scroll: true });
      updateQueueProgress(1, 1);
      $('#drawer-title').textContent = r.ok ? L('Windows tune-up change undone', 'Linux tune-up change undone') : 'Undo did not complete';
      $('#drawer-status').textContent = r.message || (r.ok ? 'Undo complete.' : 'Undo failed.');
      try { await loadDebloat(); } catch { /* refreshed next visit */ }
    } finally { await finishCurrentOperation(); state.installing = false; renderPlan(); }
    notify(r.message || 'Undo complete.', r.ok ? 'success' : 'error');
  });
}
