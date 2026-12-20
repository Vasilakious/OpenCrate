'use strict';
// 1.7.0: Guides & learn. The guides' own text is unchanged (it ships in the catalogue); this adds what makes them useful:
// topics, tick-off steps that remember your progress, and buttons that take you to the part of OpenCrate each guide is about.

const GUIDE_TOPICS = [
  { id: 'all', label: 'All guides' },
  { id: 'setup', label: 'Getting started' },
  { id: 'safe', label: 'Safety & privacy' },
  { id: 'fun', label: 'Games & media' },
  { id: 'care', label: 'Care & repair' }
];
// Per guide: topic and shortcuts. A shortcut is { label, go } where go is 'view:<view>', 'cat:<category id>' or 'tab:<tune-up tab>'.
const GUIDE_META = {
  'first-install': { topic: 'setup', go: [{ label: 'Browse the essentials', go: 'cat:essentials' }, { label: 'Look at what is installed', go: 'cat:installed' }] },
  'choose-distro': { topic: 'setup', go: [{ label: 'Linux distributions', go: 'cat:distributions' }] },
  'flatpak-vs-native': { topic: 'care', go: [{ label: 'Look at what is installed', go: 'cat:installed' }] },
  'windows-apps': { topic: 'setup', go: [{ label: 'Open the Windows-to-Linux map', go: 'view:migrate' }] },
  'legal-p2p': { topic: 'safe', go: [{ label: 'P2P & downloads', go: 'cat:p2p' }, { label: 'See which apps are online', go: 'tab:network' }] },
  'vpn-basics': { topic: 'safe', go: [{ label: 'Privacy & security tools', go: 'cat:privacy' }, { label: 'Privacy dashboard', go: 'tab:privacy' }] },
  'licenses': { topic: 'safe', go: [{ label: 'Free & open library', go: 'view:resources' }] },
  'browser-extension-basics': { topic: 'safe', go: [{ label: 'Browser plugins', go: 'cat:browser-extensions' }] },
  'registry-cleaning-safely': { topic: 'care', go: [{ label: 'Clean up & free space', go: 'tab:cleanup' }] },
  'update-drivers-safely': { topic: 'care', go: [{ label: 'Drivers & components', go: 'cat:drivers' }] },
  'updates-history': { topic: 'care', go: [{ label: 'Look at what is installed', go: 'cat:installed' }, { label: 'Startup & services', go: 'tab:startup' }] },
  'windows11-unsupported-hardware': { topic: 'care', go: [{ label: 'Repair & maintenance', go: 'tab:repair' }] },
  'emulation-basics': { topic: 'fun', go: [{ label: 'Emulators & Android', go: 'cat:emulation' }] },
  'gaming-mods-safe': { topic: 'fun', go: [{ label: 'Gaming & modding', go: 'cat:gaming' }, { label: 'Gaming mode', go: 'tab:monitor' }] },
  'gaming-on-linux': { topic: 'fun', go: [{ label: 'Gaming & modding', go: 'cat:gaming' }, { label: 'Gaming mode', go: 'tab:monitor' }] },
  'stremio-legal': { topic: 'fun', go: [{ label: 'Streaming & media servers', go: 'cat:streaming' }] },
  'music-library': { topic: 'fun', go: [{ label: 'Music & audio', go: 'cat:music' }] },
  'media-codec-troubleshooting': { topic: 'fun', go: [{ label: 'Media players & libraries', go: 'cat:media' }] },
  'books-and-legal-discovery': { topic: 'fun', go: [{ label: 'Books & reading', go: 'cat:books' }] },
  'discord-customization-caution': { topic: 'safe', go: [{ label: 'Communication tools', go: 'cat:communication' }] }
};
const GUIDE_PROGRESS_KEY = 'opencrate.guides.progress';
const guideUi = { topic: 'all' };

