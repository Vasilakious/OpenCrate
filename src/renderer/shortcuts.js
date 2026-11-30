'use strict';
// Rebindable keyboard shortcuts.
// ---- Keyboard shortcuts (1.5.4) — rebindable in Settings → Interface. ----
const SHORTCUT_DEFS = [
  { id: 'search', label: 'Search', defaultCombo: 'Ctrl+F' },
  { id: 'rescan', label: 'Rescan installed apps and updates', defaultCombo: 'Ctrl+R' },
  { id: 'explore', label: 'Go to Explore tools', defaultCombo: 'Ctrl+1' },
  { id: 'migrate', label: L('Go to Migrating to Linux', 'Go to Migrating from Windows'), defaultCombo: 'Ctrl+M' },
  { id: 'tuneup', label: L('Go to Windows tune-up', 'Go to Linux tune-up'), defaultCombo: 'Ctrl+2' },
  { id: 'library', label: 'Go to Free & open library', defaultCombo: 'Ctrl+3' },
  { id: 'guides', label: 'Go to Guides & learn', defaultCombo: 'Ctrl+4' },
  { id: 'settings', label: 'Open Settings', defaultCombo: 'Ctrl+Comma' },
  { id: 'plan', label: 'Show or hide the installation plan', defaultCombo: 'Ctrl+B' },
  { id: 'install', label: 'Choose install options for the plan', defaultCombo: 'Ctrl+Enter' },
];
let shortcutOverrides = {}; let shortcutCapture = null;
function shortcutFor(id) { return Object.prototype.hasOwnProperty.call(shortcutOverrides, id) ? shortcutOverrides[id] : (SHORTCUT_DEFS.find((d) => d.id === id)?.defaultCombo || ''); }
const KEY_NAMES = { ',': 'Comma', '.': 'Period', '/': 'Slash', Enter: 'Enter', ' ': 'Space' };
function comboFromEvent(event) {
  let key = event.key;
  if (/^F([1-9]|1[0-2])$/.test(key)) { /* function key */ }
  else if (KEY_NAMES[key]) key = KEY_NAMES[key];
  else if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (event.code === 'Comma' || event.code === 'Period' || event.code === 'Slash') key = event.code;
  else return null;
  return `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
}
function comboLabel(combo) { return combo ? combo.replace(/Comma/g, ',').replace(/Period/g, '.').replace(/Slash/g, '/').split('+').join(' ') : 'Off'; }
function comboIsSafe(combo) { return /^(Ctrl|Alt)\+/.test(combo) || /(^|\+)F([1-9]|1[0-2])$/.test(combo); }
function applyShortcutSettings(overrides) {
  shortcutOverrides = overrides && typeof overrides === 'object' ? { ...overrides } : {};
  const kbd = $('#search-kbd'); if (kbd) { const c = shortcutFor('search'); kbd.textContent = comboLabel(c); kbd.classList.toggle('hidden', !c); }
  renderShortcutList();
}
function renderShortcutList() {
  const host = $('#shortcut-list'); if (!host) return;
  host.innerHTML = SHORTCUT_DEFS.map((d) => {
    const capturing = shortcutCapture === d.id; const combo = shortcutFor(d.id);
    return `<div class="shortcut-row"><span>${escapeHtml(d.label)}</span><button type="button" class="shortcut-key${capturing ? ' capturing' : ''}${combo ? '' : ' unbound'}" data-shortcut-action="${d.id}" aria-label="${escapeHtml(`Change shortcut for ${d.label}`)}">${capturing ? 'Press keys…' : `<kbd>${escapeHtml(comboLabel(combo))}</kbd>`}</button></div>`;
  }).join('');
  if (shortcutCapture) host.querySelector(`[data-shortcut-action="${shortcutCapture}"]`)?.focus();
}
function beginShortcutCapture(id) { shortcutCapture = shortcutCapture === id ? null : id; renderShortcutList(); }
async function saveShortcuts(overrides) {
  const previous = shortcutOverrides;
  applyShortcutSettings(overrides);
  try {
    const r = await api.setShortcuts({ shortcuts: overrides });
    if (!r?.ok) throw new Error(r?.message || 'Could not save the shortcut.');
    state.settings.shortcuts = r.shortcuts; applyShortcutSettings(r.shortcuts);
  } catch (error) { applyShortcutSettings(previous); notify(error.message, 'error'); }
}
function captureShortcutKey(event) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return true;
  event.preventDefault(); event.stopPropagation();
  const id = shortcutCapture;
  if (event.key === 'Escape') { shortcutCapture = null; renderShortcutList(); return true; }
  if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.altKey) { shortcutCapture = null; saveShortcuts({ ...shortcutOverrides, [id]: '' }); return true; }
  const combo = comboFromEvent(event);
  if (!combo || !comboIsSafe(combo)) { notify('Use Ctrl or Alt with a letter, number or key, or a function key (F1–F12).', 'warning'); return true; }
  const clash = SHORTCUT_DEFS.find((d) => d.id !== id && shortcutFor(d.id) === combo);
  if (clash) { notify(`${comboLabel(combo)} is already used for “${clash.label}”.`, 'warning'); return true; }
  shortcutCapture = null; saveShortcuts({ ...shortcutOverrides, [id]: combo });
  return true;
}
function runShortcut(id) {
  switch (id) {
    case 'search': { const moved = setView('apps'); if (moved !== false) { const input = $('#search-input'); input.focus(); input.select(); } break; }
    case 'rescan': {
      if (!state.systemStatus?.winget) { notify(L('WinGet is needed to scan installed apps.', 'This system is not supported for scanning installed apps yet.'), 'warning'); break; }
      if (setView('apps') === false) break;
      if (state.category !== 'installed') selectCategory('installed');
      notify('Rescanning installed apps and updates…', 'info');
      scanInstalled({ force: true }).then(() => (state.updatesChecked ? scanUpdates({ quiet: true }) : null)).catch(() => {});
      break;
    }
    case 'explore': setView('apps'); break;
    case 'migrate': setView('migrate'); break;
    case 'tuneup': setView('debloat'); break;
    case 'library': setView('resources'); break;
    case 'guides': setView('guides'); break;
    case 'settings': setView('settings'); break;
    case 'plan': if (state.view !== 'apps') { if (setView('apps') !== false) setPlanClosed(false); } else setPlanClosed(!state.planClosed); break;
    case 'install': if (!$('#install-selected').disabled) $('#install-selected').click(); break;
    default: break;
  }
}
// Returns true when the key press was a shortcut (or a capture) and has been handled.
function handleShortcutKey(event) {
  if (shortcutCapture) return captureShortcutKey(event);
  if (state.welcomeGuideActive) return false;
  if (!$('#modal-backdrop').classList.contains('hidden') || !$('#install-config-backdrop').classList.contains('hidden')) return false;
  const combo = comboFromEvent(event); if (!combo) return false;
  const def = SHORTCUT_DEFS.find((d) => shortcutFor(d.id) === combo); if (!def) return false;
  event.preventDefault(); runShortcut(def.id); return true;
}
