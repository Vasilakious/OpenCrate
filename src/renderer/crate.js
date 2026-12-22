'use strict';
// 1.7.0: Crate, the little talking box. It watches what you hover or focus and, for the controls that
// matter, says in a sentence what they do. Everything here is optional (Settings -> Crate the helper)
// and purely visual: it never clicks, changes or installs anything, and it never leaves the window.
const CRATE_SVG = `<svg class="crate" data-mood="idle" viewBox="0 0 220 214" aria-hidden="true" focusable="false"><ellipse class="c-shadow" cx="110" cy="203" rx="64" ry="8"/><g class="c-sparks" aria-hidden="true"><path d="M178 44l8-14M192 56l14-8M166 34l2-16"/></g><g class="c-hop"><g class="c-squash"><rect class="c-foot" x="58" y="178" width="30" height="16" rx="6"/><rect class="c-foot" x="132" y="178" width="30" height="16" rx="6"/><g class="c-arm c-arm-l"><rect x="14" y="112" width="26" height="14" rx="7"/></g><g class="c-arm c-arm-r"><rect x="180" y="112" width="26" height="14" rx="7"/></g><rect class="c-inside" x="40" y="76" width="140" height="22" rx="4"/><rect class="c-body" x="34" y="84" width="152" height="98" rx="10"/><path class="c-shade" d="M170 86h6a10 10 0 0 1 10 10v76a10 10 0 0 1-10 10h-6z"/><rect class="c-tape" x="96" y="84" width="28" height="36" rx="2"/><g class="c-lid"><rect class="c-lid-slab" x="28" y="60" width="164" height="26" rx="9"/><rect class="c-tape" x="96" y="60" width="28" height="26" rx="2"/></g><g class="c-face"><g class="c-eye c-eye-l"><circle class="c-white" cx="70" cy="128" r="14"/><circle class="c-pupil" cx="70" cy="128" r="6.5"/><rect class="c-blink" x="54" y="112" width="32" height="32"/></g><g class="c-eye c-eye-r"><circle class="c-white" cx="150" cy="128" r="14"/><circle class="c-pupil" cx="150" cy="128" r="6.5"/><rect class="c-blink" x="134" y="112" width="32" height="32"/></g><path class="c-closed" d="M56 130q14 9 28 0M136 130q14 9 28 0"/><path class="c-mouth c-m-smile" d="M94 148q16 16 32 0"/><path class="c-mouth c-m-grin" d="M90 146q20 30 40 0z"/><ellipse class="c-mouth c-m-oh" cx="110" cy="156" rx="9" ry="11"/><path class="c-mouth c-m-sleep" d="M99 154h22"/></g><g class="c-zzz" aria-hidden="true"><text x="150" y="70">z</text><text x="168" y="52">z</text><text x="188" y="32">Z</text></g></g></g></svg>`;

