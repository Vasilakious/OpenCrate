'use strict';
// Tune-up: boot & startup impact (above Startup & services) and the privacy dashboard (1.6.2).

const insights = { boot: null, bootLoading: false, privacy: null };

function formatSeconds(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}
const IMPACT_MIN_MS = 300;
function impactChip(info, context) {
  if (!info || !Number.isFinite(info.ms) || info.ms < IMPACT_MIN_MS) return '';
  const heavy = info.ms >= 3000 ? ' heavy' : info.ms >= 1000 ? ' medium' : '';
  const title = context === 'windows-app'
    ? `Windows recorded this app making sign-in slower by up to ${formatSeconds(info.ms)}${info.count > 1 ? ` (${info.count} times in the last two months)` : ''}.`
    : context === 'windows-service' ? `Windows recorded this service slowing a boot by up to ${formatSeconds(info.ms)}.`
      : info.critical ? 'Took this long to start, and the desktop waited for it (on the critical path).' : 'Took this long to start during the last boot. Services start in parallel, so this overlaps with others.';
  return `<span class="impact-chip${heavy}" title="${escapeHtml(title)}">${escapeHtml(`+${formatSeconds(info.ms)}`)}${info.critical ? ' <b aria-hidden="true">•</b>' : ''}</span>`;
}
// Every program named in a startup command ("…\\Update.exe --processStart Discord.exe" names two).
const exeNames = (command) => [...String(command || '').matchAll(/([^\\/"\s]+\.exe)\b/gi)].map((m) => m[1].toLowerCase());
const plainName = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// The boot measurement for one startup app or service row, if there is one.
function startupImpactFor(item) {
  const b = insights.boot; if (!b?.ok) return '';
  if (IS_LINUX) return impactChip(b.appImpact?.[item.id], 'linux-app');
  const byExe = exeNames(item.exec).map((exe) => b.appImpact?.[exe]).find(Boolean);
  return impactChip(byExe || b.appNameImpact?.[plainName(item.name)], 'windows-app');
}
function serviceImpactFor(item) {
  const b = insights.boot; if (!b?.ok) return '';
  if (IS_LINUX) return impactChip(b.serviceImpact?.[item.unit], 'linux-service');
  return impactChip(b.serviceImpact?.[String(item.unit || '').toLowerCase()], 'windows-service');
}

async function loadBootImpact({ elevated = false } = {}) {
  if (!api.getBootImpact || insights.bootLoading) return;
  insights.bootLoading = true;
  if (elevated || !insights.boot) $('#boot-body').innerHTML = `<div class="empty-panel">${escapeHtml(elevated ? 'Waiting for administrator approval…' : 'Reading boot times…')}</div>`;
  try {
    const r = await api.getBootImpact({ elevated });
    if (r?.declined) notify('Administrator approval was declined, so the boot history stays hidden.', 'warning');
    else insights.boot = r;
  } catch (error) { insights.boot = { ok: false, message: error.message }; } finally { insights.bootLoading = false; }
  renderBootImpact();
  // Refresh the chips on the startup and services rows.
  if (state.startupData) renderStartup(state.startupData);
  if (state.servicesData) renderServices(state.servicesData);
}

function renderBootImpact() {
  const b = insights.boot; const box = $('#boot-body'); if (!box) return;
  if (!b) { box.innerHTML = '<div class="empty-panel">Reading boot times…</div>'; return; }
  if (!b.ok) { box.innerHTML = `<div class="empty-panel">${escapeHtml(b.message || 'Boot times are not available on this system.')}</div>`; return; }
  if (b.finished === false) { box.innerHTML = `<div class="empty-panel">${escapeHtml(b.message)}</div>`; return; }
  const lang0 = state.settings?.appearance?.language || 'en';
  const lastStart = b.lastBoot ? `Last start: ${new Date(b.lastBoot).toLocaleString(lang0)}.` : '';
  const adminButton = (label) => `<button class="button button-primary" id="boot-elevate">${escapeHtml(label)} <span class="admin-badge">🛡 admin</span></button>`;
  // Windows: boot recording switched off (some tune-up tools disable the Diagnostic Policy Service).
  if (!IS_LINUX && b.recordingOff && !b.boots?.length) {
    const why = b.logEnabled === false ? 'its boot-performance log is switched off' : 'the Diagnostic Policy Service is turned off';
    box.innerHTML = `<div class="boot-admin"><div><strong>${escapeHtml(`Windows is not recording boot times on this PC: ${why}.`)}</strong><p>${escapeHtml(`Some tune-up and “debloat” tools switch this off. Turning it back on is safe and uses almost no resources. ${lastStart}`)}</p></div><button class="button button-primary" id="boot-enable">Turn boot recording on <span class="admin-badge">🛡 admin</span></button></div>`;
    return;
  }
  if (b.needsAdmin) {
    box.innerHTML = `<div class="boot-admin"><div><strong>${escapeHtml('Windows keeps its boot measurements in a log that only administrators can read.')}</strong><p>${escapeHtml(lastStart)}</p></div>${adminButton('Read boot history')}</div>`;
    return;
  }
  if (!IS_LINUX && !b.boots?.length && !b.totalMs) {
    const detail = b.access === 'error' && b.message ? ` (${b.message})` : '';
    box.innerHTML = `<div class="boot-admin"><div><strong>${escapeHtml('Windows has not recorded a boot measurement yet.')}</strong><p>${escapeHtml(`Windows writes it once the PC has finished starting and has been mostly idle for a while — usually 2 to 10 minutes after you sign in, longer if apps keep it busy. A Fast Startup (Shut down, then power on) may not be measured; use Restart. ${lastStart}${detail}`)}</p></div><button class="button button-quiet" id="boot-check-again">Check again ↻</button></div>`;
    return;
  }
  const simple = isSimpleMode();
  const phases = (b.phases || []).filter((p) => Number.isFinite(p.ms) && p.ms > 0);
  const total = phases.reduce((s, p) => s + p.ms, 0) || 1;
  const verdict = !Number.isFinite(b.totalMs) ? '' : b.totalMs <= (IS_LINUX ? 20000 : 30000) ? 'Quick' : b.totalMs <= (IS_LINUX ? 45000 : 60000) ? 'Average' : 'Slow';
  const lang = state.settings?.appearance?.language || 'en';
  const slowest = (b.slowest || []).filter((x) => x.ms >= IMPACT_MIN_MS);
  const kindLabel = { app: 'app', driver: 'driver', service: 'service', device: 'device', background: 'background task', core: 'Windows', cache: 'Windows', other: 'other' };
  const rows = slowest.slice(0, simple ? 3 : 6).map((x) => `<li><span class="boot-item-name" title="${escapeHtml(x.unit || x.name)}">${escapeHtml(x.name)}</span><span class="boot-item-kind">${escapeHtml(IS_LINUX ? (x.critical ? 'on the critical path' : 'service') : kindLabel[x.kind] || x.kind)}</span><span class="boot-item-ms">${escapeHtml(`+${formatSeconds(x.ms)}`)}</span>${x.note && !simple ? `<small>${escapeHtml(x.note)}</small>` : ''}</li>`).join('');
  const history = !IS_LINUX && b.boots?.length > 1 && !simple ? `<div class="boot-history" aria-label="Recent boots">${b.boots.slice(0, 10).reverse().map((x) => `<i data-h="${Math.max(8, Math.round((x.totalMs / Math.max(...b.boots.map((y) => y.totalMs))) * 100))}" title="${escapeHtml(`${new Date(x.at).toLocaleDateString(lang)} · ${formatSeconds(x.totalMs)}`)}"></i>`).join('')}</div>` : '';
  const latestAt = b.boots?.[0]?.at ? new Date(b.boots[0].at).toLocaleString(lang) : '';
  const pendingNote = !IS_LINUX && b.pendingSinceBoot
    ? `<div class="boot-pending" role="status"><span>${escapeHtml(`Your latest start has not been measured yet — Windows records it a few minutes after sign-in. The figures below are from ${latestAt}.`)}</span>${b.fromCache ? adminButton('Read again') : '<button class="button button-quiet" id="boot-check-again">Check again ↻</button>'}</div>`
    : (b.fromCache ? `<p class="fine-print boot-cached">${escapeHtml(`Saved reading from ${new Date(b.cachedAt).toLocaleString(lang)}.`)} <button type="button" class="link-button" id="boot-elevate">Read again</button></p>` : '');
  box.innerHTML = `${pendingNote}<div class="boot-summary">
    <div class="boot-total"><span class="boot-total-value">${escapeHtml(formatSeconds(b.totalMs))}</span><span class="boot-verdict boot-${escapeHtml(verdict.toLowerCase())}">${escapeHtml(verdict)}</span><small>${escapeHtml(joinPlain([b.lastBoot ? `Last start ${new Date(b.lastBoot).toLocaleString(lang)}` : '', Number.isFinite(b.averageMs) && b.boots?.length > 1 ? `average ${formatSeconds(b.averageMs)} over ${b.boots.length} boots` : '']))}</small>${history}</div>
    <div class="boot-phases">${phases.length ? `<div class="boot-bar" role="img" aria-label="${escapeHtml(phases.map((p) => `${p.label} ${formatSeconds(p.ms)}`).join(', '))}">${phases.map((p, i) => `<span class="boot-seg seg-${i % 5}" data-w="${((p.ms / total) * 100).toFixed(2)}"></span>`).join('')}</div><ul class="boot-legend">${phases.map((p, i) => `<li><i class="seg-${i % 5}"></i><span>${escapeHtml(p.label)}</span><b>${escapeHtml(formatSeconds(p.ms))}</b></li>`).join('')}</ul>` : ''}${(b.tips || []).length ? `<ul class="boot-tips">${b.tips.slice(0, simple ? 1 : 3).map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : ''}</div>
    <div class="boot-slowest"><strong>${escapeHtml(IS_LINUX ? 'Slowest to start' : 'Slowing your boot')}</strong>${rows ? `<ol>${rows}</ol>` : `<p class="boot-none">${escapeHtml(IS_LINUX ? 'No service took noticeably long.' : 'Windows has not recorded anything slowing your boots recently.')}</p>`}</div>
  </div>${simple ? '' : `<p class="fine-print boot-note">${escapeHtml(b.note || '')}${IS_LINUX && b.unmeasuredApps ? ` ${escapeHtml(`${b.unmeasuredApps} startup app(s) are started by your desktop directly, so systemd has no time for them.`)}` : ''}</p>`}`;
  box.querySelectorAll('.boot-seg[data-w]').forEach((el) => el.style.setProperty('flex-basis', `${el.dataset.w}%`));
  box.querySelectorAll('.boot-history i[data-h]').forEach((el) => el.style.setProperty('height', `${el.dataset.h}%`));
}
function joinPlain(parts) { return parts.filter(Boolean).join(' · '); }

// ---------------------------------------------------------------- privacy dashboard
const PRIVACY_LABELS = { webcam: ['Camera', '📷'], microphone: ['Microphone', '🎙'], location: ['Location', '📍'] };
async function loadPrivacy() {
  if (!api.getPrivacy) return;
  if (!insights.privacy) $('#privacy-body').innerHTML = '<div class="empty-panel">Reading privacy records…</div>';
  try { insights.privacy = await api.getPrivacy(); } catch (error) { insights.privacy = { ok: false, message: error.message }; }
  renderPrivacy();
}
function lastUsedText(ms) {
  if (!ms) return 'never recorded';
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days >= 1 && days <= 30) return days === 1 ? 'last used yesterday' : `last used ${days} days ago`;
  return `last used ${relativeTime(new Date(ms).toISOString())}`;
}
function renderPrivacy() {
  const p = insights.privacy; const box = $('#privacy-body'); if (!box) return;
  if (!p) return;
  if (!p.ok) { box.innerHTML = `<div class="empty-panel">${escapeHtml(p.message || 'Privacy records are not available.')}</div>`; return; }
  if (p.platform === 'linux') { renderPrivacyLinux(p, box); return; }
  const simple = isSimpleMode();
  box.innerHTML = `<div class="privacy-grid">${p.capabilities.map((c) => {
    const [label, icon] = PRIVACY_LABELS[c.id] || [c.id, '•'];
    const status = !c.deviceAllowed ? ['off', 'Turned off for this PC'] : !c.userAllowed ? ['off', 'Turned off for your apps'] : ['on', 'Apps may ask to use it'];
    const apps = c.apps.slice(0, simple ? 6 : 40);
    return `<section class="privacy-card"><header><span class="privacy-icon" aria-hidden="true">${icon}</span><div><h3>${escapeHtml(label)}</h3><span class="privacy-status ${status[0]}">${escapeHtml(status[1])}</span></div></header>
      ${c.inUse.length ? `<p class="privacy-live"><span class="live-dot" aria-hidden="true"></span>${escapeHtml(`In use now: ${c.inUse.join(', ')}`)}</p>` : ''}
      <ul class="privacy-apps">${apps.length ? apps.map((a) => `<li class="${a.inUse ? 'in-use' : ''}"><span class="privacy-app" title="${escapeHtml(a.path || a.id)}">${escapeHtml(a.name)}</span><span class="privacy-when">${joinParts([a.inUse ? 'in use now' : lastUsedText(a.lastUsed), a.allowed ? '' : 'blocked', a.removed ? 'app removed' : ''])}</span></li>`).join('') : `<li class="privacy-empty">${escapeHtml('No app has used it.')}</li>`}</ul>
      ${c.apps.length > apps.length ? `<p class="privacy-more">${escapeHtml(`and ${c.apps.length - apps.length} more`)}</p>` : ''}
      <button class="button button-quiet" data-privacy-settings="${escapeHtml(c.id)}">Change in Windows Settings ↗</button></section>`;
  }).join('')}</div><p class="fine-print">${escapeHtml(p.note)}</p>`;
}
function renderPrivacyLinux(p, box) {
  const live = [
    [p.inUse.camera.length > 0, p.hasCamera ? `📷 ${p.inUse.camera.length ? `Camera in use now: ${p.inUse.camera.join(', ')}` : 'Camera: not in use'}` : '📷 No camera found'],
    [p.inUse.microphone.length > 0, `🎙 ${p.inUse.microphone.length ? `Microphone in use now: ${p.inUse.microphone.join(', ')}` : 'Microphone: not recording'}`]
  ];
  const camLabel = { granted: ['Camera: asked and allowed', 'on'], denied: ['Camera: asked and refused', 'off'], 'device-access': ['Camera: built-in access', 'warn'] };
  const rows = (p.apps || []).map((a) => {
    const chips = [];
    if (a.camera) { const [t, tone] = camLabel[a.camera] || [a.camera, '']; chips.push(`<span class="perm-chip ${tone}">📷 ${escapeHtml(t)}${a.camera === 'granted' ? ` <button class="text-button" data-privacy-reset="camera" data-app="${escapeHtml(a.id)}">Reset</button>` : ''}</span>`); }
    if (a.microphone) chips.push(`<span class="perm-chip warn">🎙 ${escapeHtml('Microphone: built-in sound access')}</span>`);
    if (a.location) chips.push(`<span class="perm-chip ${a.location.granted ? 'on' : 'off'}">📍 ${escapeHtml(a.location.granted ? `Location: allowed${a.location.lastUsed ? ` · ${lastUsedText(a.location.lastUsed)}` : ''}` : 'Location: refused')} ${a.location.granted ? `<button class="text-button" data-privacy-reset="location" data-app="${escapeHtml(a.id)}">Reset</button>` : ''}</span>`);
    if (a.home) chips.push(`<span class="perm-chip">🏠 ${escapeHtml('Home folder')}</span>`);
    return `<li class="${a.cameraInUse ? 'in-use' : ''}"><div><strong>${escapeHtml(a.name)}</strong><small>${escapeHtml(a.id)}</small></div><div class="perm-chips">${chips.join('')}</div></li>`;
  }).join('');
  box.innerHTML = `<div class="privacy-live-strip">${live.map(([on, l]) => `<span class="${on ? 'live' : ''}">${escapeHtml(l)}</span>`).join('')}</div>
    ${p.flatpak ? `<section class="privacy-card wide"><header><div><h3>Flatpak apps with device or file access</h3><span class="privacy-status on">${escapeHtml(`${(p.apps || []).length} app(s)`)}</span></div><button class="button button-quiet" id="privacy-flatseal">${escapeHtml(p.flatseal ? 'Open Flatseal' : 'Get Flatseal')}</button></header><ul class="privacy-apps linux">${rows || `<li class="privacy-empty">${escapeHtml('No Flatpak app has camera, microphone, location or home-folder access.')}</li>`}</ul></section>` : ''}
    <p class="fine-print">${escapeHtml(p.note)}</p>`;
}

function wireInsights() {
  $('#procs-simple-toggle')?.addEventListener('click', toggleSimpleProcs);
  $('#services-reveal')?.addEventListener('click', () => setServicesShown(true));
  $('#services-hide')?.addEventListener('click', () => setServicesShown(false));
  $('#boot-refresh')?.addEventListener('click', () => { insights.boot = null; loadBootImpact(); });
  $('#boot-body')?.addEventListener('click', async (e) => {
    if (e.target.closest('#boot-elevate')) { loadBootImpact({ elevated: true }); return; }
    if (e.target.closest('#boot-check-again')) { insights.boot = null; loadBootImpact(); return; }
    const en = e.target.closest('#boot-enable');
    if (en) {
      en.disabled = true;
      const r = await api.enableBootRecording().catch((error) => ({ ok: false, message: error.message }));
      notify(r?.message || 'Done.', r?.ok ? 'success' : (r?.declined ? 'warning' : 'error'));
      insights.boot = null; loadBootImpact();
    }
  });
  $('#privacy-refresh')?.addEventListener('click', () => loadPrivacy());
  $('#privacy-body')?.addEventListener('click', async (e) => {
    const settings = e.target.closest('[data-privacy-settings]');
    if (settings) { await api.openPrivacySettings(settings.dataset.privacySettings); return; }
    const reset = e.target.closest('[data-privacy-reset]');
    if (reset) {
      reset.disabled = true;
      const r = await api.revokePrivacy(reset.dataset.app, reset.dataset.privacyReset).catch((error) => ({ ok: false, message: error.message }));
      notify(r.message, r.ok ? 'success' : 'error');
      loadPrivacy(); return;
    }
    if (e.target.closest('#privacy-flatseal')) {
      const r = await api.openPrivacySettings('flatseal').catch(() => ({ ok: false }));
      if (!r.ok && r.missing && appById('flatseal')) addToPlan('flatseal');
      else if (!r.ok) notify(r.message || 'Flatseal could not be opened.', 'error');
    }
  });
}
