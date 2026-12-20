const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const { randomUUID } = require('node:crypto');
const IS_LINUX = process.platform === 'linux';
// Linux (1.6.0) has its own catalogue: Flatpak/distribution packages, Linux alternatives and distributions.
const catalog = IS_LINUX ? require('./catalog-linux.json') : require('./catalog.json');

const SHORTCUT_ACTIONS = ['search', 'rescan', 'explore', 'migrate', 'tuneup', 'library', 'guides', 'settings', 'plan', 'install'];
const SHORTCUT_PATTERN = /^(?:(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Comma|Period|Slash|Enter|Space)|)$/;
// Bundled inside src/ so it is present in the packaged app (electron-builder only packages src/** —
// the old ../assets path did not exist in installed builds, so the window had no icon of its own).
const APP_ICON_PATH = path.join(__dirname, 'assets', process.platform === 'win32' ? 'opencrate.ico' : 'opencrate.png');
const TRAY_ICON_PATH = path.join(__dirname, 'assets', process.platform === 'win32' ? 'opencrate.ico' : 'opencrate-tray.png');
let mainWindow;
let storePath;
let store;
let lastKnownPackageIds = new Set();
// Registry uninstallers are populated by each installed-app scan and re-verified before launch.
let lastKnownRegistryEntries = new Map();
// Only folders created through the install-plan dialog in this running session may be renamed.
const createdInstallFolders = new Set();
let storeLoadIssue = null;
// Incremented whenever an installer, updater, repair or uninstaller finishes,
// so inventory scans started earlier are not reused afterwards.
let inventoryGeneration = 0;

const OPENCRATE_GITHUB = Object.freeze({ owner: 'Vasilakious', repo: 'OpenCrate' });
const OPENCRATE_REPOSITORY_URL = 'https://github.com/Vasilakious/OpenCrate';
const OPENCRATE_DISCORD_INVITE = 'https://discord.gg/N3aQmxWYVr';
const OPENCRATE_DISCORD_CODE = 'N3aQmxWYVr';

const DATA_LOCATION_CONFIG = path.join(app.getPath('appData'), 'OpenCrate-data-location.json');
let dataLocationStartupIssue = null;
let dataLocationBackupPaths = [];
function applyConfiguredUserDataPath() {
  try {
    if (!fs.existsSync(DATA_LOCATION_CONFIG)) return;
    const config = JSON.parse(fs.readFileSync(DATA_LOCATION_CONFIG, 'utf8'));
    const target = typeof config.path === 'string' && path.isAbsolute(config.path) ? path.resolve(config.path) : null;
    if (!target || path.resolve(target) === path.parse(target).root || path.resolve(target).toLowerCase() === path.resolve(app.getPath('appData')).toLowerCase()) {
      throw new Error('Saved OpenCrate data location is invalid. The default location will be used.');
    }
    const marker = path.join(target, '.opencrate-data-root');
    dataLocationBackupPaths = Array.isArray(config.backupPaths) ? config.backupPaths.filter((value) => typeof value === 'string' && path.isAbsolute(value)).map((value) => path.resolve(value)) : [];
    if (!fs.existsSync(target) || !fs.existsSync(marker) || !fs.readFileSync(marker, 'utf8').startsWith('OpenCrate user data root')) {
      throw new Error('The saved location is missing its OpenCrate ownership marker. The default data folder will be used.');
    }
    app.setPath('userData', target);
  } catch (error) {
    dataLocationStartupIssue = `Could not open the saved data location: ${error.message}. OpenCrate will use its default data folder.`;
    try { fs.renameSync(DATA_LOCATION_CONFIG, `${DATA_LOCATION_CONFIG}.invalid-${Date.now()}.bak`); } catch { /* retain default path */ }
  }
}
applyConfiguredUserDataPath();

// Only one OpenCrate instance may own the data store and WinGet queue. Without
// this, a manual launch plus the Windows-startup launch could both write
// opencrate-data.json (lost history) and start competing installers.
// Command-line mode (1.6.3): `opencrate install vlc` etc. runs without a window and without
// taking the single-instance lock, so it also works while the window is open.
const { parseCliArgs, createCli } = require('./main/cli');
const cliRequest = parseCliArgs(process.argv, app.isPackaged);
if (cliRequest && IS_LINUX && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) app.commandLine.appendSwitch('ozone-platform', 'headless');
const hasSingleInstanceLock = cliRequest ? true : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else if (!cliRequest) {
  // A second start brings the window forward; an opencrate:// collection link is passed on.
  app.on('second-instance', (_event, argv) => { showMainWindow(); try { ctx.handleProtocolArgs?.(argv); } catch { /* not a link */ } try { ctx.handleShellArgs?.(argv); } catch { /* not a request */ } });
}