// [selector, tip]. Short, plain, and only for things where a hint prevents a mistake or saves a search.
const CRATE_TIPS = [
  ['#install-selected', 'Next you can check where and how everything installs. Nothing starts until you confirm.'],
  ['#plan-save-collection', 'Saves this plan as a collection you can open again later, on this or another PC.'],
  ['#plan-clear-all', 'Only empties the plan. Nothing that is already installed gets removed.'],
  ['#search-input', 'Search names, publishers and tags. Ctrl+F jumps here from anywhere.'],
  ['#filters-toggle', 'Narrow the list down, for example by where an app comes from.'],
  ['#scan-installed', 'Looks at what is installed on this PC. It only reads; nothing is changed.'],
  ['#update-all', 'Opens the list of waiting updates so you can pick which ones to run.'],
  ['#update-selected', 'Updates only the apps you ticked.'],
  ['#auto-groups-toggle', 'Auto-update groups keep chosen apps current on a schedule. You can add a "when finished" action.'],
  ['#fix-broken', 'Finds entries left behind by apps that are already gone. You review the list before anything is removed.'],
  ['#unused-filter', 'Shows apps that have not been opened for six months or more.'],
  ['#bulk-toggle', 'Tick several apps to uninstall them together. You still confirm first.'],
  ['[data-card-action="remove"]', 'Uninstalls this app. You get a confirmation first.'],
  ['[data-card-action="update"]', 'Updates just this app to the latest version.'],
  ['[data-choose-version]', 'Need an older version? You can install a specific one here.'],
  ['[data-revert-package]', 'Goes back to the version you had before the last update.'],
  ['.companion-panel > summary', 'Companion picks are optional extras that go well with this app.'],
  ['#cleanup-scan', 'Measures what could be cleaned. Nothing is deleted yet.'],
  ['#cleanup-run', 'Removes only what you ticked. Normal locations go first; admin-only ones need one extra permission prompt.'],
  ['#debloat-apply', 'Applies the ticked tweaks. Each one can be undone later.'],
  ['#gaming-toggle', 'Gaming mode pauses OpenCrate\'s background jobs and switches the power plan. Turning it off puts everything back.'],
  ['#install-wf-action, #group-wf-action', 'Choose what happens after everything finishes. You always get a 60-second countdown you can cancel.'],
  ['#shell-uninstall-toggle', 'Adds a right-click "Uninstall with OpenCrate". It always asks before removing anything, and turning it off removes it.'],
  ['#monkey-toggle', 'Explains the tricky bits in the plainest words I can find.'],
  ['#experience-select', 'Simple shows the everyday essentials. Advanced shows every detail.'],
  ['#save-appearance', 'Look and layout changes wait here until you save them.'],
  ['#crate-mascot-toggle', 'That is me! You can send me away here whenever you like.'],
  ['#crate-look-toggle', 'Turns the playful fonts, tags and bounce on or off. Colours stay the same.'],
  ['#uninstall-opencrate', 'Removes OpenCrate itself, not the apps you installed with it.'],
  ['#app-update-check', 'Checks for a newer OpenCrate. Nothing is installed without your OK.']
];
const CRATE_POKES = ['Hi there!', 'Need a hand? Hover over a button and I will tell you what it does.', 'I am only a box, but I try.', 'Tip: Ctrl+F jumps to search.', 'All packed and ready.', 'Careful, I am cardboard-adjacent.'];

const crateState = { prefs: { playful: true, mascot: true, chatty: true, greeted: false }, svg: null, bubble: null, root: null, hideTimer: 0, hoverTimer: 0, seen: new Map(), lastTipAt: 0, idleTimer: 0, pokes: 0 };

