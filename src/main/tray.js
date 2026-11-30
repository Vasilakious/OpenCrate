'use strict';
// System tray icon and close-to-tray behaviour.
const { Menu, app, nativeImage, Tray } = require('electron');
const ctx = require('./context');
const { createWindow, TRAY_ICON_PATH, handleIpc, saveStore } = ctx;
const { isPlainObject } = require('./util');

function showMainWindow() {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) { createWindow(); return; }
  if (ctx.mainWindow.isMinimized()) ctx.mainWindow.restore();
  ctx.mainWindow.show(); ctx.mainWindow.focus();
}
function trayMenu() {
  const running = ctx.autoUpdateRun !== null;
  return Menu.buildFromTemplate([
    { label: 'Open OpenCrate', click: showMainWindow },
    { type: 'separator' },
    { label: 'Gaming mode', type: 'checkbox', checked: Boolean(ctx.gamingModeActive), click: () => { ctx.setGamingMode?.(!ctx.gamingModeActive).catch(() => {}); } },
    { label: running ? 'Auto-updating apps…' : 'Run auto-update groups now', enabled: !running && ctx.store.autoUpdateGroups.some((g) => g.enabled && g.packages.length), click: () => { ctx.runDueAutoUpdateGroups({ force: true }).catch(() => {}); } },
    { type: 'separator' },
    { label: 'Quit OpenCrate', click: () => { ctx.appIsQuitting = true; app.quit(); } }
  ]);
}
function ensureTray() {
  if (ctx.tray || !app.isReady()) return ctx.tray;
  try {
    const image = nativeImage.createFromPath(TRAY_ICON_PATH);
    ctx.tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
    ctx.tray.setToolTip('OpenCrate');
    ctx.tray.setContextMenu(trayMenu());
    ctx.tray.on('click', showMainWindow);
    ctx.tray.on('double-click', showMainWindow);
  } catch { ctx.tray = null; }
  return ctx.tray;
}
function refreshTrayMenu() { if (ctx.tray) { try { ctx.tray.setContextMenu(trayMenu()); } catch { /* tray gone */ } } }
function destroyTray() { if (ctx.tray) { try { ctx.tray.destroy(); } catch { /* already gone */ } ctx.tray = null; } }
function showTrayHint() {
  if (!ctx.tray) return;
  try {
    if (process.platform === 'win32' && typeof ctx.tray.displayBalloon === 'function') {
      ctx.tray.displayBalloon({ iconType: 'info', title: 'OpenCrate is still running', content: 'It keeps working in the hidden icons area. Right-click the icon to open or quit OpenCrate.' });
    }
  } catch { /* balloons are optional */ }
}
handleIpc('settings:set-window-behavior', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (['quit', 'tray'].includes(options.closeAction)) ctx.store.preferences.closeAction = options.closeAction;
  if (typeof options.startHiddenInTray === 'boolean') ctx.store.preferences.startHiddenInTray = options.startHiddenInTray;
  saveStore();
  if (ctx.store.preferences.closeAction === 'tray') ensureTray(); else destroyTray();
  return { ok: true, closeAction: ctx.store.preferences.closeAction, startHiddenInTray: ctx.store.preferences.startHiddenInTray, trayActive: Boolean(ctx.tray) };
});

module.exports = { showMainWindow, ensureTray, refreshTrayMenu, showTrayHint };