function defaultStore() {
  return {
    schemaVersion: 4,
    preferences: {
      startupUpdateCheckEnabled: false,
      launchAtLogin: false,
      acceptUpdateRestartRisk: false,
      welcomeGuideCompleted: false,
      // Activity console shown during installs, updates and Windows tune-up.
      consoleEnabled: true,
      consoleMinimized: false,
      // Windows notification and chime when a queue of installs or updates finishes.
      notifyOnComplete: true,
      chimeOnComplete: true,
      // Small pop-up messages in the bottom-right corner ("… added to your plan").
      toastsEnabled: true,
      // Interface level chosen on first start: 'basic' (simplified) or 'advanced'. null = not chosen yet.
      experienceLevel: null,
      // Show Chocolatey community download counts on app cards.
      showDownloadCounts: true,
      // Monkey mode: explain complicated things like you're five (Settings only).
      monkeyMode: false,
      // OpenCrate self-updates: 'auto' (download + install), 'notify' (ask), 'off' (only when I check).
      appUpdates: 'notify',
      // What the window's X does: 'quit' (default) or 'tray' (keep running in the hidden-icons area).
      closeAction: 'quit',
      // When automatic cleanup is due: 'ask' (remind me and open OpenCrate) or 'auto' (clean silently).
      autoCleanupConfirm: 'ask',
      autoCleanupSnoozeUntil: null,
      startHiddenInTray: true,
      trayHintShown: false,
      includeBetaUpdates: false,
      lastAppUpdateCheckAt: null,
      // Custom keyboard shortcuts: { actionId: 'Ctrl+F' }; missing ids use the defaults.
      shortcuts: {},
      // Periodic cleanup of safe temp/cache locations: 'off' | 'weekly' | 'monthly'.
      autoCleanup: 'off',
      lastAutoCleanupAt: null,
      // Signed catalogue updates: new apps without waiting for an OpenCrate release.
      catalogUpdates: true,
      appearance: { theme: 'dark', uiScale: 110, textSize: 'normal', density: 'comfortable', language: 'en', layout: 'dock' },
    },
    historyGroups: [],
    debloatState: {},
    versionHistory: {},
    pendingAppUpdate: null,
    autoUpdateGroups: [],
    downloadStats: { fetchedAt: null, counts: {} }
  };
}