function guideProgress() { try { const v = JSON.parse(localStorage.getItem(GUIDE_PROGRESS_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } }
function guideSaveProgress(all) { try { localStorage.setItem(GUIDE_PROGRESS_KEY, JSON.stringify(all)); } catch { /* storage may be unavailable */ } }
function guideDone(g, all = guideProgress()) { const d = Array.isArray(all[g.id]) ? all[g.id] : []; return (g.steps || []).filter((_, i) => d[i] === true).length; }
function guideTopicOf(g) { return (GUIDE_META[g.id] && GUIDE_META[g.id].topic) || 'fun'; }

// Open the part of OpenCrate a shortcut points to. It only navigates; it never runs anything.
function guideGo(target) {
  const [kind, value] = String(target || '').split(':');
  if (kind === 'view') { setView(value); return true; }
  if (kind === 'tab') { setView('debloat'); const tab = $(`#tuneup-tabs [data-tuneup-tab="${value}"]`); if (tab) tab.click(); return Boolean(tab); }
  if (kind === 'cat') {
    setView('apps');
    const chip = $(`#category-filters [data-category="${value}"]`);
    if (chip) { chip.click(); return true; }
    return false;
  }
  return false;
}
function guideActionAvailable(a) {
  const [kind, value] = a.go.split(':');
  if (kind === 'cat') return value === 'installed' || (state.catalog.categories || []).some((c) => c.id === value);
  if (kind === 'view') return Boolean($(`.nav-item[data-view="${value}"]`)) && !$(`.nav-item[data-view="${value}"]`).classList.contains('hidden');
  return true;
}

// The page's content policy forbids inline style attributes, so bar widths are set from script.
function guideBars(host) { if (host) host.querySelectorAll('[data-w]').forEach((el) => { el.style.width = `${Number(el.dataset.w) || 0}%`; }); }
function renderGuideProgress(guides, all) {
  const host = $('#guide-progress'); if (!host) return;
  const total = (state.catalog.guides || []).length; const finished = (state.catalog.guides || []).filter((g) => (g.steps || []).length && guideDone(g, all) === g.steps.length).length;
  host.innerHTML = `<div class="guide-progress-copy"><strong>${finished} of ${total} guides finished</strong><span>Tick the steps as you go. OpenCrate remembers where you were, on this PC only.</span></div><div class="guide-progress-bar" aria-hidden="true"><span data-w="${total ? Math.round((finished / total) * 100) : 0}"></span></div>`;
  guideBars(host);
  const chips = $('#guide-topics');
  if (chips) chips.innerHTML = GUIDE_TOPICS.map((t) => { const n = t.id === 'all' ? (state.catalog.guides || []).length : (state.catalog.guides || []).filter((g) => guideTopicOf(g) === t.id).length; return n ? `<button type="button" class="filter-chip${guideUi.topic === t.id ? ' selected' : ''}" data-guide-topic="${t.id}" aria-pressed="${guideUi.topic === t.id}">${escapeHtml(t.label)}<b>${n}</b></button>` : ''; }).join('');
}
function renderGuides() {
  const q = String(state.guideSearch || '').trim().toLowerCase(); const all = guideProgress();
  const guides = (state.catalog.guides || []).filter((g) => (guideUi.topic === 'all' || guideTopicOf(g) === guideUi.topic) && [g.title, g.summary, g.time, ...(g.steps || [])].join(' ').toLowerCase().includes(q));
  renderGuideProgress(guides, all);
  $('#guide-list').innerHTML = guides.map((g, i) => {
    const done = guideDone(g, all); const total = (g.steps || []).length;
    const badge = done && done === total ? '<span class="guide-badge done">✓ Done</span>' : done ? `<span class="guide-badge">${done}/${total}</span>` : '';
    return `<button class="guide-row ${state.activeGuide === g.id ? 'selected' : ''}" data-guide="${escapeHtml(g.id)}"><span class="guide-index">${String(i + 1).padStart(2, '0')}</span><span class="guide-row-copy"><strong>${escapeHtml(g.title)}</strong><small>${escapeHtml(g.summary)}</small></span><span class="guide-time">${badge}${escapeHtml(g.time || '')}</span></button>`;
  }).join('') || '<div class="empty-panel">No guides match your search.</div>';
  if (state.activeGuide && guides.some((g) => g.id === state.activeGuide)) showGuide(state.activeGuide);
}
function showGuide(id) {
  const g = (state.catalog.guides || []).find((x) => x.id === id); if (!g) return;
  state.activeGuide = id; $$('.guide-row').forEach((e) => e.classList.toggle('selected', e.dataset.guide === id));
  const all = guideProgress(); const ticks = Array.isArray(all[id]) ? all[id] : []; const done = guideDone(g, all); const total = g.steps.length;
  const actions = ((GUIDE_META[id] || {}).go || []).filter(guideActionAvailable);
  const list = (state.catalog.guides || []); const next = list[(list.findIndex((x) => x.id === id) + 1) % list.length];
  $('#guide-detail').innerHTML = `<div class="detail-topline"><span>FIELD NOTE / ${escapeHtml((g.time || '').toUpperCase())}</span><span>OPENCRATE GUIDE</span></div><h2>${escapeHtml(g.title)}</h2><p class="guide-lede">${escapeHtml(g.summary)}</p>`
    + `<div class="guide-meter"><div class="guide-progress-bar" aria-hidden="true"><span data-w="${total ? Math.round((done / total) * 100) : 0}"></span></div><span id="guide-meter-text">${done === total ? '✓ All steps done' : `${done} of ${total} steps done`}</span></div>`
    + (actions.length ? `<div class="guide-actions"><span>DO IT IN OPENCRATE</span>${actions.map((a) => `<button type="button" class="button button-quiet" data-guide-go="${escapeHtml(a.go)}">${escapeHtml(a.label)} →</button>`).join('')}</div>` : '')
    + `<ol class="guide-steps">${g.steps.map((s, i) => `<li class="${ticks[i] ? 'ticked' : ''}"><button type="button" class="guide-tick" role="checkbox" aria-checked="${ticks[i] ? 'true' : 'false'}" data-guide-step="${i}" aria-label="Step ${i + 1} done"><span>${ticks[i] ? '✓' : String(i + 1).padStart(2, '0')}</span></button><p>${escapeHtml(s)}</p></li>`).join('')}</ol>`
    + `<div class="guide-bottom"><span>KEEP THIS GUIDE HANDY</span><span class="guide-bottom-actions"><button class="copy-guide" data-copy-guide="${escapeHtml(id)}">Copy checklist ↗</button><button class="copy-guide" data-guide-reset="${escapeHtml(id)}">Start over</button>${next && next.id !== id ? `<button class="copy-guide" data-guide="${escapeHtml(next.id)}">Next guide →</button>` : ''}</span></div>`;
  guideBars($('#guide-detail'));
}
function wireGuides() {
  $('#guide-topics')?.addEventListener('click', (e) => { const b = e.target.closest('[data-guide-topic]'); if (!b) return; guideUi.topic = b.dataset.guideTopic; renderGuides(); });
  $('#guide-detail')?.addEventListener('click', (e) => {
    const step = e.target.closest('[data-guide-step]');
    if (step && state.activeGuide) {
      const g = state.catalog.guides.find((x) => x.id === state.activeGuide); const all = guideProgress(); const ticks = Array.isArray(all[g.id]) ? all[g.id].slice(0, g.steps.length) : [];
      const i = Number(step.dataset.guideStep); ticks[i] = !ticks[i]; all[g.id] = g.steps.map((_, k) => ticks[k] === true); guideSaveProgress(all); renderGuides(); return;
    }
    const reset = e.target.closest('[data-guide-reset]'); if (reset) { const all = guideProgress(); delete all[reset.dataset.guideReset]; guideSaveProgress(all); renderGuides(); return; }
    const go = e.target.closest('[data-guide-go]'); if (go && !guideGo(go.dataset.guideGo)) notify('That part of OpenCrate is not available here.', 'info');
    const nxt = e.target.closest('[data-guide]'); if (nxt) { showGuide(nxt.dataset.guide); renderGuides(); }
  });
}

// ---- About: facts that are really counted, a bug-report block, and a tour of Crate ----
function aboutInfoText() {
  const v = ($('#about-version') || {}).textContent || '';
  const apps = (state.catalog.apps || []).length; const guides = (state.catalog.guides || []).length;
  return [`OpenCrate ${v}`, `Platform: ${($('#about-platform') || {}).textContent || ''}`, `Install engine: ${($('#about-engine') || {}).textContent || ''}`,
    `Catalogue: ${apps} apps, ${(state.catalog.categories || []).length - 1} categories, ${guides} guides`, `Interface: ${document.documentElement.dataset.experience || 'advanced'}, ${document.documentElement.dataset.theme || 'dark'}, ${document.documentElement.dataset.layout || 'dock'} layout`].join('\n');
}
function renderAbout() {
  const facts = $('#about-facts'); if (!facts) return;
  const installed = Array.isArray(state.installed) && state.installedScanned ? state.installed.length : null;
  const items = [
    [String((state.catalog.apps || []).length), 'apps in the catalogue'],
    [String(Math.max(0, (state.catalog.categories || []).length - 1)), 'categories'],
    [String((state.catalog.guides || []).length), 'guides to learn from'],
    [installed === null ? '–' : String(installed), installed === null ? 'installed (scan to see)' : 'apps found on this PC']
  ];
  facts.innerHTML = items.map(([n, l]) => `<div class="about-fact"><strong>${escapeHtml(n)}</strong><span>${escapeHtml(l)}</span></div>`).join('');
  const holder = $('#about-hero-crate'); if (holder && !holder.firstChild && typeof CRATE_SVG === 'string') { holder.innerHTML = CRATE_SVG; const svg = holder.querySelector('svg'); if (svg) svg.dataset.mood = 'happy'; }
}
function wireAbout() {
  $('#about-copy-info')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(aboutInfoText()); notify('Details copied. Paste them into your bug report.', 'success'); } catch { notify('Clipboard unavailable.', 'error'); } });
  $('#about-open-guides')?.addEventListener('click', () => setView('guides'));
  const view = $('#view-about'); if (view) new MutationObserver(() => { if (view.classList.contains('active')) renderAbout(); }).observe(view, { attributes: true, attributeFilter: ['class'] });
  renderAbout();
}