function crateLook() {
  const light = document.documentElement.dataset.theme === 'light';
  document.body.classList.toggle('crate-theme', Boolean(crateState.prefs.playful) && !light);
}
function syncCrateLook() { crateLook(); } // called when the theme changes
function crateMood(mood, ms = 0) {
  const svg = crateState.svg; if (!svg) return;
  clearTimeout(crateState.moodTimer); svg.dataset.mood = mood;
  if (ms) crateState.moodTimer = setTimeout(() => { svg.dataset.mood = 'idle'; }, ms);
}
function crateWiggle() {
  const svg = crateState.svg; if (!svg || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  svg.classList.remove('wiggle'); void svg.getBoundingClientRect(); svg.classList.add('wiggle'); setTimeout(() => svg.classList.remove('wiggle'), 600);
}
function crateSay(text, ms) {
  const b = crateState.bubble; if (!b || !crateState.prefs.mascot) return;
  b.textContent = text; b.classList.add('show');
  clearTimeout(crateState.hideTimer);
  crateState.hideTimer = setTimeout(() => b.classList.remove('show'), ms || Math.min(9000, 3200 + text.length * 55));
  crateMood('happy', 1400); crateWiggle(); crateWake();
}
function crateWake() {
  if (crateState.svg && crateState.svg.dataset.mood === 'sleep') crateMood('oh', 700);
  clearTimeout(crateState.idleTimer);
  crateState.idleTimer = setTimeout(() => { if (crateState.prefs.mascot) crateMood('sleep'); }, 150000);
}
function crateTipFor(target) {
  if (!(target instanceof Element)) return null;
  for (const [sel, text] of CRATE_TIPS) { let el = null; try { el = target.closest(sel); } catch { /* bad selector */ } if (el) return { el, text, key: sel }; }
  return null;
}
function crateConsider(target, delay) {
  clearTimeout(crateState.hoverTimer);
  const hit = crateTipFor(target); if (!hit || !crateState.prefs.mascot) return;
  crateState.hoverTimer = setTimeout(() => {
    const now = Date.now();
    if (!hit.el.isConnected || now - crateState.lastTipAt < 4000) return;
    if (now - (crateState.seen.get(hit.key) || 0) < 8 * 60 * 1000) return; // do not repeat the same tip over and over
    crateState.seen.set(hit.key, now); crateState.lastTipAt = now;
    crateSay(hit.text);
  }, delay);
}
function crateApply() {
  crateLook();
  const on = Boolean(crateState.prefs.mascot);
  document.body.classList.toggle('has-crate', on);
  if (crateState.root) { crateState.root.hidden = !on; requestAnimationFrame(() => crateState.root.classList.toggle('on', on)); }
  if (!on && crateState.bubble) crateState.bubble.classList.remove('show');
  const m = $('#crate-mascot-toggle'), l = $('#crate-look-toggle'), c = $('#crate-chatty-toggle');
  if (m) m.checked = on; if (l) l.checked = Boolean(crateState.prefs.playful); if (c) c.checked = crateState.prefs.chatty !== false;
  if (on) crateWake();
}
async function crateSave(patch) {
  // Turning Crate off or on sends him back to his home corner.
  if ('mascot' in patch && Boolean(patch.mascot) !== Boolean(crateState.prefs.mascot)) crateResetPos();
  crateState.prefs = { ...crateState.prefs, ...patch }; crateApply();
  try { const r = await api.setCratePrefs(patch); if (r && r.prefs) { crateState.prefs = r.prefs; crateApply(); } } catch { /* keep the local choice */ }
}
function crateBuild() {
  const root = document.createElement('aside'); root.className = 'crate-buddy'; root.id = 'crate-buddy'; root.hidden = true;
  root.innerHTML = '<div class="crate-bubble" id="crate-bubble" aria-hidden="true"></div><button type="button" class="crate-slot" id="crate-slot" tabindex="-1" aria-hidden="true"></button>';
  document.body.appendChild(root);
  crateState.root = root; crateState.bubble = root.querySelector('#crate-bubble');
  const slot = root.querySelector('#crate-slot'); slot.innerHTML = CRATE_SVG; crateState.svg = slot.querySelector('svg'); crateState.svg.dataset.mood = 'idle';
  slot.addEventListener('click', () => { if (crateState.justDragged) return; crateState.pokes++; cratePoke(); });
  // the eyes follow the pointer (a few pixels, no more)
  let queued = false;
  document.addEventListener('pointermove', (e) => {
    crateWakeSoft();
    if (queued || !crateState.prefs.mascot) return; queued = true;
    requestAnimationFrame(() => {
      queued = false; const r = crateState.svg.getBoundingClientRect(); const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2); const d = Math.hypot(dx, dy) || 1; const k = Math.min(1, d / 220);
      crateState.svg.style.setProperty('--lx', `${(dx / d) * 5 * k}px`); crateState.svg.style.setProperty('--ly', `${(dy / d) * 4 * k}px`);
    });
  }, { passive: true });
  document.addEventListener('mouseover', (e) => crateConsider(e.target, 650));
  document.addEventListener('mouseout', () => clearTimeout(crateState.hoverTimer));
  document.addEventListener('focusin', (e) => crateConsider(e.target, 500));
  document.addEventListener('keydown', crateWakeSoft, { passive: true });
  const wakeUp = () => { if (crateState.prefs.mascot && crateState.svg && crateState.svg.dataset.mood === 'sleep') crateWake(); };
  document.addEventListener('pointerdown', wakeUp, { passive: true }); document.addEventListener('keydown', wakeUp, { passive: true });
}
function crateWakeSoft() { if (crateState.prefs.mascot && crateState.svg && crateState.svg.dataset.mood !== 'sleep') { clearTimeout(crateState.idleTimer); crateState.idleTimer = setTimeout(() => crateMood('sleep'), 150000); } }
async function wireCrate() {
  if (crateState.root) return;
  try { const r = await api.getCratePrefs(); if (r && r.prefs) crateState.prefs = r.prefs; } catch { /* defaults */ }
  crateBuild(); crateApply();
  const m = $('#crate-mascot-toggle'), l = $('#crate-look-toggle');
  if (m) m.addEventListener('change', () => crateSave({ mascot: m.checked }));
  if (l) l.addEventListener('change', () => crateSave({ playful: l.checked }));
  const c = $('#crate-chatty-toggle'); if (c) c.addEventListener('change', () => crateSave({ chatty: c.checked }));
  crateWireExtras();
  if (crateState.prefs.mascot && !crateState.prefs.greeted) {
    setTimeout(() => { if (!crateState.prefs.mascot) return; crateSay('Hi, I am Crate! Hover over buttons and settings and I will explain them. You can send me away in Settings.', 9000); crateSave({ greeted: true }); }, 3000);
  }
}