function loadStore() {
  try {
    let raw;
    if (fs.existsSync(storePath)) raw = fs.readFileSync(storePath, 'utf8');
    else {
      const preservedPath = path.join(path.dirname(storePath), 'opencrate-settings-preserved.json');
      if (fs.existsSync(preservedPath)) raw = JSON.stringify({ preferences: JSON.parse(fs.readFileSync(preservedPath, 'utf8')).preferences || {} });
      else raw = JSON.stringify(defaultStore());
    }
    const loaded = JSON.parse(raw);
    if (!isPlainObject(loaded)) throw new Error('The OpenCrate data file does not contain a settings object.');
    store = { ...defaultStore(), ...loaded };
    const defaults = defaultStore();
    const loadedPreferences = isPlainObject(loaded.preferences) ? loaded.preferences : {};
    store.preferences = { ...defaults.preferences, ...loadedPreferences };
    // Beta endpoint and community invite are fixed by the application; remove legacy editable copies.
    delete store.preferences.githubRepoUrl;
    delete store.preferences.communityInviteUrl;
    store.preferences.appearance = { ...defaults.preferences.appearance, ...(isPlainObject(loadedPreferences.appearance) ? loadedPreferences.appearance : {}) };
    if (!['off', 'weekly', 'monthly'].includes(store.preferences.autoCleanup)) store.preferences.autoCleanup = 'off';
    store.preferences.shortcuts = sanitizeShortcuts(store.preferences.shortcuts);
    if (!['basic', 'advanced'].includes(store.preferences.experienceLevel)) {
      // People upgrading from an earlier version already know the full interface.
      store.preferences.experienceLevel = store.preferences.welcomeGuideCompleted ? 'advanced' : null;
    }
    store.preferences.showDownloadCounts = store.preferences.showDownloadCounts !== false;
    store.preferences.monkeyMode = store.preferences.monkeyMode === true;
    if (!['auto', 'notify', 'off'].includes(store.preferences.appUpdates)) store.preferences.appUpdates = 'notify';
    store.preferences.includeBetaUpdates = store.preferences.includeBetaUpdates === true;
    store.preferences.catalogUpdates = store.preferences.catalogUpdates !== false;
    store.catalogUpdate = isPlainObject(loaded.catalogUpdate) ? loaded.catalogUpdate : {};
    if (!isPlainObject(store.pendingAppUpdate)) store.pendingAppUpdate = null;
    if (!isPlainObject(store.lastUpdateIssue)) store.lastUpdateIssue = null;
    store.recentUninstalls = (Array.isArray(loaded.recentUninstalls) ? loaded.recentUninstalls : []).filter((x) => isPlainObject(x) && typeof x.packageId === 'string').slice(0, 25);
    store.brokenIgnored = (Array.isArray(loaded.brokenIgnored) ? loaded.brokenIgnored : []).filter((x) => isPlainObject(x) && typeof x.path === 'string' && x.path.length < 400).map((x) => ({ path: x.path, name: String(x.name || '').slice(0, 160), at: String(x.at || '') })).slice(0, 300);
    store.forceRemoved = (Array.isArray(loaded.forceRemoved) ? loaded.forceRemoved : []).filter((x) => isPlainObject(x) && typeof x.name === 'string').map((x) => ({ key: String(x.key || '').slice(0, 200), name: x.name.slice(0, 160), publisher: String(x.publisher || '').slice(0, 120), at: String(x.at || '') })).slice(0, 100);
    store.browserExtensionAdds = isPlainObject(loaded.browserExtensionAdds) ? Object.fromEntries(Object.entries(loaded.browserExtensionAdds).map(([k, v]) => [k, [...new Set((Array.isArray(v) ? v : []).filter((t) => t === 'chrome' || t === 'edge'))]]).filter(([, v]) => v.length)) : {};
    if (!['quit', 'tray'].includes(store.preferences.closeAction)) store.preferences.closeAction = 'quit';
    if (!['ask', 'auto'].includes(store.preferences.autoCleanupConfirm)) store.preferences.autoCleanupConfirm = 'ask';
    store.preferences.startHiddenInTray = store.preferences.startHiddenInTray !== false;
    store.autoUpdateGroups = Array.isArray(loaded.autoUpdateGroups) ? loaded.autoUpdateGroups.map(sanitizeAutoUpdateGroup).filter(Boolean).slice(0, 30) : [];
    if (!isPlainObject(store.downloadStats)) store.downloadStats = { fetchedAt: null, counts: {} };
    if (typeof store.preferences.lastAutoCleanupAt !== 'string') store.preferences.lastAutoCleanupAt = null;
    store.preferences.ultimatePlanGuids = Array.isArray(store.preferences.ultimatePlanGuids) ? store.preferences.ultimatePlanGuids.filter((g) => /^[0-9a-f-]{36}$/i.test(String(g))) : [];
    // Drop malformed history records instead of failing later inside an install
    // (for example a group without an items array would throw after a successful install).
    store.historyGroups = Array.isArray(loaded.historyGroups)
      ? loaded.historyGroups
        .filter((group) => isPlainObject(group) && typeof group.id === 'string' && group.id)
        .map((group) => ({ ...group, name: String(group.name || 'OpenCrate installs').slice(0, 80), items: Array.isArray(group.items) ? group.items.filter(isPlainObject).slice(0, 500) : [] }))
        .slice(0, 200)
      : [];
    store.debloatState = isPlainObject(loaded.debloatState) ? loaded.debloatState : {};
    store.versionHistory = isPlainObject(loaded.versionHistory) ? loaded.versionHistory : {};
  } catch (error) {
    storeLoadIssue = error;
    store = defaultStore();
    // Keep a copy of an unreadable store immediately. Otherwise the next save
    // (any setting change or install) would silently overwrite the user's history.
    try { if (storePath && fs.existsSync(storePath)) fs.copyFileSync(storePath, `${storePath}.corrupt-${Date.now()}.bak`); } catch { /* best-effort backup */ }
  }
}

