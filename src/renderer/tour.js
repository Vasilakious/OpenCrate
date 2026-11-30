'use strict';
// The welcome tour.
// 1.6.3: at most 12 steps in either mode (Simple: 11, Advanced: 12). Each step points at one of
// the parts that matter most; a step may list several selectors and the first visible one is used,
// because the sidebar looks different in each layout.
const ALL_WELCOME_TOUR_STEPS = [
  { view: 'apps', category: 'all', selector: '#category-filters .filter-chip:not(.chip-installed)', icon: '▦', kicker: 'EXPLORE TOOLS', title: 'Find tools by category', body: 'Browse software by what you want to do. Every app comes from a trusted source and installs in one go with the others you pick.' },
  { view: 'apps', category: 'all', selector: '.explore-search', icon: '⌕', kicker: 'SEARCH', title: 'Search everything', body: () => `Search apps, publishers, tags, companion picks and your history. Press ${comboLabel(shortcutFor('search'))} from anywhere to jump straight here.` },
  { advanced: true, view: 'apps', category: 'all', selector: '#apps-grid .companion-panel', icon: '✦', kicker: 'PERSONALIZE YOUR SETUP', title: 'Explore companion picks', body: 'Open this highlighted section on an app card to discover related tools, add-ons, browser extensions and integrations. Tick only the options you want.' },
  { view: 'apps', category: 'all', openPlan: true, selector: '#plan-panel', icon: '＋', kicker: 'YOUR SETUP', title: 'Your installation plan', body: 'Apps you add are collected here. Choose install options when you are ready — or use “Save as collection” to keep the list, reuse it and share it as a file or link.' },
  { view: 'apps', category: 'all', selector: ['#profile-list', '#profiles-toggle'], icon: '✳', kicker: 'QUICK PROFILES', title: 'Profiles and your collections', body: 'Ready-made sets of apps for common setups, and below them the collections you saved or opened — for example “Student laptop” or “Streamer setup”.' },
  { view: 'apps', category: 'installed', selector: '#category-filters .chip-installed', icon: '▣', kicker: 'YOUR SOFTWARE', title: 'Installed apps', body: L('Everything on this PC with its updates. Read what’s new before updating, pin an app to its version, find apps you have not opened for months and uninstall several at once with one leftover scan.', 'Everything on this computer with its updates. Read what’s new before updating, pin an app to its version, change what a Flatpak may reach and uninstall several apps at once with one leftover scan.') },
  { view: 'migrate', selector: ['.nav-item[data-view="migrate"]', '#view-migrate .migrate-apps'], icon: '⇄', kicker: L('MIGRATING TO LINUX', 'MIGRATING FROM WINDOWS'), title: L('Thinking about Linux?', 'Coming from Windows?'), body: L('Migrate lists your apps with their Linux versions, saves them as a Crate file for your new PC, lets you try distributions first and makes a USB installer.', 'Open the Crate file from your Windows PC to install the matching apps, and try other distributions in a virtual machine before you switch.') },
  { view: 'debloat', tuneupTab: 'tweaks', selector: '#tuneup-tabs', icon: '🛠', kicker: L('WINDOWS TUNE-UP', 'LINUX TUNE-UP'), title: 'Keep your PC in shape', body: L('Seven tabs: a live system monitor with battery health, clean-up, optional settings, preferences, startup apps, one-click repairs and a privacy dashboard. Nothing changes until you choose it, and reversible tweaks can be undone.', 'Seven tabs: a live system monitor with battery health, clean-up, optional settings, preferences, startup apps and services, one-click repairs with your software sources, and a privacy dashboard. Nothing changes until you choose it.') },
  { view: 'debloat', tuneupTab: 'tweaks', selector: '#gaming-card', icon: '🎮', kicker: 'GAMING MODE', title: 'One switch for playing', body: L('Gaming mode picks the fastest power plan, silences notifications and pauses OpenCrate’s background jobs. Switch it off — or quit OpenCrate — and everything goes back.', 'Gaming mode picks the performance power profile, starts Feral GameMode, silences notifications and pauses OpenCrate’s background jobs. Switch it off — or quit OpenCrate — and everything goes back.') },
  { view: 'settings', selector: '#view-settings .appearance-settings', icon: '⚙', kicker: 'MAKE IT YOURS', title: 'Appearance', body: 'Set your theme, layout, scale, text size, spacing and language. Appearance changes stay pending until you save them.' },
  { view: 'settings', selector: '#experience-card', simple: true, icon: '☺', kicker: 'INTERFACE', title: 'Simple or Advanced', body: 'OpenCrate is in Simple mode. Switch to Advanced here whenever you want every detail, tweak and setting.' },
  { advanced: true, view: 'settings', selector: '#shortcuts-card', icon: '⌨', kicker: 'POWER TOOLS', title: 'Shortcuts, alerts and the command line', body: 'Change any keyboard shortcut here. Further down, set alerts for a hot processor or a full drive, and turn on the opencrate command to install and update from a terminal.' },
  { view: 'about', selector: '#about-guide', icon: '◉', kicker: 'HELP & COMMUNITY', title: 'Come back any time', body: 'Replay this guide from About OpenCrate. You will also find the GitHub repository and the Discord community there for questions and tool suggestions.' },
];
/** The element a step points at: the first of its selectors that is visible. */
function tourTarget(step) {
  if (!step) return null;
  const list = Array.isArray(step.selector) ? step.selector : [step.selector];
  let fallback = null;
  for (const sel of list) { const el = document.querySelector(sel); if (el && el.getClientRects().length) return el; fallback = fallback || el; }
  return fallback;
}
function welcomeTourZoom() {
  // Chromium may expose CSS zoom as either "1.1" or "110%" depending on
  // version. Normalize both forms to a multiplier before converting screen
  // coordinates back to the document's zoomed CSS coordinate space.
  const computed = String(getComputedStyle(document.body).zoom || '').trim();
  const inline = String(document.body.style.zoom || '').trim();
  const raw = computed && computed !== 'normal' ? computed : (inline || '1');
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  if (raw.endsWith('%') || parsed > 4) return parsed / 100;
  return parsed;
}
function placeWelcomeTour() {
  if (!state.welcomeGuideActive) return;
  const step = WELCOME_TOUR_STEPS[state.welcomeGuideIndex];
  const target = tourTarget(step);
  const spotlight = $('#welcome-tour-spotlight');
  const dialog = $('#welcome-tour-dialog');
  if (!spotlight || !dialog) return;

  const zoom = welcomeTourZoom();
  const viewportWidth = Math.max(240, document.documentElement.clientWidth || window.innerWidth);
  const viewportHeight = Math.max(220, document.documentElement.clientHeight || window.innerHeight);
  const margin = Math.min(22, Math.max(10, viewportWidth * 0.025));
  const gap = 18;
  const popupVisualWidth = Math.max(200, Math.min(370, viewportWidth - margin * 2));

  dialog.style.position = 'fixed';
  dialog.style.width = `${popupVisualWidth / zoom}px`;
  dialog.style.maxWidth = `${popupVisualWidth / zoom}px`;
  dialog.style.maxHeight = `${Math.max(160, viewportHeight - margin * 2) / zoom}px`;
  dialog.style.boxSizing = 'border-box';
  dialog.style.transform = 'none';
  dialog.style.right = 'auto';
  dialog.style.bottom = 'auto';

  const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));
  const setDialogPosition = (left, top) => {
    const popupHeight = dialog.getBoundingClientRect().height;
    const maxLeft = viewportWidth - popupVisualWidth - margin;
    const maxTop = viewportHeight - popupHeight - margin;
    dialog.style.left = `${clamp(left, margin, maxLeft) / zoom}px`;
    dialog.style.top = `${clamp(top, margin, maxTop) / zoom}px`;
  };

  if (!target || !target.getClientRects().length) {
    spotlight.classList.add('hidden');
    const popupHeight = dialog.getBoundingClientRect().height;
    setDialogPosition((viewportWidth - popupVisualWidth) / 2, (viewportHeight - popupHeight) / 2);
    return;
  }

  const rect = target.getBoundingClientRect();
  const pad = 7;
  const spotLeft = clamp(rect.left - pad, 6, viewportWidth - 6);
  const spotTop = clamp(rect.top - pad, 6, viewportHeight - 6);
  const spotRight = clamp(rect.right + pad, 6, viewportWidth - 6);
  const spotBottom = clamp(rect.bottom + pad, 6, viewportHeight - 6);
  spotlight.classList.remove('hidden');
  spotlight.style.left = `${spotLeft / zoom}px`;
  spotlight.style.top = `${spotTop / zoom}px`;
  spotlight.style.width = `${Math.max(0, spotRight - spotLeft) / zoom}px`;
  spotlight.style.height = `${Math.max(0, spotBottom - spotTop) / zoom}px`;

  // After sizing, getBoundingClientRect reports the popup's actual on-screen
  // height, so the remaining calculations are all in viewport pixels.
  const popupHeight = dialog.getBoundingClientRect().height;
  const rightSpace = viewportWidth - rect.right - margin;
  const leftSpace = rect.left - margin;
  let left;
  let top;

  if (rect.width >= popupVisualWidth * 1.25) {
    // Broad rows should not push the guide beyond the right edge. Anchor the
    // dialog centrally and place it in whichever vertical gap fits best.
    left = (viewportWidth - popupVisualWidth) / 2;
    const below = viewportHeight - rect.bottom - margin;
    const above = rect.top - margin;
    if (below >= popupHeight + gap) top = rect.bottom + gap;
    else if (above >= popupHeight + gap) top = rect.top - popupHeight - gap;
    // Neither gap fits: use the roomier side so the dialog covers as little of the target as possible.
    else top = below >= above ? viewportHeight - popupHeight - margin : margin;
  } else if (rightSpace >= popupVisualWidth + gap) {
    left = rect.right + gap;
    top = rect.top;
  } else if (leftSpace >= popupVisualWidth + gap) {
    left = rect.left - popupVisualWidth - gap;
    top = rect.top;
  } else {
    left = (viewportWidth - popupVisualWidth) / 2;
    const below = viewportHeight - rect.bottom - margin;
    const above = rect.top - margin;
    if (below >= popupHeight + gap) top = rect.bottom + gap;
    else if (above >= popupHeight + gap) top = rect.top - popupHeight - gap;
    // Neither gap fits: use the roomier side so the dialog covers as little of the target as possible.
    else top = below >= above ? viewportHeight - popupHeight - margin : margin;
  }
  setDialogPosition(left, top);
}
function scrollTourTargetIntoView(target) {
  const view = target.closest('.view.active');
  if (!view) { target.scrollIntoView({ block: 'center', inline: 'nearest' }); return; }
  const zoom = welcomeTourZoom();
  const targetRect = target.getBoundingClientRect();
  const viewRect = view.getBoundingClientRect();
  const targetTopInView = (targetRect.top - viewRect.top) / zoom;
  const targetHeight = targetRect.height / zoom;
  const visibleHeight = view.clientHeight;
  // Tall targets go near the top so the tour dialog still fits beneath them; small ones are centred.
  const nextTop = view.scrollTop + targetTopInView - (targetHeight > visibleHeight * 0.3 ? 24 : (visibleHeight - targetHeight) / 2);
  view.scrollTop = Math.max(0, Math.min(nextTop, view.scrollHeight - visibleHeight));
}
function showWelcomeTourStep() {
  const step = WELCOME_TOUR_STEPS[state.welcomeGuideIndex];
  if (!step) return finishWelcomeTour();
  commitView(step.view);
  if (step.category && state.category !== step.category) selectCategory(step.category);
  if (step.tuneupTab) setTuneupTab(step.tuneupTab);
  if (step.openPlan && state.planClosed) setPlanClosed(false);
  $('#welcome-tour-count').textContent = `QUICK TOUR · ${state.welcomeGuideIndex + 1} OF ${WELCOME_TOUR_STEPS.length}`;
  $('#welcome-tour-progress-fill').style.width = `${((state.welcomeGuideIndex + 1) / WELCOME_TOUR_STEPS.length) * 100}%`;
  $('#welcome-tour-icon').textContent = step.icon;
  $('#welcome-tour-kicker').textContent = step.kicker;
  $('#welcome-tour-title').textContent = step.title;
  $('#welcome-tour-body').textContent = typeof step.body === 'function' ? step.body() : step.body;
  $('#welcome-tour-next').textContent = state.welcomeGuideIndex === WELCOME_TOUR_STEPS.length - 1 ? 'Finish ✓' : 'Next →';
  $('#welcome-tour-back').classList.toggle('hidden', state.welcomeGuideIndex === 0);
  $('#welcome-tour-back').disabled = state.welcomeGuideIndex === 0;
  const target = tourTarget(step);
  if (target) scrollTourTargetIntoView(target);
  window.requestAnimationFrame(() => { placeWelcomeTour(); $('#welcome-tour-next').focus(); });
}
let WELCOME_TOUR_STEPS = ALL_WELCOME_TOUR_STEPS;
function startWelcomeTour() {
  const simple = isSimpleMode();
  WELCOME_TOUR_STEPS = ALL_WELCOME_TOUR_STEPS.filter((step) => (simple ? !step.advanced : !step.simple));
  if (state.view === 'settings' && appearanceIsDirty()) {
    state.pendingWelcomeGuideStart = true;
    setView('apps');
    return;
  }
  state.welcomeGuideIndex = 0;
  state.welcomeGuideActive = true;
  $('#welcome-tour-backdrop').classList.remove('hidden');
  showWelcomeTourStep();
}
async function finishWelcomeTour() {
  state.welcomeGuideActive = false;
  $('#welcome-tour-backdrop').classList.add('hidden');
  $('#welcome-tour-spotlight').classList.add('hidden');
  commitView('apps');
  $('#view-apps').scrollTop = 0;
  try {
    const result = await api.completeWelcomeGuide();
    if (result?.ok) state.settings.welcomeGuideCompleted = true;
    else notify(result?.message || 'Could not save the guide completion status.', 'warning');
  } catch (error) { notify(`Could not save guide completion: ${error.message}`, 'warning'); }
}
function skipWelcomeTour() { finishWelcomeTour(); }
function advanceWelcomeTour(direction) {
  if (!state.welcomeGuideActive) return;
  const next = state.welcomeGuideIndex + direction;
  if (next < 0) return;
  if (next >= WELCOME_TOUR_STEPS.length) { finishWelcomeTour(); return; }
  state.welcomeGuideIndex = next;
  showWelcomeTourStep();
}