// ---- 1.7.0 part 2: drag Crate anywhere, and let him react to what happens ----
const CRATE_POS_KEY = 'opencrate.crate.pos';
// Positions are in on-screen pixels (the same space as pointer events). The window can be zoomed (interface scale),
// so the CSS left/top are measured against what the browser really draws instead of being assumed 1:1.
function crateSetPos(x, y) {
  const r = crateState.root; if (!r) return null;
  const slot = r.querySelector('#crate-slot'); const slotW = slot ? slot.offsetWidth : 60;
  r.style.width = `${slotW}px`; r.classList.add('placed'); r.style.right = 'auto'; r.style.bottom = 'auto';
  r.style.left = '100px'; r.style.top = '100px';
  const probe = r.getBoundingClientRect(); const kx = probe.left > 0 ? probe.left / 100 : 1; const ky = probe.top > 0 ? probe.top / 100 : 1;
  const sb = (slot || r).getBoundingClientRect(); const w = sb.width || 60, h = sb.height || 60, m = 8;
  const vw = window.innerWidth, vh = window.innerHeight;
  // Keep the whole mascot on screen: it stops at the window edges instead of going half out.
  const cx = Math.max(m, Math.min(vw - w - m, x)), cy = Math.max(m, Math.min(vh - h - m, y));
  r.style.left = `${cx / kx}px`; r.style.top = `${cy / ky}px`;
  const onRight = cx + w / 2 > vw / 2;
  r.style.flexDirection = onRight ? 'row' : 'row-reverse'; r.classList.toggle('flip', !onRight);
  return { x: cx, y: cy };
}
function crateResetPos() {
  const r = crateState.root; if (!r) return;
  ['left', 'top', 'right', 'bottom', 'flexDirection', 'width'].forEach((k) => { r.style[k] = ''; }); r.classList.remove('placed', 'flip');
  try { localStorage.removeItem(CRATE_POS_KEY); } catch { /* storage may be unavailable */ }
}
function crateRestorePos() {
  try { const v = JSON.parse(localStorage.getItem(CRATE_POS_KEY) || 'null'); if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) crateSetPos(v.x, v.y); } catch { /* none saved */ }
}
function crateWireDrag() {
  const r = crateState.root, slot = r.querySelector('#crate-slot'); let drag = null;
  slot.style.touchAction = 'none';
  slot.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const box = slot.getBoundingClientRect();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: box.left, oy: box.top, moved: false };
    try { slot.setPointerCapture(e.pointerId); } catch { /* capture is optional */ }
  });
  slot.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) { drag.moved = true; r.classList.add('dragging'); crateState.bubble.classList.remove('show'); crateMood('oh'); crateState.dragging = true; }
    crateSetPos(drag.ox + dx, drag.oy + dy);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const wasMoved = drag.moved; drag = null; try { slot.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    r.classList.remove('dragging'); crateState.dragging = false;
    if (wasMoved) {
      crateState.justDragged = true; setTimeout(() => { crateState.justDragged = false; }, 250);
      const b = slot.getBoundingClientRect(); try { localStorage.setItem(CRATE_POS_KEY, JSON.stringify({ x: Math.round(b.left), y: Math.round(b.top) })); } catch { /* not saved */ }
      crateMood('happy', 1200); crateWiggle();
      crateReact('dropped', ['Nice spot. Double-click me to send me home.', 'Thanks for the lift!', 'Great view from here.'], { gap: 0, every: 90000 });
    }
  };
  slot.addEventListener('pointerup', end); slot.addEventListener('pointercancel', end);
  slot.addEventListener('dblclick', () => { crateResetPos(); crateSay('Back home!', 2200); });
  window.addEventListener('resize', () => { if (r.classList.contains('placed')) { const b = slot.getBoundingClientRect(); crateSetPos(b.left, b.top); } });
}