function saveStore() {
  const temporary = `${storePath}.tmp`;
  // Flush to disk before the rename so a power loss cannot leave an empty store.
  const descriptor = fs.openSync(temporary, 'w');
  try {
    fs.writeFileSync(descriptor, JSON.stringify(store, null, 2), 'utf8');
    try { fs.fsyncSync(descriptor); } catch { /* some file systems do not support fsync */ }
  } finally { fs.closeSync(descriptor); }
  // Antivirus and indexing services on Windows briefly lock freshly written
  // files; retry transient rename failures before giving up.
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(temporary, storePath); break; }
    catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 5) {
        try { fs.unlinkSync(temporary); } catch { /* temporary file cleanup is best-effort */ }
        throw error;
      }
      sleepSync(40 * (attempt + 1));
    }
  }
  storeLoadIssue = null;
  const preservedPath = path.join(path.dirname(storePath), 'opencrate-settings-preserved.json');
  try { if (fs.existsSync(preservedPath)) fs.unlinkSync(preservedPath); } catch { /* harmless cleanup */ }
}

function notifyRenderer(channel, payload) {
  // Command-line mode: installer and package output goes to the terminal instead.
  if (cliRequest) {
    if (!cliRequest.flags.json && ['installer:log', 'package-action:log'].includes(channel) && typeof payload?.text === 'string') process.stdout.write(payload.text.endsWith('\n') ? payload.text : `${payload.text}\n`);
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 980,
    minWidth: 1100,
    minHeight: 740,
    backgroundColor: '#0b0e14',
    title: 'OpenCrate',
    // Explicit window icon: without it, a source run shows Electron's own (or a blank) taskbar icon.
    ...(fs.existsSync(APP_ICON_PATH) ? { icon: APP_ICON_PATH } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The completion chime may play while the window is in the background.
      autoplayPolicy: 'no-user-gesture-required'
    }
  });

  mainWindow.on('focus', () => { if (!mainWindow.isDestroyed()) mainWindow.flashFrame(false); });
  mainWindow.removeMenu();
  mainWindow.loadFile(INDEX_HTML_PATH);
  // Started by Windows at sign-in while "keep running in the background" is on: stay in the
  // hidden-icons area instead of popping up a window.
  const startHidden = (process.argv.includes('--opencrate-startup-check') || process.argv.includes('--opencrate-login')) && store.preferences.closeAction === 'tray' && store.preferences.startHiddenInTray !== false;
  mainWindow.once('ready-to-show', () => { if (!startHidden) mainWindow.show(); });
  mainWindow.on('close', (event) => {
    if (appIsQuitting || store.preferences.closeAction !== 'tray' || !tray) return;
    event.preventDefault();
    mainWindow.hide();
    if (!store.preferences.trayHintShown) {
      store.preferences.trayHintShown = true; saveStore();
      showTrayHint();
    }
  });
  if (store.preferences.closeAction === 'tray') ensureTray();
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The privileged preload API must only ever be exposed to OpenCrate's own page.
  // Previously any file:// URL was allowed, so a dropped or linked local HTML
  // file could have been loaded into this window with full IPC access.
  const blockForeignNavigation = (event, targetUrl) => {
    if (!isAppPageUrl(targetUrl)) event.preventDefault();
  };
  mainWindow.webContents.on('will-navigate', blockForeignNavigation);
  mainWindow.webContents.on('will-redirect', blockForeignNavigation);
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  // OpenCrate needs no camera, microphone, location, notification or similar
  // permissions; only the sanitized clipboard write used by "Copy checklist".
  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write');
  });
}

const INDEX_HTML_PATH = path.join(__dirname, 'index.html');
// Compare decoded file-system paths rather than URL strings, so folders with
// spaces, brackets or non-Latin characters are matched regardless of how the
// URL was percent-encoded.
function isAppPageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'file:') return false;
    return path.resolve(fileURLToPath(url)).toLowerCase() === path.resolve(INDEX_HTML_PATH).toLowerCase();
  } catch { return false; }
}

// Every IPC handler verifies that the request came from OpenCrate's own page
// in the main window, not from another frame or an unexpected web contents.
function isTrustedIpcSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return false;
  return isAppPageUrl(frame.url);
}
// On Linux the platform-specific requests are answered by linux-backend.js; everything
// platform-neutral (settings, history, updates of OpenCrate itself…) stays here.
let linuxBackendInstance = null;
function linuxBackend() {
  if (!IS_LINUX) return null;
  if (!linuxBackendInstance) {
    linuxBackendInstance = require('./main/platform/linux-backend').createLinuxBackend({
      runProcess, notifyRenderer, catalog, isPlainObject, normalizeOperationId, validGroupId, randomUUID, app, shell,
      DNS_PROVIDERS, EXTENSION_STORE_HOSTS, recordInstallation, saveStore,
      getStore: () => store,
      bumpInventory: () => { inventoryGeneration++; },
      rememberUninstall: (payload) => {
        try {
          const entry = { packageId: String(payload.packageId).slice(0, 160), name: String(payload.displayName || payload.packageId).slice(0, 120), publisher: String(payload.publisher || '').slice(0, 120), catalogId: typeof payload.catalogId === 'string' ? payload.catalogId.slice(0, 80) : null, uninstalledAt: new Date().toISOString() };
          store.recentUninstalls = [entry, ...(store.recentUninstalls || []).filter((x) => x.packageId.toLowerCase() !== entry.packageId.toLowerCase())].slice(0, 25);
          for (const group of store.historyGroups || []) for (const item of group.items || []) if (item.packageId === entry.packageId && item.status !== 'uninstalled') { item.status = 'uninstalled'; item.uninstalledAt = entry.uninstalledAt; }
          saveStore();
        } catch { /* optional */ }
      }
    });
  }
  return linuxBackendInstance;
}
// The same handlers serve the command line (cliInvoke), so it keeps every check the window has.
const ipcRawHandlers = new Map();
function cliInvoke(channel, payload) {
  const linuxImpl = IS_LINUX ? linuxBackend().handlers[channel] : null;
  const handler = linuxImpl || ipcRawHandlers.get(channel);
  if (!handler) return Promise.resolve({ ok: false, message: `Unknown request ${channel}.` });
  return Promise.resolve().then(() => handler({ sender: null, cli: true }, payload));
}
function handleIpc(channel, handler) {
  ipcRawHandlers.set(channel, handler);
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event)) throw new Error('Request refused: it did not come from the OpenCrate interface.');
    const linuxImpl = IS_LINUX ? linuxBackend().handlers[channel] : null;
    return (linuxImpl || handler)(event, ...args);
  });
}
let lastStartApps = { ok: false, items: [] };
// Shows a Windows toast when a queue finishes. The renderer plays its own chime, so the toast is silent.
let lastCompletionNotification = null;

// ---- Background mode: tray icon and close-button behaviour (1.5.6) ----
let tray = null;
let appIsQuitting = false;
let autoUpdateRun = null;
// System tools (system monitor, startup apps, services, repairs). Windows uses windows-system.js;
// on Linux the Linux backend replaces these handlers with linux-system.js.
let windowsToolsInstance = null;
let autoCleanupReminderShown = false;