// A reaction is allowed only when: Crate is on, "comments" is on, nobody is dragging him, and the last thing he said was a few seconds ago.
// `every` limits how often the same kind of reaction may repeat; `once` limits it to one per session.
function crateReact(key, lines, opt = {}) {
  const p = crateState.prefs; if (!p.mascot || p.chatty === false || crateState.dragging) return false;
  if (performance.now() < 6000) return false; // stay quiet while the app is still starting up
  const now = Date.now(); const gap = opt.gap === undefined ? 7000 : opt.gap;
  if (now - crateState.lastTipAt < gap) return false;
  const last = crateState.seen.get('react:' + key) || 0;
  if (opt.once && last) return false;
  if (now - last < (opt.every || 0)) return false;
  if (opt.chance !== undefined && Math.random() > opt.chance) return false;
  crateState.seen.set('react:' + key, now); crateState.lastTipAt = now;
  crateSay(Array.isArray(lines) ? lines[Math.floor(Math.random() * lines.length)] : lines);
  return true;
}
// Mood changes are silent, so Crate can show feelings all the time without talking all the time.
function crateFeel(mood, ms) { if (crateState.prefs.mascot && !crateState.dragging) { crateMood(mood, ms); crateWiggle(); crateWake(); } }
function cratePoke() {
  const n = crateState.pokes;
  if (n % 9 === 0) { crateSay('Okay, okay, I am awake!', 2600); crateFeel('oh', 1500); return; }
  crateSay(CRATE_POKES[(n - 1) % CRATE_POKES.length]);
}