// ── Feature modules ───────────────────────────────────────────────────────────
// The features live in ./main/*.js. They reach the shared state above through ./main/context:
// constants and functions are copied in once; state that changes is exposed through accessors.
const ctx = require('./main/context');
Object.assign(ctx, { catalog, lastKnownPackageIds, notifyRenderer, handleIpc, saveStore, lastKnownRegistryEntries, IS_LINUX, linuxBackend, createdInstallFolders, OPENCRATE_GITHUB, OPENCRATE_REPOSITORY_URL, defaultStore, DATA_LOCATION_CONFIG, OPENCRATE_DISCORD_INVITE, OPENCRATE_DISCORD_CODE, createWindow, TRAY_ICON_PATH, APP_ICON_PATH, SHORTCUT_PATTERN, SHORTCUT_ACTIONS });
Object.defineProperties(ctx, {
  store: { get: () => store, set: (value) => { store = value; }, enumerable: true },
  inventoryGeneration: { get: () => inventoryGeneration, set: (value) => { inventoryGeneration = value; }, enumerable: true },
  lastStartApps: { get: () => lastStartApps, set: (value) => { lastStartApps = value; }, enumerable: true },
  mainWindow: { get: () => mainWindow, set: (value) => { mainWindow = value; }, enumerable: true },
  windowsToolsInstance: { get: () => windowsToolsInstance, set: (value) => { windowsToolsInstance = value; }, enumerable: true },
  storePath: { get: () => storePath, set: (value) => { storePath = value; }, enumerable: true },
  storeLoadIssue: { get: () => storeLoadIssue, set: (value) => { storeLoadIssue = value; }, enumerable: true },
  dataLocationBackupPaths: { get: () => dataLocationBackupPaths, set: (value) => { dataLocationBackupPaths = value; }, enumerable: true },
  autoUpdateRun: { get: () => autoUpdateRun, set: (value) => { autoUpdateRun = value; }, enumerable: true },
  appIsQuitting: { get: () => appIsQuitting, set: (value) => { appIsQuitting = value; }, enumerable: true },
  tray: { get: () => tray, set: (value) => { tray = value; }, enumerable: true },
  lastCompletionNotification: { get: () => lastCompletionNotification, set: (value) => { lastCompletionNotification = value; }, enumerable: true },
  dataLocationStartupIssue: { get: () => dataLocationStartupIssue, set: (value) => { dataLocationStartupIssue = value; }, enumerable: true },
  autoCleanupReminderShown: { get: () => autoCleanupReminderShown, set: (value) => { autoCleanupReminderShown = value; }, enumerable: true }
});
const { isPlainObject, sleepSync, validGroupId, powershellLiteral, isInsideWindowsDirectory, safeRecoveryInstallLocation } = Object.assign(ctx, require('./main/util'));
const { catalogMatchKey, catalogMatchKeys, buildCatalogNameIndex, catalogIdForInstalled } = Object.assign(ctx, require('./main/matching'));
const { loadCachedCatalog, startCatalogUpdates } = Object.assign(ctx, require('./main/catalog-updates'));
const { runProcess, normalizeOperationId, activeDownloads, rememberCancelledOperation, cancelledOperations, activeProcesses, killProcessTree, cancelOperation } = Object.assign(ctx, require('./main/processes'));
const { registryProviderPath, scriptStub } = Object.assign(ctx, require('./main/scripts'));
const { recordInstallation } = Object.assign(ctx, require('./main/history'));
const { removeStaleTemporaryDownloads } = Object.assign(ctx, require('./main/downloads'));
const { leftoverNameVariants, leftoverPublisherVariants, buildLeftoverScanScript, buildLeftoverRemoveScript } = Object.assign(ctx, require('./main/leftovers'));
const { resolveRegistryUninstaller, msiPackedGuid, nativeRegistryPath, startAppTargetPath, startMenuOnlyEntries, assessRegistryEntryHealth, matchStartApp, buildForceRemoveScript, buildReinstallerScanScript, reinstallerTokens, uninstallQuirkFor, registryEntryProductCode, uninstallAttempts, lastLaunchTargets } = Object.assign(ctx, require('./main/installed-apps'));
const { parseWingetTable, scanWingetShared, scansInFlight } = Object.assign(ctx, require('./main/winget'));
Object.assign(ctx, require('./main/install'));
const { cleanupInstalledUpdate, pickUpdateAsset, expectedUpdateDigest, appInstallKind, publicUpdateState, fetchLatestGitHubRelease, installerCommand, sha256FileSync, launchPendingInstaller, startPendingInstallerNow, evaluateUpdateSignature, signerCommonName } = Object.assign(ctx, require('./main/updater'));
const { UNINSTALL_SCRIPT } = Object.assign(ctx, require('./main/maintenance'));
const { showMainWindow, showTrayHint, ensureTray } = Object.assign(ctx, require('./main/tray'));
Object.assign(ctx, require('./main/power'));
require('./main/crate');
Object.assign(ctx, require('./main/run-journal'));
const { refreshShellUninstall } = Object.assign(ctx, require('./main/shell-uninstall'));
const { sanitizeAutoUpdateGroup, startAutoUpdateScheduler, autoUpdateGroupDue } = Object.assign(ctx, require('./main/auto-update-groups'));
const { parseChocolateyFeed, chocoTitleMatches } = Object.assign(ctx, require('./main/download-stats'));
const { sanitizeShortcuts } = Object.assign(ctx, require('./main/settings'));
const { splitSystemTweak, buildSystemTweakScript, SYSTEM_TWEAKS, systemTweakNeedsAdmin } = Object.assign(ctx, require('./main/tweaks'));
const { maybeRunAutoCleanup, resolveCleanupFolders, buildCleanupPowerShell, cleanupTargetById, CLEANUP_TARGETS, autoCleanupDue } = Object.assign(ctx, require('./main/cleanup'));
const { DNS_PROVIDERS, PREFERENCE_TOGGLES, evaluatePreferenceState, buildWriteEntriesScript, buildReadValuesScript, parsePowerSchemes } = Object.assign(ctx, require('./main/windows-settings'));
Object.assign(ctx, require('./main/system-tools'));
const { EXTENSION_STORE_HOSTS, detectChromiumBrowsers, browserExtensionEntry } = Object.assign(ctx, require('./main/browser-extensions'));
Object.assign(ctx, require('./main/migration'));
Object.assign(ctx, require('./main/app-care'));
Object.assign(ctx, require('./main/collections'));
const { restoreGamingMode } = Object.assign(ctx, require('./main/gaming-mode'));
const { startAlerts } = Object.assign(ctx, require('./main/alerts'));
const { startBatteryRecording } = Object.assign(ctx, require('./main/battery'));
require('./main/network');


app.on('before-quit', () => {
  appIsQuitting = true;
  // Stop network downloads so their partial temporary files are discarded.
  for (const download of [...activeDownloads.values()]) { try { download.cancel(); } catch { /* already finished */ } }
});

// Windows only shows toast notifications for an app with an AppUserModelID (matches build.appId).
// The Store version already has an app identity from its package; a different id would break its
// taskbar grouping and notifications.
if (process.platform === 'win32' && !require('./main/store-package').isStorePackage()) app.setAppUserModelId('app.opencrate.desktop');

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  const activeDataRoot = app.getPath('userData');
  fs.mkdirSync(activeDataRoot, { recursive: true });
  try { fs.writeFileSync(path.join(activeDataRoot, '.opencrate-data-root'), 'OpenCrate user data root\n', { flag: 'wx' }); } catch { /* marker already exists */ }
  storePath = path.join(activeDataRoot, 'opencrate-data.json');
  loadStore();
  // A newer signed catalogue kept from an earlier check replaces the bundled one before the window opens.
  try { loadCachedCatalog(); } catch { /* the bundled catalogue stays in use */ }
  if (cliRequest) { runCommandLine(); return; }
  // Gaming mode left on by an abrupt exit is switched back off.
  try { restoreGamingMode(); } catch { /* best effort */ }
  try { cleanupInstalledUpdate(); } catch { /* best effort */ }
  createWindow();
  if (IS_LINUX) setTimeout(() => { linuxBackend().ensureShortcuts().catch(() => {}); }, 4000).unref?.();
  setTimeout(removeStaleTemporaryDownloads, 15000).unref?.();
  setTimeout(maybeRunAutoCleanup, 30000).unref?.();
  // Re-check hourly too, so a reminder also appears while OpenCrate keeps running in the background.
  setInterval(maybeRunAutoCleanup, 60 * 60 * 1000).unref?.();
  startAutoUpdateScheduler();
  startCatalogUpdates();
  startAlerts();
  startBatteryRecording();
  // opencrate:// collection links (also when OpenCrate was started by one).
  // The Store version declares opencrate:// in its package manifest instead.
  if (app.isPackaged && !require('./main/store-package').isStorePackage()) { try { app.setAsDefaultProtocolClient('opencrate'); } catch { /* not supported here */ } }
  try { ctx.handleProtocolArgs?.(process.argv); } catch { /* no link */ }
  try { ctx.handleShellArgs?.(process.argv); } catch { /* no request */ }
  setTimeout(() => { refreshShellUninstall().catch(() => {}); }, 20000).unref?.();
}).catch((error) => {
  dialog.showErrorBox('OpenCrate could not start', `OpenCrate could not prepare its data folder:\n\n${error?.message || error}`);
  app.quit();
});
async function runCommandLine() {
  const cli = createCli({ invoke: cliInvoke, catalog, store: () => store, appVersion: app.getVersion(), collections: ctx });
  let code = 1;
  try { code = await cli(cliRequest); } catch (error) { process.stderr.write(`opencrate: ${error.message}\n`); }
  // opencrate.cmd on Windows reads the exit code from this file (GUI programs cannot return one to cmd directly through a pipe).
  if (process.env.OPENCRATE_CLI_EXIT) { try { fs.writeFileSync(process.env.OPENCRATE_CLI_EXIT, String(code)); } catch { /* ignore */ } }
  app.exit(code);
}
// Gaming mode never outlives OpenCrate: the previous power plan and notifications come back.
app.on('will-quit', () => { try { restoreGamingMode(); } catch { /* best effort */ } });
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