const CRATE_VIEW_LINES = {
  'view-apps': 'Explore: tick the + on an app and it goes into your plan. Nothing installs until you confirm.',
  'view-migrate': 'Coming from Windows? This page maps what you used to what runs on Linux.',
  'view-debloat': 'Tune-up: look first, change later. Almost everything here can be undone.',
  'view-resources': 'Free and open-source alternatives, each one explained.',
  'view-guides': 'Short, step-by-step guides. Take what you need.',
  'view-settings': 'Settings. Hover over a switch and I will say what it does.',
  'view-about': 'That is OpenCrate, and that is a lot of crate.'
};
function crateWatchViews() {
  const views = document.querySelectorAll('.view'); if (!views.length) return;
  const mo = new MutationObserver((list) => {
    for (const m of list) { const el = m.target; if (el.classList.contains('active') && !String(m.oldValue || '').includes('active')) { crateFeel('happy', 900); const line = CRATE_VIEW_LINES[el.id]; if (line) crateReact('view:' + el.id, line, { once: true, gap: 3500 }); } }
  });
  views.forEach((v) => mo.observe(v, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));
}
function crateWatchPlan() {
  const el = $('#plan-count'); if (!el) return; let prev = Number(el.textContent) || 0;
  new MutationObserver(() => {
    const n = Number(el.textContent) || 0; const was = prev; prev = n;
    if (n > was) {
      crateFeel('happy', 1000);
      if (n === 1) crateReact('plan-first', ['Into the crate it goes!', 'First one in. Nice pick.'], { every: 10 * 60 * 1000 });
      else if (n === 5) crateReact('plan-5', 'Five apps. This crate is filling up nicely.', { every: 10 * 60 * 1000 });
      else if (n === 10) crateReact('plan-10', 'Ten! You can save this plan as a collection so you never have to pick them again.', { every: 10 * 60 * 1000 });
      else if (n === 25) crateReact('plan-25', 'Twenty-five apps. That is a seriously big crate.', { every: 10 * 60 * 1000 });
    } else if (n === 0 && was > 0) { crateFeel('oh', 1000); crateReact('plan-empty', 'Empty crate. Nothing was uninstalled, the plan is just clear.', { every: 5 * 60 * 1000 }); }
  }).observe(el, { childList: true, characterData: true, subtree: true });
}
function crateWatchShown(selector, key, lines, mood, opt) {
  const el = document.querySelector(selector); if (!el) return;
  let shown = !el.classList.contains('hidden') && !el.hidden;
  new MutationObserver(() => {
    const now = !el.classList.contains('hidden') && !el.hidden && el.getClientRects().length > 0;
    if (now && !shown) { crateFeel(mood || 'oh', 1400); if (lines) crateReact(key, lines, opt || { every: 3 * 60 * 1000 }); }
    shown = now;
  }).observe(el, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
}
function crateWatchWindows() {
  crateWatchShown('#uninstall-backdrop', 'win-uninstall', 'Take your time. Nothing is removed until you confirm.', 'oh', { gap: 0, every: 2 * 60 * 1000 });
  crateWatchShown('#modal-backdrop', 'win-modal', null, 'oh');
  crateWatchShown('#power-countdown', 'win-power', 'Changed your mind? You can cancel the countdown.', 'oh', { gap: 0, every: 60 * 1000 });
  crateWatchShown('#apps-empty', 'search-empty', ['Nothing here. Try fewer words, or clear the filters.', 'No match. Maybe a shorter search?'], 'oh', { every: 90 * 1000 });
  const drawer = $('#install-drawer');
  if (drawer) { let open = drawer.classList.contains('drawer-visible'); new MutationObserver(() => { const now = drawer.classList.contains('drawer-visible'); if (now && !open) { crateFeel('happy', 1200); crateReact('console', ['The console shows what is happening. I will keep watch.', 'Working on it. You can minimise the console with the dash.'], { gap: 0, every: 4 * 60 * 1000 }); } open = now; }).observe(drawer, { attributes: true, attributeFilter: ['class'] }); }
  new MutationObserver(() => { crateFeel('happy', 1000); crateReact('theme', ['Ooh, a new look.', 'Fresh paint!'], { every: 60 * 1000 }); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 20 * 60 * 1000) { crateFeel('happy', 1500); crateReact('welcome-back', ['Welcome back!', 'There you are. I kept the crate warm.'], { gap: 0, every: 30 * 60 * 1000 }); }
  });
}
// Toasts are how OpenCrate reports results; Crate reacts to their type, and only sometimes with words.
function crateWatchToasts() {
  if (typeof window.notify !== 'function' || window.notify.crateWrapped) return;
  const original = window.notify;
  const wrapped = function (message, type) {
    const out = original.apply(this, arguments);
    try {
      if (type === 'error') { crateFeel('oh', 2200); crateReact('error', ['Oops. The message above says what went wrong. Nothing else was changed.', 'That did not work. The console or the message has details.'], { every: 25000 }); }
      else if (type === 'success') { crateFeel('happy', 1200); crateReact('success', ['Done!', 'Nice.', 'That went well.', 'All packed.'], { chance: .3, every: 45000 }); }
    } catch { /* reactions are optional */ }
    return out;
  };
  wrapped.crateWrapped = true; window.notify = wrapped;
}
function crateWireExtras() {
  crateWireDrag(); crateRestorePos(); crateWatchViews(); crateWatchPlan(); crateWatchWindows(); crateWatchToasts();
  // Waking him from sleep earns a greeting.
  const wake = crateWake; window.crateWake = function () { const wasAsleep = crateState.svg && crateState.svg.dataset.mood === 'sleep'; wake(); if (wasAsleep) crateReact('woke', ['Zzz… oh, hello!', 'I only closed my eyes for a second.'], { gap: 0, every: 5 * 60 * 1000 }); };
}
