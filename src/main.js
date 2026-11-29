const { app, BrowserWindow, ipcMain, shell, dialog, Notification, Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const { spawn } = require('node:child_process');
const https = require('node:https');
const { randomUUID, createHash } = require('node:crypto');
const vm = require('node:vm');
const os = require('node:os');
const { clipboard } = require('electron');
const openpgp = require('openpgp');
const IS_LINUX = process.platform === 'linux';
// Linux (1.6.0) has its own catalogue: Flatpak/distribution packages, Linux alternatives and distributions.
const catalog = IS_LINUX ? require('./catalog-linux.json') : require('./catalog.json');

const SHORTCUT_ACTIONS = ['search', 'rescan', 'explore', 'tuneup', 'library', 'guides', 'settings', 'plan', 'install'];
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
const activeProcesses = new Map();
// Incremented whenever an installer, updater, repair or uninstaller finishes,
// so inventory scans started earlier are not reused afterwards.
let inventoryGeneration = 0;
function changesInstalledSoftware(command, args) {
  const name = path.basename(String(command || '')).toLowerCase();
  if (name === 'winget.exe') return ['install', 'uninstall', 'upgrade', 'repair'].includes(String(args?.[0] || '').toLowerCase());
  if (process.platform === 'linux') {
    // Linux: only installs, removals and updates change the inventory; queries do not.
    if (name === 'flatpak') return ['install', 'uninstall', 'update'].includes(String(args?.[0] || ''));
    return name === 'pkexec';
  }
  return !['powershell.exe', 'taskkill.exe'].includes(name);
}
const activeDownloads = new Map();
const cancelledOperations = new Set();
// Upper bound for remembered cancellations. Entries are normally removed by
// process:finish, but a renderer reload or an unknown ID must not grow the set forever.
const MAX_CANCELLED_OPERATIONS = 200;
const OPERATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
function normalizeOperationId(value) {
  return typeof value === 'string' && OPERATION_ID_PATTERN.test(value) ? value : null;
}
function rememberCancelledOperation(operationId) {
  cancelledOperations.delete(operationId);
  cancelledOperations.add(operationId);
  while (cancelledOperations.size > MAX_CANCELLED_OPERATIONS) {
    const oldest = cancelledOperations.values().next().value;
    if (oldest === undefined || activeProcesses.has(oldest) || activeDownloads.has(oldest)) break;
    cancelledOperations.delete(oldest);
  }
}
// Kills a process tree. The taskkill helper gets its own error listener: an
// unhandled 'error' event on a ChildProcess would crash the main process.
function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => { try { child.kill(); } catch { /* already exited */ } });
      killer.unref();
    } catch { try { child.kill(); } catch { /* already exited */ } }
  } else {
    try { child.kill('SIGTERM'); } catch { /* process already exited */ }
  }
}
const QBITTORRENT_VERIFIED_SOURCEFORGE = Object.freeze({
  version: '5.3.1',
  url: 'https://sourceforge.net/projects/qbittorrent/files/qbittorrent-win32/qbittorrent-5.3.1/qbittorrent_5.3.1_x64_setup.exe/download',
  sha256: '836D0F415FDF195CB861A3BC88AC603D2BF4480F78A334D512AD0E458E7C8DB5',
  signatureUrl: 'https://sourceforge.net/projects/qbittorrent/files/qbittorrent-win32/qbittorrent-5.3.1/qbittorrent_5.3.1_x64_setup.exe.asc/download',
  signatureSha256: 'E745B7BF65EEBE8BA9F981CB07B654B19BFFE6C18C3DCBC7113590C0B6E12DA0',
  publicKeyUrl: 'https://raw.githubusercontent.com/qbittorrent/qBittorrent/master/5B7CC9A2.asc',
  signingFingerprint: 'D8F3DA77AAC6741053599C136E4A2D025B7CC9A2'
});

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
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());
}


const DEBLOAT_REGISTRY = {
  'consumer-suggestions': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SystemPaneSuggestionsEnabled', value: 0 },
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338388Enabled', value: 0 },
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338389Enabled', value: 0 },
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-353694Enabled', value: 0 },
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-353696Enabled', value: 0 }
  ],
  'tailored-experiences': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy', name: 'TailoredExperiencesWithDiagnosticDataEnabled', value: 0 }
  ],
  'advertising-id': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo', name: 'Enabled', value: 0 }
  ],
  'game-dvr': [
    { path: 'HKCU:\\System\\GameConfigStore', name: 'GameDVR_Enabled', value: 0 },
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', name: 'AppCaptureEnabled', value: 0 }
  ],
  'widgets-button': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarDa', value: 0 }
  ],
  'search-highlights': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\SearchSettings', name: 'IsDynamicSearchBoxEnabled', value: 0 }
  ],
  'show-file-extensions': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'HideFileExt', value: 0 }
  ],
  'transparency-effects': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', name: 'EnableTransparency', value: 0 }
  ],
  'spotlight-content': [
    { path: 'HKCU:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableWindowsSpotlightFeatures', value: 1 }
  ],
  'settings-suggestions': [
    { path: 'HKCU:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableWindowsSpotlightOnSettings', value: 1 }
  ],
  'welcome-promotions': [
    { path: 'HKCU:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableWindowsSpotlightWindowsWelcomeExperience', value: 1 }
  ],
  'third-party-suggestions': [
    { path: 'HKCU:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableThirdPartySuggestions', value: 1 }
  ],
  'explorer-search-suggestions': [
    { path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer', name: 'DisableSearchBoxSuggestions', value: 1 }
  ],
  'explorer-recent-files': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowRecent', value: 0 },
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowFrequent', value: 0 }
  ],
  'explorer-sync-notifications': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowSyncProviderNotifications', value: 0 }
  ],
  'task-view-button': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowTaskViewButton', value: 0 }
  ],
  'legacy-chat-button': [
    { path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarMn', value: 0 }
  ]
};

const DEBLOAT_APPX = {
  'remove-bing-news': 'Microsoft.BingNews',
  'remove-bing-weather': 'Microsoft.BingWeather',
  'remove-gethelp': 'Microsoft.GetHelp',
  'remove-getstarted': 'Microsoft.Getstarted',
  'remove-solitaire': 'Microsoft.MicrosoftSolitaireCollection',
  'remove-clipchamp': 'Clipchamp.Clipchamp',
  'remove-feedbackhub': 'Microsoft.WindowsFeedbackHub',
  'remove-phone-link': 'Microsoft.YourPhone',
  'remove-windows-maps': 'Microsoft.WindowsMaps',
  'remove-microsoft-365-app': 'Microsoft.MicrosoftOfficeHub',
  'remove-mixed-reality-portal': 'Microsoft.MixedReality.Portal',
  'remove-copilot-app': 'Microsoft.Copilot',
  'remove-outlook-new': 'Microsoft.OutlookForWindows',
  'remove-3d-viewer': 'Microsoft.Microsoft3DViewer'
};

function defaultStore() {
  return {
    schemaVersion: 4,
    preferences: {
      startupUpdateCheckEnabled: false,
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

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sleepSync(milliseconds) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds); } catch { /* best-effort pause */ }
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
  const startHidden = process.argv.includes('--opencrate-startup-check') && store.preferences.closeAction === 'tray' && store.preferences.startHiddenInTray !== false;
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
    linuxBackendInstance = require('./linux-backend').createLinuxBackend({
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
function handleIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event)) throw new Error('Request refused: it did not come from the OpenCrate interface.');
    const linuxImpl = IS_LINUX ? linuxBackend().handlers[channel] : null;
    return (linuxImpl || handler)(event, ...args);
  });
}

function runProcess(command, args, options = {}) {
  const { timeout = 5 * 60 * 1000, downloadIdleTimeout = 0, channel = null, payload = {}, operationId = null, maxOutput = 30000, visible = false, env = null } = options;
  return new Promise((resolve) => {
    let output = '';
    let stdoutOutput = '';
    let stderrOutput = '';
    let settled = false;
    let timedOut = false;
    let downloadStalled = false;
    let downloadPhase = false;
    let child;
    let timer = null;
    let downloadIdleTimer = null;
    const stopDownloadWatch = () => { downloadPhase = false; if (downloadIdleTimer) clearTimeout(downloadIdleTimer); downloadIdleTimer = null; };
    const armDownloadWatch = () => {
      if (!downloadIdleTimeout || !downloadPhase || settled) return;
      if (downloadIdleTimer) clearTimeout(downloadIdleTimer);
      downloadIdleTimer = setTimeout(() => {
        downloadStalled = true;
        killProcessTree(child);
      }, downloadIdleTimeout);
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      stopDownloadWatch();
      if (changesInstalledSoftware(command, args)) inventoryGeneration++;
      if (operationId && activeProcesses.get(operationId) === child) activeProcesses.delete(operationId);
      const cancelled = Boolean(operationId && cancelledOperations.has(operationId));
      resolve({ ...result, cancelled, stalled: downloadStalled, output, stdout: stdoutOutput, stderr: stderrOutput });
    };

    if (operationId && cancelledOperations.has(operationId)) {
      finish({ ok: false, code: null, message: 'Cancelled before the process started.' });
      return;
    }

    try {
      // Publisher uninstallers are GUI programs: starting them hidden made their wizard (or Windows
      // Installer's prompts) invisible, so the uninstall seemed to hang forever.
      child = spawn(command, args, { windowsHide: !visible, shell: false, ...(env ? { env } : {}) });
      if (operationId) activeProcesses.set(operationId, child);
    } catch (error) {
      finish({ ok: false, code: null, message: error.message });
      return;
    }

    const push = (stream, chunk) => {
      const text = String(chunk);
      output += text;
      if (stream === 'stdout') stdoutOutput += text;
      else if (stream === 'stderr') stderrOutput += text;
      if (output.length > maxOutput) output = output.slice(-maxOutput);
      if (stdoutOutput.length > maxOutput) stdoutOutput = stdoutOutput.slice(-maxOutput);
      if (stderrOutput.length > maxOutput) stderrOutput = stderrOutput.slice(-maxOutput);
      if (downloadIdleTimeout) {
        if (/\bDownloading\s+\[/i.test(text)) { downloadPhase = true; armDownloadWatch(); }
        if (/Starting package install|Successfully installed|Installer successfully completed|Installation completed/i.test(text)) stopDownloadWatch();
        else if (downloadPhase) armDownloadWatch();
      }
      if (channel) notifyRenderer(channel, { ...payload, stream, text });
    };

    // Decode as streams so a multi-byte UTF-8 character split across two
    // chunks is not turned into replacement characters.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => push('stdout', chunk));
    child.stderr?.on('data', (chunk) => push('stderr', chunk));
    child.on('error', (error) => finish({ ok: false, code: null, message: error.message }));
    child.on('close', (code) => {
      const cancelled = Boolean(operationId && cancelledOperations.has(operationId));
      finish({
        ok: code === 0 && !timedOut && !cancelled,
        code,
        message: downloadStalled ? `The installer download stopped producing output for ${Math.round(downloadIdleTimeout / 60000)} minutes. The download source may be slow or unresponsive. Check your connection or use the publisher download page, then retry.` : (timedOut ? 'The process timed out.' : (cancelled ? 'Cancellation requested; the process was stopped.' : (code === 0 ? 'Completed.' : (path.basename(String(command)).toLowerCase() === 'winget.exe' ? describeWinGetExitCode(code) : `Process exited with code ${code}.`))))
      });
    });

    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeout);
  });
}

function finishOperation(operationId) {
  if (!operationId) return;
  cancelledOperations.delete(operationId);
  activeProcesses.delete(operationId);
  activeDownloads.delete(operationId);
}

function cancelOperation(operationId) {
  if (!normalizeOperationId(operationId)) {
    return { ok: false, message: 'Invalid operation reference.' };
  }
  rememberCancelledOperation(operationId);
  const download = activeDownloads.get(operationId);
  if (download) { download.cancel(); return { ok: true, message: 'Download cancellation requested. The partial installer will be deleted.' }; }
  const child = activeProcesses.get(operationId);
  if (!child || !child.pid) return { ok: true, message: 'Cancellation recorded. The queue will stop before its next item.' };
  killProcessTree(child);
  return { ok: true, message: 'Cancellation requested. The current installer may have partially changed the application.' };
}

function runPowerShell(script, timeout = 60000, maxOutput = 30000, operationId = null) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, code: null, message: 'Windows PowerShell is required.', output: '' });
  // Suppress PowerShell progress records: Windows PowerShell can otherwise emit
  // CLIXML diagnostic blocks into redirected output, corrupting JSON protocols.
  const safeScript = `$ProgressPreference = 'SilentlyContinue'\r\n$VerbosePreference = 'SilentlyContinue'\r\n$DebugPreference = 'SilentlyContinue'\r\n$__openCrateUtf8 = [System.Text.UTF8Encoding]::new($false)\r\n[Console]::OutputEncoding = $__openCrateUtf8\r\n$OutputEncoding = $__openCrateUtf8\r\n${script}`;
  const encoded = Buffer.from(safeScript, 'utf16le').toString('base64');
  return runProcess('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout, maxOutput, operationId });
}

function checkInstallerUrlReachability(rawUrl, options = {}) {
  const operationId = typeof options.operationId === 'string' ? options.operationId : null;
  const timeout = options.timeout || 7000;
  return new Promise((resolve) => {
    let request = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      activeDownloads.delete(operationId);
      if (!result.ok && !result.unknown) { try { request?.destroy(); } catch { /* already closed */ } }
      resolve(result);
    };
    const cancel = () => finish({ ok: false, cancelled: true, message: 'Installer URL check cancelled.' });
    if (operationId) activeDownloads.set(operationId, { cancel });
    const follow = (value, redirects = 0) => {
      if (settled) return;
      if (operationId && cancelledOperations.has(operationId)) return cancel();
      let target;
      try { target = new URL(value); } catch { return finish({ ok: true, unknown: true, message: 'The installer URL could not be parsed for a reachability check.' }); }
      if (target.protocol !== 'https:') return finish({ ok: true, unknown: true, message: 'The installer URL is not HTTPS; WinGet will handle its download.' });
      if (redirects > 5) return finish({ ok: false, message: 'The installer URL returned too many redirects.' });
      request = https.request(target, { method: 'HEAD', headers: { 'User-Agent': 'OpenCrate-Installer-Preflight/1.1.3', 'Accept': '*/*' } }, (response) => {
        const status = Number(response.statusCode || 0);
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          response.resume();
          if (!location) return finish({ ok: true, unknown: true, status, message: 'The server redirected without exposing a destination to the HEAD request.' });
          let next;
          try { next = new URL(location, target).toString(); } catch { return finish({ ok: true, unknown: true, status, message: 'The redirect destination could not be parsed.' }); }
          return follow(next, redirects + 1);
        }
        response.resume();
        if (status >= 200 && status < 300) return finish({ ok: true, status, message: `Installer URL responded with HTTP ${status}.` });
        if ([403, 405, 429, 501].includes(status)) return finish({ ok: true, unknown: true, status, message: `The server does not allow this HEAD preflight (HTTP ${status}); WinGet will still attempt the verified download.` });
        if (status === 404 || status === 410) return finish({ ok: false, unavailable: true, status, message: `The WinGet manifest installer URL returned HTTP ${status}; the package download may be missing or deprecated.` });
        if (status >= 500) return finish({ ok: false, unavailable: true, status, message: `The installer host returned HTTP ${status}; it may be temporarily unavailable.` });
        return finish({ ok: false, unavailable: true, status, message: `The installer host returned HTTP ${status}.` });
      });
      request.setTimeout(timeout, () => request.destroy(new Error('Installer URL preflight timed out.')));
      request.on('error', (error) => {
        if (operationId && cancelledOperations.has(operationId)) return finish({ ok: false, cancelled: true, message: 'Installer URL check cancelled.' });
        finish({ ok: true, unknown: true, message: `Could not preflight the installer URL (${error.message}); WinGet will still attempt the download.` });
      });
      request.end();
    };
    follow(rawUrl);
  });
}

function downloadVerifiedSourceForgeFile(url, destination, expectedSha256, options = {}) {
  const operationId = typeof options.operationId === 'string' ? options.operationId : null;
  const appId = options.appId || 'qbittorrent';
  const idleTimeout = options.idleTimeout || 12 * 60 * 1000;
  const channel = options.channel || 'installer:log';
  const logPayload = options.payload || { appId };
  return new Promise((resolve) => {
    let request = null;
    let fileStream = null;
    let settled = false;
    let received = 0;
    let total = 0;
    let lastProgressAt = 0;
    let hardTimer = null;
    const maxBytes = Number.isFinite(options.maxBytes) ? Math.max(1, options.maxBytes) : 250 * 1024 * 1024;
  const fileLabel = options.fileLabel || 'qBittorrent installer';
    const hash = createHash('sha256');
    const unlinkPartial = () => {
      if (fileStream && !fileStream.closed) {
        fileStream.destroy();
        fileStream.once('close', () => { try { fs.unlinkSync(destination); } catch { /* already removed */ } });
      } else { try { fs.unlinkSync(destination); } catch { /* already removed */ } }
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      activeDownloads.delete(operationId);
      if (!result.ok) {
        try { request?.destroy(); } catch { /* request already closed */ }
        unlinkPartial();
      }
      resolve(result);
    };
    const cancel = () => finish({ ok: false, cancelled: true, message: 'Download cancelled. The partial installer was discarded.' });
    if (operationId) activeDownloads.set(operationId, { cancel });
    hardTimer = setTimeout(() => request?.destroy(new Error('The verified installer download exceeded 45 minutes.')), 45 * 60 * 1000);
    if (operationId && cancelledOperations.has(operationId)) return finish({ ok: false, cancelled: true, message: 'Cancelled before the download started.' });

    const allowedHost = (hostname) => hostname === 'sourceforge.net' || hostname.endsWith('.sourceforge.net');
    const follow = (rawUrl, redirects = 0) => {
      if (settled) return;
      if (operationId && cancelledOperations.has(operationId)) return cancel();
      let target;
      try { target = new URL(rawUrl); } catch { return finish({ ok: false, message: 'The verified installer URL is invalid.' }); }
      if (target.protocol !== 'https:' || !allowedHost(target.hostname.toLowerCase())) return finish({ ok: false, message: `Refused an untrusted download redirect (${target.hostname}).` });
      if (redirects > 6) return finish({ ok: false, message: 'The SourceForge download returned too many redirects.' });
      request = https.get(target, {
        headers: {
          'User-Agent': 'OpenCrate/1.6.1 (verified qBittorrent package download)',
          'Accept': 'application/octet-stream,*/*',
          'Referer': 'https://sourceforge.net/'
        }
      }, (response) => {
        const status = Number(response.statusCode || 0);
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          response.resume();
          if (!location) return finish({ ok: false, message: `SourceForge returned HTTP ${status} without a redirect destination.` });
          let next;
          try { next = new URL(location, target).toString(); } catch { return finish({ ok: false, message: 'SourceForge returned an invalid redirect URL.' }); }
          return follow(next, redirects + 1);
        }
        if (status !== 200) { response.resume(); return finish({ ok: false, message: `SourceForge returned HTTP ${status || 'unknown'} while downloading the installer.` }); }
        const contentType = String(response.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('text/html')) { response.resume(); return finish({ ok: false, message: 'SourceForge returned a web page instead of the installer file.' }); }
        total = Number(response.headers['content-length'] || 0);
        if (total > maxBytes) { response.resume(); return finish({ ok: false, message: `The server reported an unexpected file size (${total} bytes).` }); }
        try { fileStream = fs.createWriteStream(destination, { flags: 'wx' }); }
        catch (error) { response.resume(); return finish({ ok: false, message: `Could not create the temporary installer file: ${error.message}` }); }
        fileStream.on('error', (error) => finish({ ok: false, message: `Could not save the installer: ${error.message}` }));
        response.on('error', (error) => finish({ ok: false, message: `SourceForge download failed: ${error.message}` }));
        response.on('data', (chunk) => {
          received += chunk.length;
          if (received > maxBytes) { request.destroy(new Error(`The downloaded file exceeded the ${Math.round(maxBytes / 1024)} KB safety limit.`)); return; }
          hash.update(chunk);
          const now = Date.now();
          if (now - lastProgressAt >= 750 || (total && received >= total)) {
            lastProgressAt = now;
            const receivedMb = (received / 1048576).toFixed(1);
            const totalMb = total ? `${(total / 1048576).toFixed(1)} MB` : 'size unknown';
            const percent = total ? ` (${Math.min(100, Math.floor(received / total * 100))}%)` : '';
            notifyRenderer(channel, { ...logPayload, stream: 'stdout', text: `\nDownloading ${fileLabel}: ${receivedMb} MB / ${totalMb}${percent}\n` });
          }
        });
        fileStream.on('finish', () => {
          fileStream.close(() => {
            const actual = hash.digest('hex').toUpperCase();
            if (actual !== String(expectedSha256 || '').toUpperCase()) return finish({ ok: false, message: `Downloaded-file SHA-256 verification failed. Expected ${expectedSha256}; received ${actual}. The file was deleted.` });
            finish({ ok: true, bytes: received, sha256: actual, finalUrl: target.toString(), message: `${fileLabel} downloaded and SHA-256 verified.` });
          });
        });
        response.pipe(fileStream);
      });
      request.setTimeout(idleTimeout, () => request.destroy(new Error(`No data received from SourceForge for ${Math.round(idleTimeout / 60000)} minutes.`)));
      request.on('error', (error) => finish({ ok: false, cancelled: Boolean(operationId && cancelledOperations.has(operationId)), message: `SourceForge download failed: ${error.message}` }));
    };
    follow(url);
  });
}

function fetchQbittorrentPublicKey(operationId = null) {
  return new Promise((resolve) => {
    let request = null;
    let settled = false;
    const maxBytes = 64 * 1024;
    const allowedHost = 'raw.githubusercontent.com';
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (operationId) activeDownloads.delete(operationId);
      resolve(result);
    };
    const cancel = () => {
      try { request?.destroy(); } catch { /* request already closed */ }
      finish({ ok: false, cancelled: true, message: 'qBittorrent signing-key download cancelled.' });
    };
    if (operationId) activeDownloads.set(operationId, { cancel });
    if (operationId && cancelledOperations.has(operationId)) return cancel();
    const follow = (rawUrl, redirects = 0) => {
      if (settled) return;
      if (operationId && cancelledOperations.has(operationId)) return cancel();
      let target;
      try { target = new URL(rawUrl); } catch { return finish({ ok: false, message: 'The qBittorrent signing-key URL is invalid.' }); }
      if (target.protocol !== 'https:' || target.hostname.toLowerCase() !== allowedHost) return finish({ ok: false, message: `Refused an untrusted qBittorrent signing-key host (${target.hostname}).` });
      if (redirects > 2) return finish({ ok: false, message: 'The qBittorrent signing-key host returned too many redirects.' });
      request = https.get(target, { headers: { 'User-Agent': 'OpenCrate/1.6.1 (qBittorrent signing-key verification)', 'Accept': 'text/plain,*/*' } }, (response) => {
        const status = Number(response.statusCode || 0);
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          response.resume();
          if (!location) return finish({ ok: false, message: 'The qBittorrent signing-key host redirected without a destination.' });
          let next;
          try { next = new URL(location, target).toString(); } catch { return finish({ ok: false, message: 'The qBittorrent signing-key redirect was invalid.' }); }
          return follow(next, redirects + 1);
        }
        if (status !== 200) { response.resume(); return finish({ ok: false, message: `The qBittorrent signing-key host returned HTTP ${status || 'unknown'}.` }); }
        const contentType = String(response.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('text/html')) { response.resume(); return finish({ ok: false, message: 'The qBittorrent signing-key host returned a web page instead of an armored public key.' }); }
        const chunks = [];
        let received = 0;
        response.on('data', (chunk) => {
          received += chunk.length;
          if (received > maxBytes) { request.destroy(new Error('The qBittorrent public key exceeded the 64 KB limit.')); return; }
          chunks.push(chunk);
        });
        response.on('end', () => finish({ ok: true, armoredKey: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', (error) => finish({ ok: false, message: `Could not read the qBittorrent public key: ${error.message}` }));
      });
      request.setTimeout(30000, () => request.destroy(new Error('The qBittorrent signing-key request timed out.')));
      request.on('error', (error) => finish({ ok: false, cancelled: Boolean(operationId && cancelledOperations.has(operationId)), message: `Could not download the qBittorrent public key: ${error.message}` }));
    };
    follow(QBITTORRENT_VERIFIED_SOURCEFORGE.publicKeyUrl);
  });
}

async function verifyQbittorrentDetachedSignature(installerPath, operationId = null, options = {}) {
  const signaturePath = path.join(app.getPath('temp'), `OpenCrate-qBittorrent-${randomUUID()}.asc`);
  try {
    const signatureDownload = await downloadVerifiedSourceForgeFile(
      QBITTORRENT_VERIFIED_SOURCEFORGE.signatureUrl,
      signaturePath,
      QBITTORRENT_VERIFIED_SOURCEFORGE.signatureSha256,
      { operationId, appId: options.appId || 'qbittorrent', channel: options.channel || 'installer:log', payload: options.payload, maxBytes: 32 * 1024, fileLabel: 'qBittorrent detached PGP signature' }
    );
    if (!signatureDownload.ok) return signatureDownload;

    const keyResult = await fetchQbittorrentPublicKey(operationId);
    if (!keyResult.ok) return keyResult;
    const publicKey = await openpgp.readKey({ armoredKey: keyResult.armoredKey });
    const fingerprint = String(publicKey.getFingerprint() || '').replace(/\s+/g, '').toUpperCase();
    if (fingerprint !== QBITTORRENT_VERIFIED_SOURCEFORGE.signingFingerprint) {
      return { ok: false, message: `qBittorrent signing-key fingerprint mismatch. Expected ${QBITTORRENT_VERIFIED_SOURCEFORGE.signingFingerprint}; received ${fingerprint || 'none'}. The installer was not launched.` };
    }

    const armoredSignature = fs.readFileSync(signaturePath, 'utf8');
    const signature = await openpgp.readSignature({ armoredSignature });
    const message = await openpgp.createMessage({ binary: new Uint8Array(fs.readFileSync(installerPath)) });
    const verification = await openpgp.verify({ message, signature, verificationKeys: publicKey });
    if (!verification.signatures?.length) return { ok: false, message: 'The qBittorrent installer did not contain a verifiable detached PGP signature.' };
    for (const signer of verification.signatures) await signer.verified;
    return {
      ok: true,
      fingerprint,
      signatureSha256: signatureDownload.sha256,
      verifiedSignatures: verification.signatures.length,
      message: 'qBittorrent detached PGP signature verified against the pinned signing-key fingerprint.'
    };
  } catch (error) {
    const cancelled = Boolean(operationId && cancelledOperations.has(operationId));
    return { ok: false, cancelled, message: `qBittorrent PGP signature verification failed: ${error.message || 'Unknown verification error.'}. The installer was not launched.` };
  } finally {
    try { if (fs.existsSync(signaturePath)) fs.unlinkSync(signaturePath); } catch { /* temporary signature cleanup is best-effort */ }
  }
}

function isQbittorrentVerifiedManifest(output) {
  const text = String(output || '');
  const version = text.match(/^\s*Version\s*:\s*([0-9]+\.[0-9]+\.[0-9]+)/im)?.[1] || text.match(/Found\s+qBittorrent[^\r\n]*?Version\s+([0-9]+\.[0-9]+\.[0-9]+)/i)?.[1] || null;
  const hash = text.match(/Installer\s+SHA-?256\s*:\s*([A-F0-9]{64})/i)?.[1]?.toUpperCase() || null;
  const url = text.match(/(?:Installer\s*URL|Download\s*URL)\s*:\s*(https?:\/\/[^\s]+)/i)?.[1]?.replace(/[),]+$/, '') || null;
  return version === QBITTORRENT_VERIFIED_SOURCEFORGE.version
    && (!hash || hash === QBITTORRENT_VERIFIED_SOURCEFORGE.sha256)
    && (!url || url === QBITTORRENT_VERIFIED_SOURCEFORGE.url);
}

async function runQbittorrentVerifiedUpdate(operationId = null, installPath = null, purpose = 'update') {
  const packageId = 'qBittorrent.qBittorrent';
  const payload = { packageId, action: purpose };
  const tempInstaller = path.join(app.getPath('temp'), `OpenCrate-qBittorrent-update-${randomUUID()}.exe`);
  notifyRenderer('package-action:log', { ...payload, stream: 'system', text: `\nOpenCrate is downloading qBittorrent ${QBITTORRENT_VERIFIED_SOURCEFORGE.version} from the official SourceForge release folder. SHA-256 and the detached PGP signature will both be checked before launch.\n` });
  const downloaded = await downloadVerifiedSourceForgeFile(QBITTORRENT_VERIFIED_SOURCEFORGE.url, tempInstaller, QBITTORRENT_VERIFIED_SOURCEFORGE.sha256, { operationId, appId: 'qbittorrent', channel: 'package-action:log', payload, fileLabel: 'qBittorrent installer' });
  let result;
  if (!downloaded.ok) result = { ok: false, cancelled: downloaded.cancelled, code: null, message: downloaded.message, output: '' };
  else {
    notifyRenderer('package-action:log', { ...payload, stream: 'system', text: `\nInstaller SHA-256 verified (${downloaded.sha256}). Checking the detached PGP signature and trusted fingerprint ${QBITTORRENT_VERIFIED_SOURCEFORGE.signingFingerprint}…\n` });
    const signature = await verifyQbittorrentDetachedSignature(tempInstaller, operationId, { appId: 'qbittorrent', channel: 'package-action:log', payload });
    if (!signature.ok) result = { ok: false, cancelled: signature.cancelled, code: null, message: signature.message, output: '' };
    else {
      notifyRenderer('package-action:log', { ...payload, stream: 'system', text: `\nPGP signature verified (${signature.fingerprint}; signature SHA-256 ${signature.signatureSha256}). Starting the qBittorrent ${purpose === 'repair-reinstall' ? 'recovery installer' : 'update installer'}…\n` });
      const installerArgs = installPath ? [`/D=${installPath}`] : [];
      result = await runProcess(tempInstaller, installerArgs, { timeout: 45 * 60 * 1000, channel: 'package-action:log', payload, operationId });
    }
  }
  try { if (fs.existsSync(tempInstaller)) fs.unlinkSync(tempInstaller); } catch { /* temp cleanup is best-effort */ }
  return result;
}

async function installQbittorrentVerified(item, installPath, payload = {}) {
  const operationId = typeof payload.operationId === 'string' ? payload.operationId : null;
  const tempInstaller = path.join(app.getPath('temp'), `OpenCrate-qBittorrent-${randomUUID()}.exe`);
  notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nOpenCrate is downloading official qBittorrent ${QBITTORRENT_VERIFIED_SOURCEFORGE.version}. The pinned SHA-256 and detached PGP signature will both be verified against fingerprint ${QBITTORRENT_VERIFIED_SOURCEFORGE.signingFingerprint} before launch.\n` });
  const downloaded = await downloadVerifiedSourceForgeFile(QBITTORRENT_VERIFIED_SOURCEFORGE.url, tempInstaller, QBITTORRENT_VERIFIED_SOURCEFORGE.sha256, { operationId, appId: item.id, fileLabel: 'qBittorrent installer' });
  let result;
  if (!downloaded.ok) {
    result = { ok: false, cancelled: downloaded.cancelled, code: null, message: downloaded.message, output: '' };
  } else {
    notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nInstaller SHA-256 verified (${downloaded.sha256}). Checking the detached PGP signature…\n` });
    const signature = await verifyQbittorrentDetachedSignature(tempInstaller, operationId, { appId: item.id });
    if (!signature.ok) {
      result = { ok: false, cancelled: signature.cancelled, code: null, message: signature.message, output: '' };
    } else {
      notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nPGP signature verified (${signature.fingerprint}; signature SHA-256 ${signature.signatureSha256}). Starting the qBittorrent installer…\n` });
      const args = installPath ? [`/D=${installPath}`] : [];
      result = await runProcess(tempInstaller, args, { timeout: 45 * 60 * 1000, channel: 'installer:log', payload: { appId: item.id }, operationId });
    }
  }
  try { if (fs.existsSync(tempInstaller)) fs.unlinkSync(tempInstaller); } catch { /* temp cleanup is best-effort */ }
  const groupId = validGroupId(payload.groupId) ? payload.groupId : randomUUID();
  const groupName = String(payload.groupName || 'OpenCrate installs').trim().slice(0, 80) || 'OpenCrate installs';
  recordInstallation({ groupId, groupName, item, installPath, result, installedVersion: result.ok ? QBITTORRENT_VERIFIED_SOURCEFORGE.version : null, source: 'sourceforge' });
  return {
    ok: result.ok,
    cancelled: result.cancelled,
    code: result.code,
    message: result.ok ? `${item.name} installer finished after SHA-256 and PGP signature verification.` : `${item.name}: ${result.message || 'Verified download or installation failed.'}`,
    output: result.output || '',
    publisherUrl: item.website
  };
}

function packageIdAllowed(packageId) {
  if (typeof packageId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+\-]{1,159}$/.test(packageId)) return false;
  const inCatalog = catalog.apps.some((item) => item.installId && item.installId.trim() === packageId);
  const inHistory = (store?.historyGroups || []).some((group) => (group.items || []).some((item) => item.packageId && item.packageId.toLowerCase() === packageId.toLowerCase()));
  return inCatalog || inHistory || lastKnownPackageIds.has(packageId.toLowerCase());
}

function ensureWindows() {
  if (process.platform !== 'win32') throw new Error('This feature is currently available on Windows only.');
}

const HISTORY_GROUP_LIMIT = 200;
const HISTORY_ITEMS_PER_GROUP = 500;
function recordInstallation({ groupId, groupName, item, installPath, result, installedVersion = null, source = 'winget' }) {
  let group = store.historyGroups.find((entry) => entry.id === groupId);
  if (!group) {
    group = {
      id: groupId || randomUUID(),
      name: String(groupName || 'OpenCrate installs').slice(0, 80),
      createdAt: new Date().toISOString(),
      items: []
    };
    store.historyGroups.unshift(group);
  }
  group.name = String(groupName || group.name).slice(0, 80);
  if (!Array.isArray(group.items)) group.items = [];
  group.items.unshift({
    id: randomUUID(),
    catalogId: item.id,
    name: item.name,
    publisher: item.publisher,
    packageId: item.installId,
    source: String(source || 'winget').slice(0, 40),
    version: safePackageVersion(installedVersion) || null,
    requestedInstallPath: installPath || null,
    installedAt: new Date().toISOString(),
    status: result.ok ? 'installed' : (result.cancelled ? 'cancelled' : 'failed'),
    message: result.message ? String(result.message).slice(0, 2000) : null
  });
  group.updatedAt = new Date().toISOString();
  // Keep the settings file (and the memory it takes) bounded on PCs that run OpenCrate for
  // years, including background auto-updates: newest 200 groups, newest 500 items each.
  if (group.items.length > HISTORY_ITEMS_PER_GROUP) group.items.length = HISTORY_ITEMS_PER_GROUP;
  if (store.historyGroups.length > HISTORY_GROUP_LIMIT) store.historyGroups.length = HISTORY_GROUP_LIMIT;
  // The installer has already run at this point; a history write failure
  // (disk full, locked file) must not be reported as a failed installation.
  try { saveStore(); }
  catch (error) {
    notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nThe installation finished, but OpenCrate could not save it to the local history: ${error.message}\n` });
  }
}

function getRollbackVersion(packageId) {
  const entries = store?.versionHistory?.[packageId] || [];
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]?.action !== 'update') continue;
    const version = entries[i]?.fromVersion;
    if (version && version !== 'Unknown') return version;
  }
  return null;
}

async function getWingetPackageVersions(packageId, operationId = null) {
  const targeted = await runProcess('winget.exe', [
    'list', '--id', packageId, '--exact', '--accept-source-agreements', '--disable-interactivity'
  ], { timeout: 90000, maxOutput: 512 * 1024, operationId });
  const recognizedTable = (output) => /^\s*Name\s{2,}Id\s{2,}Version\b/im.test(String(output || ''));
  let result = targeted;
  let rows = targeted.ok && recognizedTable(targeted.output)
    ? parseWingetTable(targeted.output).filter((item) => item.id?.toLowerCase() === packageId.toLowerCase())
    : [];
  let tableRecognized = targeted.ok && recognizedTable(targeted.output);
  // Some WinGet builds return no rows (or a non-zero exit) for a targeted query
  // even though the package is present. Fall back to the full installed table.
  if ((!targeted.ok || !rows.length || !tableRecognized) && !(operationId && cancelledOperations.has(operationId))) {
    const fallback = await runProcess('winget.exe', ['list', '--accept-source-agreements', '--disable-interactivity'], {
      timeout: 120000, maxOutput: 2 * 1024 * 1024, operationId
    });
    if (fallback.ok && recognizedTable(fallback.output)) {
      const fallbackRows = parseWingetTable(fallback.output).filter((item) => item.id?.toLowerCase() === packageId.toLowerCase());
      result = fallback;
      rows = fallbackRows;
      tableRecognized = true;
    }
  }
  if (!result.ok || !tableRecognized) return { ok: false, message: result.message || 'WinGet could not parse the installed-version inventory. Scan installed apps again or update App Installer.', output: result.output || targeted.output || '' };
  const seen = new Set();
  const versions = rows
    .map((item) => ({ version: String(item.version || 'Unknown').trim() || 'Unknown', source: String(item.source || '').trim() }))
    .filter((item) => {
      const key = `${item.version.toLowerCase()}|${item.source.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => compareVersions(b.version, a.version) || a.source.localeCompare(b.source));
  return { ok: true, versions, output: result.output || '' };
}

async function getInstalledVersion(packageId, operationId = null) {
  const result = await getWingetPackageVersions(packageId, operationId);
  return result.ok ? (result.versions.find((item) => item.version !== 'Unknown')?.version || null) : null;
}

function getRecordedInstallPath(packageId) {
  const matches = [];
  for (const group of store?.historyGroups || []) {
    for (const item of group.items || []) {
      if (String(item.packageId || '').toLowerCase() !== String(packageId || '').toLowerCase()) continue;
      if (typeof item.requestedInstallPath === 'string' && path.isAbsolute(item.requestedInstallPath)) {
        matches.push({ installPath: path.resolve(item.requestedInstallPath), at: Date.parse(item.installedAt || '') || 0 });
      }
    }
  }
  matches.sort((a, b) => b.at - a.at);
  return matches[0]?.installPath || null;
}

function normalizeWingetSource(source) {
  const value = String(source || '').trim().toLowerCase();
  if (value === 'winget' || value.includes('winget')) return 'winget';
  if (value === 'msstore' || value.includes('microsoft store')) return 'msstore';
  return null;
}

function safePackageVersion(version) {
  const value = String(version || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/.test(value) || value.toLowerCase() === 'unknown') return null;
  return value;
}

function isInsideWindowsDirectory(value) {
  const windowsRoot = path.resolve(process.env.WINDIR || 'C:\\Windows').toLowerCase();
  const candidate = path.resolve(String(value || '')).toLowerCase();
  const relative = path.relative(windowsRoot, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function safeRecoveryInstallLocation(value) {
  if (typeof value !== 'string' || value.length > 1000 || !path.isAbsolute(value)) return null;
  const resolved = path.resolve(value);
  if (resolved === path.parse(resolved).root) return null;
  if (isInsideWindowsDirectory(resolved)) return null;
  return resolved;
}

function parseSemver(value) {
  const match = String(value || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return { core: match.slice(1, 4).map(Number), prerelease: match[4] ? match[4].split('.') : [] };
}

function compareVersions(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  for (let i = 0; i < 3; i++) {
    if (left.core[i] > right.core[i]) return 1;
    if (left.core[i] < right.core[i]) return -1;
  }
  if (!left.prerelease.length && right.prerelease.length) return 1;
  if (left.prerelease.length && !right.prerelease.length) return -1;
  for (let i = 0; i < Math.max(left.prerelease.length, right.prerelease.length); i++) {
    const l = left.prerelease[i]; const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const ln = /^\d+$/.test(l); const rn = /^\d+$/.test(r);
    if (ln && rn) return Number(l) > Number(r) ? 1 : -1;
    if (ln !== rn) return ln ? -1 : 1;
    return l.localeCompare(r, undefined, { sensitivity: 'base' }) > 0 ? 1 : -1;
  }
  return 0;
}

function fetchLatestGitHubRelease(options = {}) {
  return new Promise((resolve) => {
    const { owner, repo } = OPENCRATE_GITHUB;
    const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=100`;
    const request = https.get(endpoint, {
      headers: { 'User-Agent': 'OpenCrate-Update-Checker', 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      timeout: 12000
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; if (body.length > 2 * 1024 * 1024) request.destroy(new Error('GitHub response exceeded 2 MB.')); });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          let detail = `GitHub returned HTTP ${response.statusCode}.`;
          try { detail = JSON.parse(body).message || detail; } catch { /* keep status text */ }
          if (response.statusCode === 404) detail = 'GitHub could not find a public repository or published releases at the configured address. Check that the repository is public and at least one release has been published.';
          resolve({ ok: false, message: detail }); return;
        }
        try {
          const releases = JSON.parse(body);
          if (!Array.isArray(releases)) return resolve({ ok: false, message: 'GitHub returned an unexpected release-list response.' });
          const candidates = releases
            .filter((release) => !release.draft && release.tag_name && parseSemver(release.tag_name))
            .filter((release) => options.includePrerelease !== false || !release.prerelease)
            .sort((a, b) => compareVersions(b.tag_name, a.tag_name));
          if (!candidates.length) return resolve({ ok: false, message: 'No published semantic-version release has been found yet. Once a release is published on GitHub, Check for Updates will detect it.' });
          const release = candidates[0];
          resolve({ ok: true, release: {
            version: String(release.tag_name).replace(/^v/i, ''),
            name: release.name || release.tag_name,
            url: release.html_url,
            publishedAt: release.published_at || null,
            body: String(release.body || '').slice(0, 12000),
            prerelease: Boolean(release.prerelease),
            assets: (Array.isArray(release.assets) ? release.assets : []).map((asset) => ({
              name: String(asset.name || ''), size: Number(asset.size) || 0,
              url: String(asset.browser_download_url || ''), digest: String(asset.digest || '')
            })).filter((asset) => asset.name && asset.url)
          } });
        } catch { resolve({ ok: false, message: 'GitHub returned an unreadable release response.' }); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('GitHub update check timed out.')));
    request.on('error', (error) => resolve({ ok: false, message: error.message }));
  });
}

function cleanPowerShellDiagnostics(value) {
  const raw = String(value || '');
  if (!raw.includes('#< CLIXML') && !/<Objs\b/i.test(raw)) return raw.trim();
  const decode = (text) => String(text || '')
    .replace(/_x([0-9a-f]{4})_/gi, (_match, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, value) => String.fromCodePoint(Number(value)))
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const errors = [...raw.matchAll(/<S\b[^>]*\bS=["']Error["'][^>]*>([\s\S]*?)<\/S>/gi)]
    .map((match) => decode(match[1])).filter(Boolean);
  if (errors.length) return [...new Set(errors)].join('\n').slice(-12000);
  return raw.replace(/#< CLIXML[\s\S]*?<\/Objs>/gi, '').replace(/<Objs\b[\s\S]*?<\/Objs>/gi, '').trim().slice(-12000);
}

function extractPowerShellJson(result, marker = 'OPENCRATE_JSON:') {
  // Only parse the explicit marker payload. Do not try to JSON.parse merged
  // stdout/stderr: PowerShell errors/progress diagnostics are not data.
  const sources = [result?.stdout, result?.output].filter((value) => typeof value === 'string');
  for (const source of sources) {
    const markerIndex = source.lastIndexOf(marker);
    if (markerIndex < 0) continue;
    const payload = source.slice(markerIndex + marker.length).split(/\r?\n/, 1)[0].trim();
    if (!payload) continue;
    try { return { ok: true, value: JSON.parse(payload) }; } catch { /* try merged stream / next source */ }
  }
  return { ok: false, value: null };
}

function winGetExitCodeUnsigned(code) {
  if (typeof code !== 'number' || !Number.isFinite(code)) return null;
  return code >>> 0;
}

function describeWinGetExitCode(code) {
  const unsigned = winGetExitCodeUnsigned(code);
  if (unsigned === 0x8A150002) return 'WinGet rejected a command-line option (0x8A150002: invalid command-line arguments). Update App Installer, or let OpenCrate retry with compatible options.';
  if (unsigned === 0x8A15000B) return 'WinGet reports that its configured sources are invalid (0x8A15000B). Repair or reset WinGet sources, then scan again.';
  if (unsigned === 0x8A15000A) return 'WinGet reports that its local package index is corrupt (0x8A15000A). Update App Installer and repair the WinGet source index.';
  return code === null || code === undefined ? '' : `Process exited with code ${code}${unsigned === null ? '' : ` (0x${unsigned.toString(16).toUpperCase().padStart(8, '0')})`}.`;
}

function isWinGetInvalidArguments(result) {
  return winGetExitCodeUnsigned(result?.code) === 0x8A150002;
}


// Parse WinGet's human-readable table using the column offsets from its header.
// The output format is localized/variable-width; never split rows on whitespace.
function parseWingetTable(output) {
  const lines = String(output || '').replace(/\r/g, '').split('\n');
  const headerIndex = lines.findIndex((line) => /^\s*Name\s{2,}Id\s{2,}Version\b/i.test(line));
  if (headerIndex < 0) return [];
  const header = lines[headerIndex];
  const columns = [];
  const matcher = /\S+/g;
  let match;
  while ((match = matcher.exec(header))) columns.push({ name: match[0].toLowerCase(), start: match.index });
  const idColumn = columns.findIndex((column) => column.name === 'id');
  const versionColumn = columns.findIndex((column) => column.name === 'version');
  if (idColumn < 0) return [];
  const rows = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.trim() || /^\s*[-\s]+$/.test(line) || /^\s*\d+\s+upgrades? available/i.test(line)) continue;
    const cells = columns.map((column, index) => line.slice(column.start, columns[index + 1]?.start ?? undefined).trim());
    const name = cells[0] || '';
    const id = cells[idColumn] || '';
    if (!name || !/^[A-Za-z0-9][A-Za-z0-9._+\-]{1,159}$/.test(id)) continue;
    rows.push({ name, id, version: versionColumn >= 0 ? (cells[versionColumn] || 'Unknown') : 'Unknown', available: cells[versionColumn + 1] || '', source: cells[versionColumn + 2] || '' });
  }
  return rows;
}

function normalizeInstalledName(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
// Looser key for matching a Windows program to a catalogue app: "WinDirStat 1.1.2", "WinRAR 7.23 (64-bit)"
// and "Mozilla Firefox (x64 en-US)" become "windirstat", "winrar" and "firefox" (publisher prefix dropped).
const MATCH_NOISE_WORDS = new Set(['x64', 'x86', 'amd64', 'arm64', 'win64', 'win32', 'bit', 'version', 'en', 'us', 'release']);
function catalogMatchKey(name) {
  const tokens = String(name || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\+\+/g, 'pp').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  return tokens.filter((t, i) => !MATCH_NOISE_WORDS.has(t) && !(i > 0 && /^v?\d+$/.test(t))).join(' ');
}
function catalogMatchKeys(name, publisher = '') {
  const key = catalogMatchKey(name);
  const keys = key ? [key] : [];
  const pub = catalogMatchKey(publisher).split(' ')[0];
  if (pub && pub.length >= 3 && key.startsWith(`${pub} `)) keys.push(key.slice(pub.length + 1));
  return keys;
}
// Catalogue apps by match key; keys shared by two apps are ambiguous and never used.
function buildCatalogNameIndex(apps) {
  const index = new Map();
  for (const app of apps || []) {
    for (const key of new Set([catalogMatchKey(app.name), ...(Array.isArray(app.matchNames) ? app.matchNames.map(catalogMatchKey) : [])])) {
      if (!key || key.length < 3) continue;
      index.set(key, index.has(key) && index.get(key) !== app.id ? null : app.id);
    }
  }
  return index;
}
function catalogIdForInstalled(item, index) {
  for (const key of catalogMatchKeys(item.name, item.publisher)) { const id = index.get(key); if (id) return id; }
  return null;
}
// Start-menu shortcuts point either at a file path, at a Known Folder GUID + relative path, or at a Store app.
const KNOWN_FOLDER_GUIDS = {
  '{6D809377-6AF0-444B-8957-A3773F02200E}': () => process.env.ProgramW6432 || process.env.ProgramFiles,
  '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}': () => process.env['ProgramFiles(x86)'],
  '{905E63B6-C1BF-494E-B29C-65B732D3D21A}': () => process.env.ProgramFiles,
  '{F1B32785-6FBA-4FCF-9D55-7B8E7F157091}': () => process.env.LOCALAPPDATA,
  '{3EB685DB-65F9-4CF6-A03A-E3EF65729F3D}': () => process.env.APPDATA,
  '{62AB5D82-FDC1-4DC3-A9DD-070D1D495D97}': () => process.env.ProgramData,
  '{5CD7AEE2-2219-4A67-B85D-6C9CE15660CB}': () => process.env.LOCALAPPDATA && path.win32.join(process.env.LOCALAPPDATA, 'Programs')
};
function startAppTargetPath(appId) {
  const value = String(appId || '');
  if (/^[a-z]:\\/i.test(value)) return value;
  const m = value.match(/^(\{[0-9A-F-]{36}\})\\(.+)$/i);
  if (!m) return null;
  const base = KNOWN_FOLDER_GUIDS[m[1].toUpperCase()]?.();
  return base ? path.win32.join(base, m[2]) : null;
}
function splitWindowsArgumentString(value) {
  const result = [];
  let token = '';
  let quoted = false;
  for (const character of String(value || '')) {
    if (character === '"') { quoted = !quoted; continue; }
    if (/\s/.test(character) && !quoted) { if (token) result.push(token); token = ''; }
    else token += character;
  }
  if (token) result.push(token);
  return result;
}

function resolveRegistryUninstaller(entry) {
  if (Number(entry.noRemove) === 1) return { canUninstall: false, uninstallReason: 'The publisher has disabled uninstall.' };
  const original = String(entry.uninstallString || entry.quietUninstallString || '').trim();
  if (!original) return { canUninstall: false, uninstallReason: 'No registered uninstaller command.' };
  const expanded = original.replace(/%([^%]+)%/g, (match, key) => process.env[key] || match).trim();
  const guid = expanded.match(/\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}/i)?.[0]
    || String(entry.productCode || '').match(/^\{[0-9A-F-]{36}\}$/i)?.[0]
    || String(entry.registryKey || '').match(/^\{[0-9A-F-]{36}\}$/i)?.[0]
    || null;
  if (guid && (Number(entry.windowsInstaller) === 1 || /\bmsiexec(?:\.exe)?\b/i.test(expanded))) {
    return { canUninstall: true, uninstallKind: 'msi', productCode: guid, usesQuietUninstaller: false };
  }
  const match = expanded.match(/^\s*"([^"]+\.exe)"\s*(.*)$/i) || expanded.match(/^\s*(.+?\.exe)(?:\s+(.*))?$/i);
  if (!match) return { canUninstall: false, uninstallReason: 'The registered uninstaller command is not a supported executable.' };
  const executable = match[1].trim();
  if (!path.isAbsolute(executable)) return { canUninstall: false, uninstallReason: 'The registered uninstaller path is not absolute.' };
  const executablePath = path.resolve(executable);
  const executableName = path.basename(executablePath).toLowerCase();
  if (/^(cmd|powershell|pwsh|wscript|cscript|mshta|rundll32|regsvr32|wmic)\.exe$/i.test(executableName)) return { canUninstall: false, uninstallReason: 'The registered command uses a script host or command interpreter.' };
  try { if (!fs.statSync(executablePath).isFile()) return { canUninstall: false, uninstallReason: 'The registered uninstaller path is not a file.' }; } catch { return { canUninstall: false, uninstallReason: 'The registered uninstaller file is missing.' }; }
  const installLocation = String(entry.installLocation || '').replace(/%([^%]+)%/g, (match, key) => process.env[key] || match).trim();
  const windowsRoot = path.resolve(process.env.WINDIR || 'C:\\Windows').toLowerCase();
  if (executablePath.toLowerCase().startsWith(windowsRoot + path.sep.toLowerCase())) return { canUninstall: false, uninstallReason: 'The registered uninstaller points inside the Windows directory.' };
  let insideInstallLocation = false;
  if (installLocation && path.isAbsolute(installLocation)) {
    const root = path.resolve(installLocation).toLowerCase();
    const candidate = executablePath.toLowerCase();
    const relative = path.relative(root, candidate);
    insideInstallLocation = Boolean(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  }
  const recognizedUninstallerName = /^(?:unins\d*|uninstall(?:er)?|uninstaller|uninst(?:all)?(?:er)?|uninstallhelper)\.exe$/i.test(executableName);
  if (!insideInstallLocation && !recognizedUninstallerName) return { canUninstall: false, uninstallReason: 'The registered executable could not be safely associated with the app installation folder.' };
  const uninstallArgs = splitWindowsArgumentString(match[2] || '');
  const hasSilentSwitch = uninstallArgs.some((argument) => /^(?:\/S|\/SILENT|\/VERYSILENT|\/QN|\/QUIET|--silent)$/i.test(argument));
  return {
    canUninstall: true,
    uninstallKind: 'exe',
    uninstallExecutable: executablePath,
    uninstallArgs,
    usesQuietUninstaller: (!entry.uninstallString && Boolean(entry.quietUninstallString)) || hasSilentSwitch
  };
}

// ---- Broken "installed" entries (1.5.8) ----
// Windows lists programs from their uninstall registry keys, not from what is on disk. When an app
// is deleted by hand, or its uninstaller fails half-way, the key stays and Settings shows an app
// that cannot be removed ("could not find the uninstaller"). For Windows Installer (MSI) programs the
// list entry can also outlive the Windows Installer record or its cached .msi in C:\Windows\Installer.
const WINDOWS_UNINSTALL_KEY = /^(HKEY_LOCAL_MACHINE|HKEY_CURRENT_USER)\\SOFTWARE\\(?:WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\\r\n"]{1,200}$/i;
let lastStartApps = { ok: false, items: [] };
const lastLaunchTargets = new Map();
const uninstallAttempts = new Set();
function msiPackedGuid(guid) {
  const h = String(guid || '').replace(/[{}-]/g, '');
  if (!/^[0-9a-f]{32}$/i.test(h)) return null;
  const rev = (x) => x.split('').reverse().join('');
  let out = rev(h.slice(0, 8)) + rev(h.slice(8, 12)) + rev(h.slice(12, 16));
  for (let i = 16; i < 32; i += 2) out += h[i + 1] + h[i];
  return out.toUpperCase();
}
function nativeRegistryPath(psPath) {
  const native = String(psPath || '').replace(/^.*?::/, '').replace(/^HKLM\\/i, 'HKEY_LOCAL_MACHINE\\').replace(/^HKCU\\/i, 'HKEY_CURRENT_USER\\');
  return WINDOWS_UNINSTALL_KEY.test(native) ? native : null;
}
function registryEntryProductCode(entry) {
  const key = String(entry.registryKey || '');
  if (!/^\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}$/i.test(key)) return null;
  const msiLike = Number(entry.windowsInstaller) === 1 || /msiexec/i.test(`${entry.uninstallString || ''} ${entry.quietUninstallString || ''}`) || entry.msiRegistered !== null && entry.msiRegistered !== undefined;
  return msiLike ? key.toUpperCase() : null;
}
// Decides whether an uninstall entry is a leftover that its own uninstaller can no longer remove.
function assessRegistryEntryHealth(entry, exists = (p) => { try { return fs.existsSync(p); } catch { return true; } }) {
  if (Number(entry.noRemove) === 1) return { broken: false };
  const expand = (v) => String(v || '').replace(/%([^%]+)%/g, (m, k) => process.env[k] || m).trim();
  const command = expand(entry.uninstallString || entry.quietUninstallString);
  const installLocation = expand(entry.installLocation).replace(/^"|"$/g, '');
  const installMissing = Boolean(installLocation && path.win32.isAbsolute(installLocation) && !/^[a-z]:\\?$/i.test(installLocation) && !exists(installLocation));
  const productCode = registryEntryProductCode(entry);
  if (productCode && (Number(entry.windowsInstaller) === 1 || /msiexec/i.test(command))) {
    if (entry.msiRegistered === false) return { broken: true, brokenReason: 'Windows Installer has no record of this program any more, so its uninstaller cannot run. Only the list entry is left.', installMissing };
    if (entry.msiLocalPackage && !exists(expand(entry.msiLocalPackage))) return { broken: true, brokenReason: 'The copy of its installer that Windows keeps for uninstalling (in C:\\Windows\\Installer) is missing, so its uninstaller cannot run.', installMissing };
    return { broken: false, installMissing };
  }
  if (!command) return { broken: true, brokenReason: 'No uninstaller is registered for this entry.', installMissing };
  const m = command.match(/^\s*"([^"]+)"/) || command.match(/^\s*(.+?\.exe)(?=\s|$)/i);
  const exe = m ? m[1].trim() : '';
  if (exe && path.win32.isAbsolute(exe) && !exists(exe)) return { broken: true, brokenReason: installMissing ? 'Both its program folder and its uninstaller are gone — the app was deleted, but Windows still lists it.' : 'Its uninstaller file is missing, so Windows cannot remove it.', installMissing };
  return { broken: false, installMissing };
}

// Start-menu apps (desktop shortcuts and Store apps) give a reliable way to launch an installed app.
async function scanStartApps() {
  if (process.platform !== 'win32') return { ok: false, items: [] };
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$list = @(Get-StartApps | ForEach-Object { [pscustomobject]@{ name = [string]$_.Name; appId = [string]$_.AppID } })
$json = if ($list.Count) { ConvertTo-Json -InputObject $list -Compress } else { '[]' }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)`;
  try {
    const result = await runPowerShell(script, 60000, 2 * 1024 * 1024);
    if (!result.ok) return { ok: false, items: [] };
    const decoded = extractPowerShellJson(result);
    if (!decoded.ok) return { ok: false, items: [] };
    const values = Array.isArray(decoded.value) ? decoded.value : (decoded.value ? [decoded.value] : []);
    return { ok: true, items: values.filter((x) => x && x.name && x.appId && /^[^"\r\n\0]{1,400}$/.test(String(x.appId))).map((x) => ({ name: String(x.name), appId: String(x.appId) })) };
  } catch { return { ok: false, items: [] }; }
}
const NOT_THE_APP = /\b(uninstall|uninstaller|readme|read me|help|manual|documentation|website|web site|release notes|license|changelog|support|repair|updater|update)\b/i;
function launchMatchName(value) {
  return normalizeInstalledName(String(value || '').replace(/\(.*?\)/g, ' ').replace(/\b(x64|x86|64-bit|32-bit|arm64|en-us)\b/gi, ' ').replace(/\bv?\d+(\.\d+)+\b/g, ' '));
}
function matchStartApp(entry, startApps, installLocation = '') {
  const want = launchMatchName(entry?.name);
  if (!want || want.length < 2 || !Array.isArray(startApps)) return null;
  const root = String(installLocation || '').toLowerCase().replace(/[\\/]+$/, '');
  let best = null; let bestScore = 0;
  for (const app of startApps) {
    if (NOT_THE_APP.test(app.name)) continue;
    const have = launchMatchName(app.name);
    if (!have) continue;
    let score = 0;
    if (have === want) score = 100;
    else if (have.length >= 4 && (` ${want} `).includes(` ${have} `)) score = 70 - Math.min(20, want.length - have.length);
    else if (want.length >= 4 && (` ${have} `).includes(` ${want} `)) score = 60 - Math.min(20, have.length - want.length);
    const appIdPath = app.appId.toLowerCase();
    if (root && root.length > 3 && appIdPath.startsWith(`${root}\\`)) score = Math.max(score, 55) + 25;
    if (score > bestScore) { best = app; bestScore = score; }
  }
  return bestScore >= 50 ? best : null;
}
// Portable copies have no uninstall entry; a Start-menu shortcut whose program file exists still shows them.
function startMenuOnlyEntries(found, index, exists = (p) => { try { return fs.existsSync(p); } catch { return false; } }, startApps = lastStartApps.items) {
  const have = new Set(found.map((x) => x.catalogId).filter(Boolean));
  const out = [];
  for (const start of startApps || []) {
    if (NOT_THE_APP.test(start.name)) continue;
    const id = index.get(catalogMatchKey(start.name));
    if (!id || have.has(id)) continue;
    const target = startAppTargetPath(start.appId);
    if (!target || !/\.exe$/i.test(target) || !exists(target)) continue;
    const app = catalog.apps.find((a) => a.id === id);
    if (!app) continue;
    have.add(id);
    const key = `L${lastLaunchTargets.size + 1}`; lastLaunchTargets.set(key, { appId: start.appId, name: start.name });
    out.push({ name: start.name, version: 'Unknown', publisher: app.publisher || '', id: null, source: 'Start menu', startMenuOnly: true, installLocation: path.win32.dirname(target), catalogId: id, catalogName: app.name, launchKey: key, launchName: start.name });
  }
  return out;
}
function installedExtras(item, installLocation) {
  const out = {};
  const start = matchStartApp(item, lastStartApps.items, installLocation || item.installLocation);
  if (start) { const key = `L${lastLaunchTargets.size + 1}`; lastLaunchTargets.set(key, { appId: start.appId, name: start.name }); out.launchKey = key; out.launchName = start.name; }
  const removed = (store.forceRemoved || []).find((x) => (item.registryKey && x.key && x.key.toLowerCase() === String(item.registryKey).toLowerCase()) || (x.name && normalizeInstalledName(x.name) === normalizeInstalledName(item.name)));
  if (removed) { out.reappeared = true; out.removedAt = removed.at; }
  return out;
}

// Known uninstall blockers. Autodesk Genuine Service's uninstaller refuses to run while two licensing
// files exist; Autodesk's own tools then reinstall it as long as any other Autodesk product is present.
const UNINSTALL_QUIRKS = [{
  id: 'autodesk-genuine-service',
  match: (entry) => /^autodesk genuine service\b/i.test(String(entry.name || '').trim()),
  blockers: (env = process.env) => [path.win32.join(env.ProgramData || 'C:\\ProgramData', 'Autodesk', 'Adlm', 'ProductInformation.pit'), env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Autodesk', 'Genuine Autodesk Service', 'id.dat') : null].filter(Boolean),
  others: (entries) => entries.filter((e) => /autodesk/i.test(`${e.publisher} ${e.name}`) && !/genuine (autodesk )?service|licensing|autodesk access|single sign|odis|identity manager|desktop app|material library|featured apps|save to web|desktop connector|app manager/i.test(e.name)),
  note: 'Autodesk reinstalls Genuine Service while any other Autodesk product is installed, and its uninstaller refuses to run while two licensing files exist. OpenCrate moves those two files to the Recycle Bin first.'
}];
function uninstallQuirkFor(entry) { return UNINSTALL_QUIRKS.find((q) => q.match(entry)) || null; }

function buildForceRemoveScript(items, backupFile, resultFile) {
  return `$ErrorActionPreference = 'Stop'
$items = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(items))}
$backup = ${powershellLiteral(backupFile)}
$resultFile = ${resultFile ? powershellLiteral(resultFile) : '$null'}
function Save-Key([string]$native) {
  $tmp = [IO.Path]::GetTempFileName()
  & reg.exe export $native $tmp /y | Out-Null
  if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; throw ('Could not back up ' + $native + ', so nothing was removed.') }
  $text = [IO.File]::ReadAllText($tmp)
  if (-not (Test-Path -LiteralPath $backup)) { [IO.File]::WriteAllText($backup, $text, [Text.Encoding]::Unicode) } else { [IO.File]::AppendAllText($backup, ([Environment]::NewLine + ($text -replace '^Windows Registry Editor Version 5\\.00\\s*', '')), [Text.Encoding]::Unicode) }
  Remove-Item -LiteralPath $tmp -Force
}
function Remove-KeyWithBackup([string]$native) {
  if (-not (Test-Path -LiteralPath ('Registry::' + $native))) { return }
  Save-Key $native
  Remove-Item -LiteralPath ('Registry::' + $native) -Recurse -Force
}
$out = New-Object System.Collections.Generic.List[object]
foreach ($it in $items) {
  try {
    Remove-KeyWithBackup ([string]$it.key)
    if ($it.packed) {
      $pk = [string]$it.packed
      # Windows Installer's own record of the product, as the Microsoft Program Install and Uninstall troubleshooter cleans it.
      foreach ($k in @('HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Installer\\Products\\' + $pk, 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Installer\\Features\\' + $pk, 'HKEY_CURRENT_USER\\Software\\Microsoft\\Installer\\Products\\' + $pk, 'HKEY_CURRENT_USER\\Software\\Microsoft\\Installer\\Features\\' + $pk)) { if ($it.machine -or $k -like 'HKEY_CURRENT_USER*') { Remove-KeyWithBackup $k } }
      if ($it.machine) {
        foreach ($sid in @(Get-ChildItem -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Installer\\UserData' -ErrorAction SilentlyContinue)) { Remove-KeyWithBackup ($sid.Name + '\\Products\\' + $pk) }
        foreach ($uc in @(Get-ChildItem -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Installer\\UpgradeCodes' -ErrorAction SilentlyContinue)) {
          if ($null -ne $uc.GetValue($pk, $null)) { Save-Key $uc.Name; Remove-ItemProperty -LiteralPath ('Registry::' + $uc.Name) -Name $pk -Force; if ((Get-Item -LiteralPath ('Registry::' + $uc.Name)).ValueCount -eq 0) { Remove-Item -LiteralPath ('Registry::' + $uc.Name) -Force } }
        }
      }
    }
    $still = Test-Path -LiteralPath ('Registry::' + [string]$it.key)
    $out.Add([pscustomobject]@{ id = $it.id; ok = (-not $still); message = $(if ($still) { 'The entry is still there.' } else { '' }) })
  } catch { $out.Add([pscustomobject]@{ id = $it.id; ok = $false; message = $_.Exception.Message }) }
}
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 3 -Compress
if ($resultFile) { [IO.File]::WriteAllText($resultFile, $json, [Text.Encoding]::UTF8) }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function buildRecycleFilesScript(files, resultFile) {
  return `$ErrorActionPreference = 'Stop'
$files = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(files))}
$resultFile = ${resultFile ? powershellLiteral(resultFile) : '$null'}
Add-Type -AssemblyName Microsoft.VisualBasic
$out = New-Object System.Collections.Generic.List[object]
foreach ($f in @($files)) {
  try { if (Test-Path -LiteralPath $f -PathType Leaf) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile([string]$f, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin) }; $out.Add([pscustomobject]@{ path = $f; ok = $true }) }
  catch { $out.Add([pscustomobject]@{ path = $f; ok = $false; message = $_.Exception.Message }) }
}
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 3 -Compress
if ($resultFile) { [IO.File]::WriteAllText($resultFile, $json, [Text.Encoding]::UTF8) }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
// Read-only: services, scheduled tasks and start-up entries that mention the app or its publisher,
// i.e. the usual suspects when a removed program comes back after a restart.
function buildReinstallerScanScript(tokens) {
  return `$ErrorActionPreference = 'SilentlyContinue'
$tokens = @(ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(tokens))})
function Hit([string]$text) { foreach ($t in $tokens) { if ($text -and $text.IndexOf([string]$t, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true } }; return $false }
$out = New-Object System.Collections.Generic.List[object]
foreach ($s in @(Get-CimInstance Win32_Service)) { if ((Hit $s.DisplayName) -or (Hit $s.PathName)) { $out.Add([pscustomobject]@{ kind = 'service'; name = [string]$s.DisplayName; detail = [string]$s.PathName; state = ([string]$s.State + ' · ' + [string]$s.StartMode) }) } }
foreach ($t in @(Get-ScheduledTask)) { $exec = (@($t.Actions | ForEach-Object { [string]$_.Execute + ' ' + [string]$_.Arguments }) -join ' ; '); if ((Hit $t.TaskName) -or (Hit $t.TaskPath) -or (Hit $exec)) { $out.Add([pscustomobject]@{ kind = 'task'; name = ([string]$t.TaskPath + [string]$t.TaskName); detail = $exec; state = [string]$t.State }) } }
foreach ($k in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run')) { $p = Get-ItemProperty -Path $k; if ($p) { foreach ($v in $p.PSObject.Properties) { if ($v.Name -notlike 'PS*' -and ((Hit $v.Name) -or (Hit ([string]$v.Value)))) { $out.Add([pscustomobject]@{ kind = 'startup'; name = [string]$v.Name; detail = [string]$v.Value; state = $k }) } } } }
$json = ConvertTo-Json -InputObject @($out.ToArray() | Select-Object -First 40) -Depth 3 -Compress
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function reinstallerTokens(entry) {
  const tokens = new Set();
  for (const n of leftoverNameVariants({ name: entry.name, packageId: entry.id || '' })) if (n.length >= 5) tokens.add(n);
  const publisher = String(entry.publisher || '').replace(/,?\s*\b(inc|incorporated|corp|corporation|llc|ltd|limited|gmbh|co|s\.?a\.?|b\.?v\.?)\.?$/i, '').trim();
  if (publisher.length >= 4 && !/^microsoft\b/i.test(publisher)) tokens.add(publisher.split(/\s+/)[0]);
  const loc = String(entry.installLocation || '').replace(/[\\/]+$/, '');
  if (loc && path.win32.isAbsolute(loc) && loc.split('\\').length > 2) tokens.add(loc);
  return [...tokens].filter((t) => !LEFTOVER_PROTECTED_NAMES.has(t.toLowerCase())).slice(0, 8);
}

async function scanRegistryInstalledApps(operationId = null) {
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$paths=@('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
function Get-PackedGuid([string]$g) { $h = $g.Trim('{}').Replace('-', ''); if ($h.Length -ne 32) { return $null }; $r = ''; foreach ($seg in @(@(0,8),@(8,4),@(12,4))) { $c = $h.Substring($seg[0], $seg[1]).ToCharArray(); [array]::Reverse($c); $r += -join $c }; for ($i = 16; $i -lt 32; $i += 2) { $r += $h[$i + 1]; $r += $h[$i] }; return $r }
$apps=@(foreach($p in $paths){ Get-ItemProperty -Path $p -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 -and $_.ParentKeyName -eq $null } | ForEach-Object {
  $msiRegistered = $null; $msiLocalPackage = ''
  if ([string]$_.PSChildName -match '^\\{[0-9A-Fa-f-]{36}\\}$') {
    $pk = Get-PackedGuid ([string]$_.PSChildName)
    if ($pk) {
      $msiRegistered = (Test-Path ('HKLM:\\SOFTWARE\\Classes\\Installer\\Products\\' + $pk)) -or (Test-Path ('HKCU:\\Software\\Microsoft\\Installer\\Products\\' + $pk))
      $ip = Get-ItemProperty -Path ('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Installer\\UserData\\*\\Products\\' + $pk + '\\InstallProperties') -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($ip) { $msiLocalPackage = [string]$ip.LocalPackage }
    }
  }
  [pscustomobject]@{ name=[string]$_.DisplayName; version=[string]$_.DisplayVersion; publisher=[string]$_.Publisher; key=[string]$_.PSChildName; registryPath=[string]$_.PSPath; installLocation=[string]$_.InstallLocation; uninstallString=[string]$_.UninstallString; quietUninstallString=[string]$_.QuietUninstallString; windowsInstaller=[int]$_.WindowsInstaller; noRemove=[int]$_.NoRemove; displayIcon=[string]$_.DisplayIcon; msiRegistered=$msiRegistered; msiLocalPackage=$msiLocalPackage } } })
$sortedApps = @($apps | Sort-Object name,key -Unique)
if ($sortedApps.Count -eq 0) { $json = '[]' } else { $json = ConvertTo-Json -InputObject $sortedApps -Depth 4 -Compress }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)`;
  const result = await runPowerShell(script, 90000, 2 * 1024 * 1024, operationId);
  if (!result.ok) {
    const diagnostic = describeWinGetExitCode(result.code) || result.message;
    return { ok: false, items: [], message: cleanPowerShellDiagnostics(result.stderr || result.output) || diagnostic || 'Windows uninstall registry scan failed.' };
  }
  const decoded = extractPowerShellJson(result);
  if (!decoded.ok) return { ok: false, items: [], message: 'Windows completed the uninstall-registry scan but did not return a valid structured inventory. PowerShell diagnostics were excluded from the JSON channel.' };
  const parsed = decoded.value;
  const values = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
  return {
    ok: true,
    items: values.filter((x) => x && x.name).map((x) => ({
      name: String(x.name).trim(),
      version: String(x.version || '').trim() || 'Unknown',
      publisher: String(x.publisher || '').trim(),
      registryKey: String(x.key || ''),
      registryPath: String(x.registryPath || ''),
      installLocation: String(x.installLocation || ''),
      uninstallString: String(x.uninstallString || ''),
      quietUninstallString: String(x.quietUninstallString || ''),
      windowsInstaller: Number(x.windowsInstaller || 0),
      noRemove: Number(x.noRemove || 0),
      displayIcon: String(x.displayIcon || ''),
      msiRegistered: typeof x.msiRegistered === 'boolean' ? x.msiRegistered : null,
      msiLocalPackage: String(x.msiLocalPackage || '')
    }))
  };
}

async function scanWinget(mode) {
  ensureWindows();
  const args = mode === 'updates'
    ? ['list', '--upgrade-available', '--accept-source-agreements', '--disable-interactivity']
    : ['list', '--accept-source-agreements', '--disable-interactivity', '--include-unknown'];
  let result = await runProcess('winget.exe', args, { timeout: 120000, maxOutput: 2 * 1024 * 1024 });
  let compatibilityFallback = false;
  if (!result.ok && mode === 'installed' && isWinGetInvalidArguments(result)) {
    // Older App Installer/WinGet builds may reject optional switches. Retry
    // progressively without them before falling back to the Windows registry.
    const compatibilityAttempts = [
      ['list', '--accept-source-agreements', '--disable-interactivity'],
      ['list', '--accept-source-agreements'],
      ['list']
    ];
    for (const fallbackArgs of compatibilityAttempts) {
      const fallback = await runProcess('winget.exe', fallbackArgs, { timeout: 90000, maxOutput: 2 * 1024 * 1024 });
      if (fallback.ok) { result = fallback; compatibilityFallback = true; break; }
      result = { ...fallback, message: describeWinGetExitCode(fallback.code) || fallback.message };
      if (!isWinGetInvalidArguments(fallback)) break;
    }
  }
  if (!result.ok && mode === 'updates') {
    return { ok: false, message: result.message || 'WinGet update inventory failed. Update App Installer and try again.', output: result.output, items: [] };
  }
  let items = result.ok ? parseWingetTable(result.output) : [];
  let registryMessage = '';
  if (mode === 'installed') {
    // The update query is a second, independently formatted source of package IDs.
    // It also lets the UI attach actionable IDs when the full-list table changes format.
    let updateItems = [];
    const updateResult = await runProcess('winget.exe', ['list', '--upgrade-available', '--accept-source-agreements', '--disable-interactivity'], { timeout: 120000, maxOutput: 2 * 1024 * 1024 });
    if (updateResult.ok) updateItems = parseWingetTable(updateResult.output);
    lastKnownRegistryEntries.clear();
    const [registry, startApps] = await Promise.all([scanRegistryInstalledApps(), scanStartApps()]);
    lastStartApps = startApps;
    if (registry.ok) {
      registry.items = registry.items.map((entry) => {
        const uninstaller = resolveRegistryUninstaller(entry);
        let health = assessRegistryEntryHealth(entry);
        // Entries the user marked as "not broken" (false positives) are left alone until they undo that.
        if (health.broken && isBrokenIgnored(entry.registryPath)) health = { ...health, broken: false, brokenIgnored: true };
        const fullEntry = { ...entry, ...uninstaller, ...health };
        if (entry.registryPath) lastKnownRegistryEntries.set(entry.registryPath, fullEntry);
        return { name: entry.name, version: entry.version, publisher: entry.publisher, registryKey: entry.registryKey, registryPath: entry.registryPath, installLocation: entry.installLocation || '', displayIcon: entry.displayIcon || '', canUninstall: Boolean(uninstaller.canUninstall) && !health.broken, usesQuietUninstaller: Boolean(uninstaller.usesQuietUninstaller), broken: health.broken, brokenIgnored: Boolean(health.brokenIgnored), brokenReason: health.brokenReason || '' };
      });
      const known = new Map();
      for (const item of [...items, ...updateItems]) {
        const key = normalizeInstalledName(item.name);
        if (key && !known.has(key)) known.set(key, item);
      }
      const merged = new Map();
      for (const item of [...items, ...updateItems]) {
        const key = item.id ? `id:${item.id.toLowerCase()}` : `name:${normalizeInstalledName(item.name)}`;
        if (!merged.has(key)) merged.set(key, item);
      }
      for (const appItem of registry.items) {
        const key = normalizeInstalledName(appItem.name);
        const match = known.get(key);
        const id = match?.id || null;
        const entry = { ...appItem, id, available: match?.available || null, source: match?.source || (id ? 'WinGet' : 'Windows registry'), catalogId: null };
        const catalogMatch = catalog.apps.find((x) => x.installId && id && x.installId.toLowerCase() === id.toLowerCase());
        entry.catalogId = catalogMatch?.id || null;
        entry.catalogName = catalogMatch?.name || null;
        entry.rollbackVersion = id ? getRollbackVersion(id) : null;
        const mergeKey = id ? `id:${id.toLowerCase()}` : `name:${key}`;
        if (!merged.has(mergeKey)) merged.set(mergeKey, entry);
        else if (id) {
          const existing = merged.get(mergeKey);
          merged.set(mergeKey, { ...entry, ...existing, name: existing.name || entry.name, version: existing.version && existing.version !== 'Unknown' ? existing.version : entry.version });
        }
      }
      items = [...merged.values()].filter((x) => x.name).sort((a,b) => a.name.localeCompare(b.name));
    } else {
      registryMessage = registry.message || 'Windows registry fallback was unavailable.';
    }
    if ((!result.ok || !items.length) && !registry.ok && !items.length) {
      const wingetFailure = !result.ok
        ? (describeWinGetExitCode(result.code) || result.message || 'WinGet inventory failed.')
        : 'WinGet completed but returned no parseable installed-app records.';
      return { ok: false, message: `${wingetFailure} ${registryMessage || 'Windows registry fallback failed.'} Update App Installer and try scanning again.`.trim(), output: cleanPowerShellDiagnostics([result.output, result.stderr].filter(Boolean).join('\n')), items: [] };
    }
  }
  for (const item of items) if (item.id) lastKnownPackageIds.add(item.id.toLowerCase());
  if (mode === 'installed') lastLaunchTargets.clear();
  const catalogNameIndex = buildCatalogNameIndex(catalog.apps);
  const enriched = items.map((item) => {
    const byId = catalog.apps.find((appItem) => appItem.installId && item.id && appItem.installId.toLowerCase() === item.id.toLowerCase());
    // Older or differently named copies (no WinGet ID, version in the name, publisher prefix) match by name key.
    const byNameId = !byId && !item.catalogId ? catalogIdForInstalled(item, catalogNameIndex) : null;
    const match = byId || (byNameId ? catalog.apps.find((a) => a.id === byNameId) : null);
    const recordedPath = item.id ? getRecordedInstallPath(item.id) : null;
    const pathCandidates = [item.installLocation, recordedPath].filter((value) => typeof value === 'string' && value.trim());
    const existingPath = pathCandidates.find((value) => { try { return fs.existsSync(value); } catch { return false; } }) || null;
    const reportedPath = existingPath || pathCandidates[0] || null;
    return {
      ...item,
      installLocation: reportedPath,
      installationPathMissing: Boolean(pathCandidates.length && !existingPath),
      catalogId: item.catalogId || match?.id || null,
      catalogName: item.catalogName || match?.name || null,
      rollbackVersion: item.rollbackVersion || (item.id ? getRollbackVersion(item.id) : null),
      ...(mode === 'installed' ? installedExtras(item, reportedPath) : {})
    };
  });
  if (mode === 'installed') enriched.push(...startMenuOnlyEntries(enriched, catalogNameIndex));
  const message = mode === 'installed'
    ? `${enriched.length} installed application(s) found (WinGet matches and Windows uninstall registry).${compatibilityFallback ? ' Used a compatibility command because this WinGet version rejected one of the optional list switches.' : ''}${!result.ok ? ' WinGet could not provide the full package list; some registry-only entries may not have WinGet update or repair actions.' : ''}${registryMessage ? ` Registry fallback: ${registryMessage}` : ''}`
    : `${enriched.length} update(s) available according to WinGet.`;
  return { ok: true, items: enriched, output: result.output, message };
}

function validGroupId(groupId) {
  return typeof groupId === 'string' && /^[A-Za-z0-9_-]{6,100}$/.test(groupId);
}

function powershellLiteral(value) {
  // PowerShell also accepts the typographic quotes ‘ ’ ‚ ‛ as single quotes, so a program name
  // such as "Bob’s Tool" could otherwise close the literal early. Each one is doubled, and
  // NUL characters (which can truncate a command line) are dropped.
  return `'${String(value).replace(/\u0000/g, '').replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
}

function checkHttpsUrl(urlString, redirects = 0, method = 'HEAD') {
  return new Promise((resolve) => {
    let target;
    try { target = new URL(String(urlString || '')); } catch { resolve({ reachable: false, message: 'Invalid publisher URL.' }); return; }
    if (target.protocol !== 'https:') { resolve({ reachable: false, message: 'Only HTTPS publisher pages are checked.' }); return; }
    const headers = { 'User-Agent': 'OpenCrate-LinkHealth/1.1.3', 'Accept': 'text/html,application/xhtml+xml,*/*' };
    if (method === 'GET') headers.Range = 'bytes=0-0';
    const request = https.request(target, { method, timeout: 8500, headers }, (response) => {
      const status = response.statusCode || 0;
      const location = response.headers.location;
      response.destroy(); // Only response headers are needed; do not download publisher pages.
      if ([301, 302, 303, 307, 308].includes(status) && location && redirects < 3) {
        try {
          const next = new URL(location, target).toString();
          checkHttpsUrl(next, redirects + 1, method).then(resolve);
        } catch { resolve({ reachable: false, statusCode: status, message: 'Publisher returned an invalid redirect.' }); }
        return;
      }
      // Some publisher/CDN front ends reject HEAD. Retry a one-byte GET before declaring failure.
      if (method === 'HEAD' && [403, 405, 501].includes(status)) {
        checkHttpsUrl(target.toString(), redirects, 'GET').then(resolve); return;
      }
      const reachable = status >= 200 && status < 400;
      const blocked = [401, 403, 429].includes(status);
      resolve({ reachable, statusCode: status, finalUrl: target.toString(), message: reachable ? `HTTP ${status}` : (blocked ? `Publisher/CDN returned HTTP ${status}; automated checks may be blocked or rate-limited.` : `Publisher page returned HTTP ${status || 'unknown'}.`) });
    });
    request.on('timeout', () => { request.destroy(new Error('Request timed out.')); });
    request.on('error', (error) => resolve({ reachable: false, message: error.message || 'Network request failed.' }));
    request.end();
  });
}

handleIpc('app:check-source', async (_event, appId) => {
  const item = catalog.apps.find((entry) => entry.id === appId);
  if (!item) return { ok: false, message: 'Unknown catalog entry.' };
  const website = await checkHttpsUrl(item.website);
  let packageCheck = { checked: false, available: null, message: 'This item uses a publisher download rather than WinGet.' };
  if (item.installId && !item.manual && process.platform === 'win32') {
    const result = await runProcess('winget.exe', ['show', '--id', item.installId, '--exact', '--source', 'winget', '--disable-interactivity', '--accept-source-agreements'], { timeout: 90000 });
    packageCheck = { checked: true, available: result.ok, message: result.ok ? 'WinGet package is currently discoverable.' : `WinGet could not verify this package. It may be offline, renamed, deprecated or unavailable in the current source. ${result.message || ''}` };
  }
  return { ok: Boolean(website.reachable || packageCheck.available), appId, website, websiteUrl: website.finalUrl || item.website, package: packageCheck };
});

function projectRootForRepair() { return path.resolve(path.dirname(__dirname)); }
function repairCheck(name, ok, detail, severity = 'error') { return { name, ok: Boolean(ok), detail, severity: ok ? 'ok' : severity }; }
handleIpc('app:repair', async () => {
  const checks = [];
  const manifestPath = path.join(__dirname, 'integrity.json');
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); checks.push(repairCheck('Integrity manifest', true, 'SHA-256 manifest is present and readable.')); }
  catch (error) { checks.push(repairCheck('Integrity manifest', false, `Missing or unreadable: ${error.message}`)); }
  const expectedRuntimeFiles = ['main.js', 'preload.js', 'renderer.js', 'i18n.js', 'locales/el.js', 'locales/es.js', 'index.html', 'styles.css', 'catalog.json', 'catalog-linux.json', 'linux-backend.js', 'linux-system.js', 'windows-system.js', 'assets/opencrate.ico', 'assets/opencrate.png', 'assets/opencrate-64.png', 'assets/opencrate-tray.png', '../package.json'];
  const manifestFormatOk = Boolean(manifest && manifest.algorithm === 'sha256' && manifest.version === app.getVersion() && manifest.files && typeof manifest.files === 'object');
  checks.push(repairCheck('Integrity manifest format', manifestFormatOk, manifestFormatOk ? `SHA-256 manifest for OpenCrate ${manifest.version}.` : 'Manifest version, algorithm or file map is invalid. Extract a fresh release ZIP.'));
  const checkedFiles = { ...(manifest?.files || {}) };
  if (!app.isPackaged) Object.assign(checkedFiles, manifest?.sourceFiles || {});
  const expectedSourceFiles = ['../start-opencrate.sh', '../START-OPENCRATE.bat', '../INSTALL-DEPENDENCIES.bat', '../INSTALL-DEPENDENCIES.ps1', '../REPAIR-OPENCRATE.bat', '../REPAIR-OPENCRATE.ps1', '../CHECK-OPENCRATE.bat', '../BUILD-WINDOWS-INSTALLERS.bat', '../.github/workflows/windows-release.yml', '../build/installer.nsh', '../assets/opencrate.ico', '../assets/opencrate.png', '../README.md', '../QUICKSTART.md', '../CHANGELOG.md', '../CATALOG-SOURCES.md', '../RELEASE-GUIDE.md', '../PACKAGE-DOWNLOAD-RELIABILITY.md', '../WINDOWS-RELIABILITY-TESTS.md', '../LICENSE', '../scripts/ci-build.ps1', '../scripts/verify-signatures.ps1', '../scripts/build-signed.ps1', '../scripts/make-winget-manifest.js', '../docs/WINDOWS-TRUST.md', '../docs/RELEASE-NOTES-TEMPLATE.md'];
  const missingManifestEntries = expectedRuntimeFiles.filter((relative) => !Object.prototype.hasOwnProperty.call(checkedFiles, relative));
  const missingSourceManifestEntries = !app.isPackaged ? expectedSourceFiles.filter((relative) => !Object.prototype.hasOwnProperty.call(manifest?.sourceFiles || {}, relative)) : [];
  checks.push(repairCheck('Integrity coverage', missingManifestEntries.length === 0 && missingSourceManifestEntries.length === 0, [...missingManifestEntries, ...missingSourceManifestEntries].length ? `Files are not covered by the manifest: ${[...missingManifestEntries, ...missingSourceManifestEntries].join(', ')}.` : `${expectedRuntimeFiles.length} runtime files${app.isPackaged ? '' : ` and ${expectedSourceFiles.length} source support files`} are covered by SHA-256 checks.`));
  const projectRoot = projectRootForRepair();
  for (const [relative, expected] of Object.entries(checkedFiles)) {
    const absolute = path.resolve(__dirname, relative);
    const insideProject = absolute === projectRoot || absolute.startsWith(`${projectRoot}${path.sep}`);
    let ok = false; let detail = 'File is missing.';
    if (!insideProject) detail = 'Manifest path escapes the OpenCrate project directory and was refused.';
    else {
      try { const data = fs.readFileSync(absolute); const actual = createHash('sha256').update(data).digest('hex'); ok = actual === expected; detail = ok ? 'File checksum matches the release manifest.' : 'File checksum differs from the release manifest; extract a fresh release ZIP.'; }
      catch (error) { detail = `Could not read file: ${error.message}`; }
    }
    checks.push(repairCheck(`File · ${relative}`, ok, detail));
  }
  for (const relative of ['main.js', 'preload.js', 'renderer.js', 'i18n.js', 'linux-backend.js', 'linux-system.js', 'windows-system.js', 'locales/el.js', 'locales/es.js']) {
    try { new vm.Script(fs.readFileSync(path.join(__dirname, relative), 'utf8'), { filename: relative }); checks.push(repairCheck(`JavaScript syntax · ${relative}`, true, 'Parsed successfully.')); }
    catch (error) { checks.push(repairCheck(`JavaScript syntax · ${relative}`, false, error.message)); }
  }
  let localCatalog = null;
  try {
    localCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, IS_LINUX ? 'catalog-linux.json' : 'catalog.json'), 'utf8'));
    const ids = localCatalog.apps.map((item) => item.id);
    const appIds = new Set(ids);
    const browserExtensions = Array.isArray(localCatalog.browserExtensions) ? localCatalog.browserExtensions : [];
    const extensionIds = browserExtensions.map((item) => item.id);
    const allIds = new Set([...ids, ...extensionIds]);
    const uniqueOk = allIds.size === ids.length + extensionIds.length;
    const categoryIds = new Set((localCatalog.categories || []).map((item) => item.id));
    const invalidCategories = localCatalog.apps.filter((item) => !categoryIds.has(item.category)).length;
    const invalidWebsites = localCatalog.apps.filter((item) => { try { return new URL(item.website).protocol !== 'https:'; } catch { return true; } }).length;
    const supportedBrowserIds = new Set(['firefox', 'chrome', 'edge', 'brave', 'vivaldi', 'opera']);
    const invalidBrowserExtensions = browserExtensions.filter((item) => {
      const hasRequiredFields = ['id', 'name', 'publisher', 'description', 'website'].every((field) => typeof item[field] === 'string' && item[field].trim());
      let secureWebsite = false;
      try { secureWebsite = new URL(item.website).protocol === 'https:'; } catch { /* invalid URL */ }
      const browserList = Array.isArray(item.browsers) ? item.browsers : [];
      const validBrowsers = browserList.length > 0 && browserList.every((browser) => supportedBrowserIds.has(browser));
      return !hasRequiredFields || !secureWebsite || item.category !== 'browser-extensions' || !validBrowsers;
    }).length;
    const missingBrowserCategory = categoryIds.has('browser-extensions') ? 0 : 1;
    const missingTargets = Object.values(localCatalog.recommendations || {}).flat().filter((pick) => pick.type === 'app' && pick.target && !appIds.has(pick.target)).length;
    const unknownRecommendationOwners = Object.keys(localCatalog.recommendations || {}).filter((id) => !appIds.has(id)).length;
    const invalidResources = (localCatalog.resources || []).filter((item) => { try { return new URL(item.url).protocol !== 'https:'; } catch { return true; } }).length;
    const LICENSES = new Set(['open-source', 'free', 'freemium', 'paid']);
    const invalidRanks = [...(localCatalog.apps || []), ...browserExtensions].filter((item) => !Number.isInteger(item.popularity) || item.popularity < 0 || item.popularity > 100 || !LICENSES.has(item.license)).length;
    const catalogOk = invalidRanks === 0 && uniqueOk && invalidCategories === 0 && invalidWebsites === 0 && invalidBrowserExtensions === 0 && missingBrowserCategory === 0 && missingTargets === 0 && unknownRecommendationOwners === 0 && invalidResources === 0;
    checks.push(repairCheck('Catalog data', catalogOk, `${ids.length} apps · ${browserExtensions.length} browser plugins · ${allIds.size} unique IDs · ${invalidCategories} invalid app categories · ${invalidWebsites} invalid app URLs · ${invalidBrowserExtensions} invalid browser-plugin entries · ${missingBrowserCategory} missing browser category · ${missingTargets} broken companion targets · ${unknownRecommendationOwners} unknown recommendation owners · ${invalidResources} invalid resources · ${invalidRanks} missing popularity/licence entries.`));
  } catch (error) { checks.push(repairCheck('Catalog data', false, error.message)); }
  try {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const foundIds = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
    const duplicates = foundIds.filter((id, index) => foundIds.indexOf(id) !== index);
    const required = ['repair-opencrate', 'repair-dependencies', 'uninstall-opencrate', 'uninstall-backdrop', 'uninstall-keep-settings', 'uninstall-remove-program', 'uninstall-confirm', 'uninstall-close', 'uninstall-cancel', 'community-discord', 'community-open-invite', 'community-copy-invite', 'app-update-check', 'save-appearance', 'discard-appearance', 'settings-unsaved-backdrop', 'settings-save-leave', 'settings-leave-discard', 'settings-stay', 'watch-welcome-guide', 'welcome-tour-backdrop', 'welcome-tour-spotlight', 'welcome-tour-dialog', 'welcome-tour-count', 'welcome-tour-progress-fill', 'welcome-tour-icon', 'welcome-tour-kicker', 'welcome-tour-title', 'welcome-tour-body', 'welcome-tour-next', 'welcome-tour-back', 'welcome-tour-skip', 'welcome-tour-close', 'move-local-data', 'local-data-path', 'local-data-status', 'path-mode-grouped', 'grouped-assignments', 'grouped-unassigned-summary', 'install-folder-groups', 'add-install-folder', 'installed-toolbar', 'installed-history', 'scan-banner', 'installed-subtabs', 'installed-updates', 'updates-list', 'update-selected', 'installed-companions', 'modal-choice-row', 'modal-choice-select', 'console-enabled-toggle', 'sidebar-categories', 'profiles-toggle', 'plan-basket-toggle', 'notify-complete-toggle', 'chime-complete-toggle', 'drawer-minimize', 'drawer-drag-handle', 'drawer-kicker', 'cleanup-panel', 'cleanup-list', 'cleanup-scan', 'cleanup-run', 'prefs-panel', 'prefs-grid', 'dns-select', 'mpo-select', 'power-plan-add', 'toasts-toggle', 'shortcut-list', 'shortcuts-reset', 'about-guide', 'experience-select', 'download-counts-toggle', 'app-update-mode', 'app-update-install', 'experience-backdrop', 'leftovers-dialog', 'extension-dialog', 'focus-overlay', 'reinstall-dialog', 'fix-broken', 'broken-dialog', 'monkey-toggle', 'auto-clean-trigger', 'cleanup-due', 'close-action-select', 'auto-groups', 'auto-group-new', 'repair-toggle', 'repair-panel', 'plan-clear-all', 'tuneup-tabs', 'tuneup-panel-cleanup', 'tuneup-panel-tweaks', 'tuneup-panel-prefs', 'sort-select', 'sort-direction', 'filters-toggle', 'filters-pop', 'filters-reset'];
    const missing = required.filter((id) => !foundIds.includes(id));
    checks.push(repairCheck('Interface wiring', duplicates.length === 0 && missing.length === 0, `${duplicates.length} duplicate HTML ID(s) · ${missing.length} required control(s) missing${missing.length ? `: ${missing.join(', ')}` : ''}.`));
  } catch (error) { checks.push(repairCheck('Interface wiring', false, error.message)); }
  const pkgPath = path.join(projectRootForRepair(), 'package.json');
  try { const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); checks.push(repairCheck('Package metadata', pkg.name === 'opencrate' && pkg.version === app.getVersion(), `Project ${pkg.name || 'unknown'} v${pkg.version || 'unknown'} · running Electron app v${app.getVersion()}.`)); }
  catch (error) { checks.push(repairCheck('Package metadata', false, error.message)); }
  const activeDataRoot = path.dirname(storePath || path.join(app.getPath('userData'), 'opencrate-data.json'));
  const writeProbe = path.join(activeDataRoot, `.repair-probe-${randomUUID()}`);
  try { fs.mkdirSync(activeDataRoot, { recursive: true }); fs.writeFileSync(writeProbe, 'ok'); fs.unlinkSync(writeProbe); checks.push(repairCheck('Local data folder', true, 'OpenCrate can read and write its per-user data folder.')); }
  catch (error) { checks.push(repairCheck('Local data folder', false, error.message)); }
  if (storeLoadIssue) {
    try {
      if (fs.existsSync(storePath)) fs.copyFileSync(storePath, `${storePath}.corrupt-${Date.now()}.bak`);
      store = defaultStore(); saveStore(); storeLoadIssue = null;
      checks.push(repairCheck('Local settings file', true, 'Corrupted settings were backed up and a clean default store was created.', 'warning'));
    } catch (error) { checks.push(repairCheck('Local settings file', false, `Could not repair local settings: ${error.message}`)); }
  } else checks.push(repairCheck('Local settings file', true, 'Settings file loaded successfully.'));
  if (process.platform === 'win32') {
    const wingetResult = await runProcess('winget.exe', ['--version'], { timeout: 15000 });
    checks.push(repairCheck('Windows Package Manager', wingetResult.ok, wingetResult.ok ? `WinGet ${(wingetResult.output || '').trim().split(/\r?\n/)[0]} is available.` : 'WinGet is unavailable. Install or repair Microsoft App Installer from Microsoft Store.', 'warning'));
    if (app.isPackaged) {
      // Informational unless the signature is broken (which would mean the file was altered).
      const sig = await readAuthenticode(process.execPath);
      const who = signerCommonName(sig.subject);
      if (sig.status === 'Valid') checks.push(repairCheck('Code signature', true, `OpenCrate.exe is signed by ${who}${sig.timestamped ? ' (timestamped)' : ''}.`));
      else if (sig.status === 'NotSigned') checks.push(repairCheck('Code signature', true, 'This build is not code-signed, so Windows SmartScreen may warn when the installer is first downloaded. The file checks above still confirm nothing was altered.'));
      else if (sig.status === 'HashMismatch' || sig.status === 'NotTrusted') checks.push(repairCheck('Code signature', false, `The signature of OpenCrate.exe is ${sig.status}. The file may have been altered — reinstall OpenCrate from the official GitHub releases page.`));
      else checks.push(repairCheck('Code signature', true, `Signature status: ${sig.status}.`));
    }
  } else if (IS_LINUX) {
    const sysInfo = linuxBackend().detect();
    checks.push(repairCheck('Linux distribution', sysInfo.supportLevel === 'full', linuxBackend().supportSummary(), sysInfo.supportLevel === 'none' ? 'error' : 'warning'));
    checks.push(repairCheck('Flatpak', sysInfo.tools.flatpak, sysInfo.tools.flatpak ? 'Flatpak is installed, so apps can be installed from Flathub.' : 'Flatpak is not installed. Linux tune-up → Optional settings → "Add the Flathub app store" sets it up.', 'warning'));
    checks.push(repairCheck('Administrator prompts (polkit)', sysInfo.tools.pkexec, sysInfo.tools.pkexec ? 'pkexec is available for password prompts.' : 'pkexec (polkit) was not found, so system packages and tweaks cannot ask for your password.', 'warning'));
  } else checks.push(repairCheck('Supported system', false, `OpenCrate installation features require Windows or Linux; detected ${process.platform}.`, 'warning'));
  if (!app.isPackaged) {
    const root = projectRootForRepair();
    const electronExe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
    const sourceSupportFiles = process.platform === 'win32' ? ['START-OPENCRATE.bat', 'INSTALL-DEPENDENCIES.bat', 'INSTALL-DEPENDENCIES.ps1', 'REPAIR-OPENCRATE.bat', 'REPAIR-OPENCRATE.ps1', 'CHECK-OPENCRATE.bat', 'assets/opencrate.ico', 'assets/opencrate.png'] : ['start-opencrate.sh', 'assets/opencrate.png'];
    const missingSupportFiles = sourceSupportFiles.filter((relative) => !fs.existsSync(path.join(root, relative)));
    checks.push(repairCheck('Source launcher & assets', missingSupportFiles.length === 0, missingSupportFiles.length ? `Missing: ${missingSupportFiles.join(', ')}.` : `${sourceSupportFiles.length} launcher, repair and icon files are present.`));
    checks.push(repairCheck('Electron runtime', fs.existsSync(electronExe), fs.existsSync(electronExe) ? 'Local Electron runtime is present.' : (process.platform === 'win32' ? 'Electron runtime is missing. Run INSTALL-DEPENDENCIES.bat or Repair dependencies.' : 'Electron runtime is missing. Run ./start-opencrate.sh (it installs dependencies) or npm install.'), 'warning'));
  } else checks.push(repairCheck('Electron runtime', true, `Packaged runtime ${process.versions.electron || 'available'} is running.`));
  const failed = checks.filter((entry) => !entry.ok);
  const ok = failed.length === 0;
  return { ok, checks, summary: ok ? `All ${checks.length} checks passed.` : `${failed.length} of ${checks.length} checks need attention. See the details below.` };
});

handleIpc('app:repair-dependencies', async () => {
  if (app.isPackaged) return { ok: false, message: 'This packaged build already includes its Electron runtime. Use the official OpenCrate installer again to repair damaged packaged files.' };
  const root = projectRootForRepair();
  const script = path.join(root, 'REPAIR-OPENCRATE.bat');
  if (!fs.existsSync(script)) return { ok: false, message: 'The bundled dependency-repair script is missing. Extract a fresh OpenCrate release.' };
  const error = await shell.openPath(script);
  return error ? { ok: false, message: error } : { ok: true, message: 'Dependency repair script opened. Follow its instructions in the new terminal window.' };
});

function isOpenCrateOwnedFolder(folder) {
  const base = path.basename(path.resolve(folder));
  return /^opencrate(?:[- _].*)?$/i.test(base);
}

function getVerifiedProgramRoot() {
  try {
    let root;
    if (app.isPackaged) {
      root = path.resolve(path.dirname(process.execPath));
      const executableName = path.basename(process.execPath).toLowerCase();
      if (executableName !== 'opencrate.exe' || !fs.existsSync(path.join(root, 'resources', 'app.asar'))) return null;
    } else {
      root = path.resolve(app.getAppPath());
      const packageFile = path.join(root, 'package.json');
      const mainFile = path.join(root, 'src', 'main.js');
      const pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
      if (pkg.name !== 'opencrate' || pkg.main !== 'src/main.js' || !fs.existsSync(mainFile)) return null;
    }
    const stats = fs.lstatSync(root);
    if (stats.isSymbolicLink() || !stats.isDirectory() || !isOpenCrateOwnedFolder(root)) return null;
    const forbidden = [path.parse(root).root, app.getPath('home'), app.getPath('appData'), app.getPath('userData'), process.env.WINDIR || 'C:\\Windows'];
    if (forbidden.some((folder) => path.resolve(folder).toLowerCase() === root.toLowerCase())) return null;
    return root;
  } catch { return null; }
}

function getVerifiedUserDataRoot() {
  try {
    const root = path.resolve(path.dirname(storePath || path.join(app.getPath('userData'), 'opencrate-data.json')));
    const appData = path.resolve(app.getPath('appData'));
    const defaultRoot = path.join(appData, 'OpenCrate');
    const marker = path.join(root, '.opencrate-data-root');
    const isDefault = root.toLowerCase() === defaultRoot.toLowerCase();
    const isMarkedCustom = fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').startsWith('OpenCrate user data root');
    const forbidden = [path.parse(root).root, app.getPath('home'), appData, process.env.WINDIR || 'C:\\Windows'];
    if (forbidden.some((x) => path.resolve(x).toLowerCase() === root.toLowerCase())) return null;
    if (!isDefault && !isMarkedCustom) return null;
    return root;
  } catch { return null; }
}

// OpenCrate's MSI upgrade code (package.json → build.msi.upgradeCode). Windows
// Installer uses it to find every installed OpenCrate product code.
const OPENCRATE_MSI_UPGRADE_CODE = '{82D53C40-4A95-46A7-8B12-A48D4B0A75C1}';

// Cleanup script run by Windows PowerShell after OpenCrate exits. It contains
// no interpolated values: every setting is read from a JSON payload file.
const UNINSTALL_SCRIPT = String.raw`param([Parameter(Mandatory = $true)][string]$PayloadPath)
$ErrorActionPreference = 'Stop'
$failed = $null
$cancelled = $false
$keep = $false
$removedProgram = $false
$programRequested = $false
$notes = New-Object System.Collections.Generic.List[string]
$logPath = Join-Path ([IO.Path]::GetTempPath()) 'OpenCrate-uninstall.log'
$transcript = $false
try { Start-Transcript -LiteralPath $logPath -Force | Out-Null; $transcript = $true } catch { }
$data = $null
try {
  $data = [IO.File]::ReadAllText($PayloadPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  # Tell OpenCrate that cleanup is running; OpenCrate only closes after this file appears.
  [IO.File]::WriteAllText([string]$data.startedMarker, 'started')
  $keep = [bool]$data.keepSettings
  $root = [string]$data.programRoot
  $programRequested = [bool]$root
  $owner = [int]$data.pid

  Write-Output ('Waiting for OpenCrate (process ' + $owner + ') to close...')
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Process -Id $owner -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 300 }

  if ($root) {
    $root = $root.TrimEnd('\')
    $prefix = $root + '\'
    if ([IO.Path]::GetFileName($root) -notmatch '(?i)^opencrate(?:[- _].*)?$') { throw 'Program directory failed the OpenCrate ownership check.' }

    # Wait for helper processes started from the program folder, then stop any that remain.
    $leftover = @()
    $deadline = (Get-Date).AddSeconds(20)
    do {
      $leftover = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { try { $_.Path -and $_.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } catch { $false } })
      if ($leftover.Count -eq 0) { break }
      Start-Sleep -Milliseconds 400
    } while ((Get-Date) -lt $deadline)
    foreach ($process in $leftover) { try { Stop-Process -Id $process.Id -Force -ErrorAction Stop } catch { } }

    if ([bool]$data.packaged) {
      # 1. Windows Installer (.msi) installs: remove through msiexec so Windows
      #    unregisters the product and its shortcuts and cannot self-repair it.
      $codes = New-Object System.Collections.Generic.List[string]
      try {
        $installer = New-Object -ComObject WindowsInstaller.Installer
        foreach ($code in @($installer.RelatedProducts([string]$data.upgradeCode))) {
          $value = [string]$code
          if ($value -and -not $codes.Contains($value)) { $codes.Add($value) }
        }
      } catch { $notes.Add('Windows Installer lookup: ' + $_.Exception.Message) }
      $uninstallKeys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
      foreach ($keyPath in $uninstallKeys) {
        foreach ($entry in @(Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue)) {
          if ([int]$entry.WindowsInstaller -ne 1) { continue }
          $productCode = [string]$entry.PSChildName
          if ($productCode -notmatch '^\{[0-9A-Fa-f-]{36}\}$' -or $codes.Contains($productCode)) { continue }
          $location = ([string]$entry.InstallLocation).TrimEnd('\')
          $sameFolder = $location -and ($location -ieq $root)
          $sameProduct = ([string]$entry.DisplayName -match '^OpenCrate(?: [0-9][0-9.]*)?$') -and ([string]$entry.Publisher -match 'Vasilakious')
          if ($sameFolder -or $sameProduct) { $codes.Add($productCode) }
        }
      }
      $msiexec = Join-Path $env:SystemRoot 'System32\msiexec.exe'
      foreach ($code in $codes) {
        Write-Output ('Removing Windows Installer product ' + $code)
        $run = Start-Process -FilePath $msiexec -ArgumentList @('/x', $code, '/passive', '/norestart') -Wait -PassThru
        $exit = [int]$run.ExitCode
        Write-Output ('msiexec exit code: ' + $exit)
        if ($exit -eq 1602) { $cancelled = $true; throw 'The uninstall was cancelled in Windows Installer.' }
        if (@(0, 1605, 1614, 1641, 3010) -notcontains $exit) { throw ('Windows Installer could not remove OpenCrate (exit code ' + $exit + ').') }
        $removedProgram = $true
      }

      # 2. Setup (.exe / NSIS) installs: run the bundled uninstaller in place
      #    ("_?=" makes it finish before returning) so its registration is removed too.
      $nsis = Join-Path $root 'Uninstall OpenCrate.exe'
      if (Test-Path -LiteralPath $nsis) {
        Write-Output 'Running the OpenCrate setup uninstaller'
        $run = Start-Process -FilePath $nsis -ArgumentList @('/S', ('_?=' + $root)) -Wait -PassThru
        $exit = [int]$run.ExitCode
        Write-Output ('Setup uninstaller exit code: ' + $exit)
        if ($exit -ne 0) { $notes.Add('The setup uninstaller returned exit code ' + $exit + '; remaining files were removed directly.') }
        $removedProgram = $true
      }
    }

    # 3. Remove whatever is left of the program folder (portable/source copies, or leftovers).
    for ($i = 0; $i -lt 16; $i++) {
      if (-not (Test-Path -LiteralPath $root)) { break }
      try { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Milliseconds 750 }
    }
    if (Test-Path -LiteralPath $root) { throw ('OpenCrate program files could not be completely removed from ' + $root + '. Close any windows using that folder, then remove it manually or use Windows Settings > Apps.') }
    $removedProgram = $true

    # 4. Remove shortcuts that still point into the deleted folder.
    try {
      $shell = New-Object -ComObject WScript.Shell
      $folders = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('CommonPrograms')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
      foreach ($folder in $folders) {
        foreach ($link in @(Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File -Recurse -Depth 1 -ErrorAction SilentlyContinue)) {
          try {
            $target = [string]$shell.CreateShortcut($link.FullName).TargetPath
            if ($target -and $target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -and -not (Test-Path -LiteralPath $target)) { Remove-Item -LiteralPath $link.FullName -Force -ErrorAction Stop }
          } catch { }
        }
      }
    } catch { $notes.Add('Shortcut cleanup: ' + $_.Exception.Message) }
  }

  # 5. OpenCrate's own data folder (and verified backups from earlier data moves).
  $ud = [string]$data.userData
  if ($ud) {
    $marker = Join-Path $ud '.opencrate-data-root'
    $isDefault = (([IO.Path]::GetFileName($ud) -ieq 'OpenCrate') -and ([IO.Path]::GetDirectoryName($ud) -ieq [Environment]::GetFolderPath('ApplicationData')))
    $isMarked = ($isDefault -or ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw) -like 'OpenCrate user data root*')))
    if (-not $isMarked) { throw 'User-data directory failed the OpenCrate ownership check.' }
    for ($i = 0; $i -lt 8; $i++) {
      if (-not (Test-Path -LiteralPath $ud)) { break }
      try { Remove-Item -LiteralPath $ud -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Milliseconds 750 }
    }
    if (Test-Path -LiteralPath $ud) { throw ('OpenCrate settings could not be removed from ' + $ud + '. Remove that folder manually.') }
    foreach ($backup in @($data.backupDataPaths)) {
      $bp = [string]$backup
      if (-not $bp -or $bp -ieq $ud) { continue }
      $bm = Join-Path $bp '.opencrate-data-root'
      $backupMarked = ((Test-Path -LiteralPath $bm) -and ((Get-Content -LiteralPath $bm -Raw) -like 'OpenCrate user data root*'))
      if ($backupMarked -and (Test-Path -LiteralPath $bp)) { try { Remove-Item -LiteralPath $bp -Recurse -Force -ErrorAction Stop } catch { $notes.Add('Could not remove old data backup ' + $bp) } }
    }
    $config = [string]$data.dataLocationConfig
    if (-not $keep -and $config -and (Test-Path -LiteralPath $config)) { Remove-Item -LiteralPath $config -Force -ErrorAction SilentlyContinue }
    if ($keep) {
      New-Item -ItemType Directory -Path $ud -Force | Out-Null
      $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
      [IO.File]::WriteAllText((Join-Path $ud '.opencrate-data-root'), 'OpenCrate user data root', $utf8NoBom)
      [IO.File]::WriteAllText((Join-Path $ud 'opencrate-settings-preserved.json'), [string]$data.settingsJson, $utf8NoBom)
      if ($config) {
        $location = @{ path = $ud; backupPaths = @(); schemaVersion = 1 } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText($config, $location, $utf8NoBom)
      }
    }
  }
} catch { $failed = $_.Exception.Message; Write-Output ('FAILED: ' + $failed) }
finally {
  foreach ($note in $notes) { Write-Output ('Note: ' + $note) }
  if ($transcript) { try { Stop-Transcript | Out-Null } catch { } }
  $nl = [Environment]::NewLine
  if ($cancelled) {
    $title = 'OpenCrate uninstall cancelled'
    $text = 'The uninstall was cancelled. OpenCrate and your settings were left in place.'
    $icon = 'Information'
  } elseif ($failed) {
    $title = 'OpenCrate could not be fully removed'
    $text = 'OpenCrate could not finish every cleanup step:' + $nl + $nl + $failed + $nl + $nl + 'You can also remove OpenCrate from Windows Settings > Apps > Installed apps.' + $nl + 'Details were saved to:' + $nl + $logPath
    $icon = 'Warning'
  } else {
    $title = 'OpenCrate removed'
    $text = 'OpenCrate has been removed.'
    if ($programRequested) { $text += $nl + 'Program files and shortcuts were removed.' } else { $text += $nl + 'Program folder left in place, as requested.' }
    if ($keep) { $text += $nl + 'Your preferences were preserved for a future reinstall. Windows auto-start remains disabled.' } else { $text += $nl + 'Settings, history, cache and logs were removed.' }
    $icon = 'Information'
  }
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    # An invisible top-most owner keeps the result from opening behind other windows.
    $ownerForm = New-Object System.Windows.Forms.Form
    $ownerForm.TopMost = $true
    $ownerForm.ShowInTaskbar = $false
    $ownerForm.Opacity = 0
    $ownerForm.StartPosition = 'CenterScreen'
    $ownerForm.Size = New-Object System.Drawing.Size(1, 1)
    $ownerForm.Show()
    $ownerForm.Activate()
    [System.Windows.Forms.MessageBox]::Show($ownerForm, $text, $title, [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::$icon) | Out-Null
    $ownerForm.Close()
  } catch { }
  foreach ($file in @($PayloadPath, [string]$data.startedMarker)) { if ($file) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue } }
  foreach ($self in @($PSCommandPath, [string]$data.scriptPath)) { if ($self) { Remove-Item -LiteralPath $self -Force -ErrorAction SilentlyContinue } }
}
`;

handleIpc('app:uninstall', async (_event, options = {}) => {
  if (process.platform !== 'win32') return { ok: false, message: 'The OpenCrate uninstaller currently supports Windows only.' };
  if (activeProcesses.size || activeDownloads.size) return { ok: false, message: 'Wait for active installers or update operations to finish before uninstalling OpenCrate.' };
  const keepSettings = Boolean(options?.keepSettings);
  const removeProgramFiles = Boolean(options?.removeProgramFiles);
  const userData = getVerifiedUserDataRoot();
  if (!userData) return { ok: false, message: 'OpenCrate could not safely identify its own user-data folder. No files were removed.' };
  const programRoot = removeProgramFiles ? getVerifiedProgramRoot() : null;
  if (removeProgramFiles && !programRoot) return { ok: false, offerWindowsSettings: app.isPackaged, message: 'OpenCrate could not safely identify its own program folder. No files were removed. Use Windows Settings > Apps to uninstall it, or choose data-only cleanup.' };
  const preservedPreferences = {
    ...(store.preferences || defaultStore().preferences),
    // The old Windows startup registration points to the old executable path.
    startupUpdateCheckEnabled: false
  };
  // EXE (NSIS) installs: hand over to OpenCrate's own Windows uninstaller, the same one Windows
  // Settings runs. No PowerShell or script is involved, so security software and execution
  // policies cannot block it. installer.nsh removes or keeps the settings as chosen here.
  const nsisUninstaller = programRoot && app.isPackaged ? path.join(programRoot, 'Uninstall OpenCrate.exe') : null;
  if (nsisUninstaller && fs.existsSync(nsisUninstaller)) {
    const defaultData = path.join(app.getPath('appData'), 'OpenCrate');
    const movedData = path.resolve(userData).toLowerCase() !== path.resolve(defaultData).toLowerCase();
    try {
      const child = spawn(nsisUninstaller, [keepSettings ? '--keep-app-data' : '--delete-app-data'], { detached: true, stdio: 'ignore', windowsHide: false });
      const started = await new Promise((resolve) => { child.once('error', (error) => resolve(error)); child.once('spawn', () => resolve(true)); });
      if (started !== true) throw started;
      child.unref();
    } catch (error) {
      return { ok: false, offerWindowsSettings: true, message: `Windows did not start OpenCrate's uninstaller (${error.code || error.message}). Nothing was removed. You can uninstall OpenCrate from Windows Settings > Apps > Installed apps; it will ask whether to remove your settings too.` };
    }
    try { app.setLoginItemSettings({ openAtLogin: false, path: process.execPath, name: 'OpenCrate' }); store.preferences.startupUpdateCheckEnabled = false; saveStore(); } catch { /* best effort */ }
    setTimeout(() => app.quit(), 400);
    const message = keepSettings ? 'OpenCrate\'s uninstaller is opening and OpenCrate will now close. Follow the uninstaller to finish; your settings will be kept.'
      : movedData ? `OpenCrate's uninstaller is opening and OpenCrate will now close. Follow the uninstaller to finish. Your data folder was moved to ${userData}; delete that folder yourself afterwards.`
        : 'OpenCrate\'s uninstaller is opening and OpenCrate will now close. Follow the uninstaller to finish; your settings, history and logs will be removed too.';
    return { ok: true, message };
  }
  const id = randomUUID();
  const tempRoot = app.getPath('temp');
  const scriptPath = path.join(tempRoot, `OpenCrate-uninstall-${id}.ps1`);
  const payloadPath = path.join(tempRoot, `OpenCrate-uninstall-${id}.json`);
  const startedMarker = path.join(tempRoot, `OpenCrate-uninstall-${id}.started`);
  const errorLog = path.join(tempRoot, `OpenCrate-uninstall-${id}.error.txt`);
  const cleanupFiles = () => { for (const file of [scriptPath, payloadPath, startedMarker]) { try { fs.unlinkSync(file); } catch { /* not created */ } } };
  const payload = {
    pid: process.pid,
    userData,
    keepSettings,
    settingsJson: JSON.stringify({ preferences: preservedPreferences }),
    programRoot,
    packaged: app.isPackaged,
    upgradeCode: OPENCRATE_MSI_UPGRADE_CODE,
    dataLocationConfig: DATA_LOCATION_CONFIG,
    backupDataPaths: dataLocationBackupPaths,
    startedMarker,
    scriptPath
  };
  try {
    // UTF-8 with BOM so Windows PowerShell 5.1 never misreads the script in a non-English code page.
    fs.writeFileSync(scriptPath, `\ufeff${UNINSTALL_SCRIPT.replace(/\r?\n/g, '\r\n')}`, 'utf8');
    fs.writeFileSync(payloadPath, JSON.stringify(payload), 'utf8');
  } catch (error) {
    cleanupFiles();
    return { ok: false, message: `Could not prepare the uninstaller: ${error.message}` };
  }
  const blockedMessage = 'Windows did not start OpenCrate\'s cleanup script. PowerShell may be blocked by policy or security software. Nothing was removed. You can uninstall OpenCrate from Windows Settings > Apps > Installed apps; for the .exe version it asks whether to remove your settings too.';
  return new Promise((resolve) => {
    let settled = false;
    let poll = null;
    let child;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (poll) clearInterval(poll);
      resolve(result);
    };
    const fail = (message) => {
      killProcessTree(child); cleanupFiles();
      let detail = '';
      try { detail = fs.readFileSync(errorLog, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] || ''; } catch { /* no error was recorded */ }
      if (detail) appendUpdateLog(`Uninstall script did not start: ${detail}`);
      finish({ ok: false, offerWindowsSettings: app.isPackaged, message: detail ? `${message}\n\nWindows reported: ${detail.slice(0, 300)}` : message });
    };
    try {
      // The script is loaded as a script block rather than run as a .ps1 file: execution-policy
      // settings (including Group Policy ones) only apply to script files, and no
      // "-ExecutionPolicy Bypass -WindowStyle Hidden" switches are needed, which security software
      // often treats as suspicious. Errors that stop it from starting are written to errorLog.
      const wrapper = `try { $sb = [ScriptBlock]::Create([IO.File]::ReadAllText(${powershellLiteral(scriptPath)}, [Text.Encoding]::UTF8)); & $sb -PayloadPath ${powershellLiteral(payloadPath)} } catch { ($_ | Out-String) | Set-Content -LiteralPath ${powershellLiteral(errorLog)} -Encoding UTF8 }`;
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', wrapper], { windowsHide: true, detached: true, stdio: 'ignore' });
    } catch (error) { fail(`Could not launch the uninstaller: ${error.message}`); return; }
    child.once('error', (error) => fail(`Could not launch the uninstaller: ${error.message}`));
    // If the script exits without confirming that it started, it was blocked or failed to parse.
    child.once('exit', () => { if (!settled && !fs.existsSync(startedMarker)) fail(blockedMessage); });
    const startedAt = Date.now();
    // Only close OpenCrate once the cleanup script has confirmed it is running.
    poll = setInterval(() => {
      if (settled) return;
      if (fs.existsSync(startedMarker)) {
        try {
          app.setLoginItemSettings({ openAtLogin: false, path: process.execPath, name: 'OpenCrate' });
          store.preferences.startupUpdateCheckEnabled = false;
          saveStore();
        } catch { /* startup removal is best effort; cleanup still proceeds */ }
        child.unref();
        finish({ ok: true, message: 'The uninstaller is running. OpenCrate will now close; a Windows message will confirm when cleanup has finished.' });
        // Let the reply reach the window before quitting.
        setTimeout(() => app.quit(), 400);
      } else if (Date.now() - startedAt > 20000) {
        fail(blockedMessage);
      }
    }, 200);
  });
});

handleIpc('settings:move-data', async () => {
  ensureWindows();
  if (activeProcesses.size || activeDownloads.size) return { ok: false, message: 'Finish active installs or updates before moving OpenCrate data.' };
  const picked = await dialog.showOpenDialog(mainWindow, { title: 'Choose a parent folder for OpenCrate data', defaultPath: app.getPath('home'), properties: ['openDirectory', 'createDirectory'] });
  if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true, message: 'Data move cancelled.' };
  let source;
  let selectedParent;
  try {
    source = fs.realpathSync(path.dirname(storePath || path.join(app.getPath('userData'), 'opencrate-data.json')));
    selectedParent = fs.realpathSync(picked.filePaths[0]);
  } catch (error) {
    return { ok: false, message: `Could not access the selected folder: ${error.message}. Your original data folder has not been changed.` };
  }
  const target = path.resolve(selectedParent, 'OpenCrate');
  const staging = path.join(path.dirname(target), `.OpenCrate-move-${randomUUID()}`);
  let targetCreatedByMove = false;
  const protectedRoots = [app.getPath('appData'), process.env.WINDIR || 'C:\\Windows', process.env.ProgramFiles || 'C:\\Program Files', process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
  const insideProtectedRoot = protectedRoots.some((x) => { const root = path.resolve(x).toLowerCase(); const value = target.toLowerCase(); return value === root || value.startsWith(root + path.sep.toLowerCase()); });
  if (target.toLowerCase() === source.toLowerCase() || source.toLowerCase().startsWith(target.toLowerCase() + path.sep.toLowerCase()) || target.toLowerCase().startsWith(source.toLowerCase() + path.sep.toLowerCase())) return { ok: false, message: 'Choose a separate destination folder, not the current OpenCrate folder or one of its parents/children.' };
  if (target.toLowerCase() === path.resolve(app.getPath('home')).toLowerCase() || insideProtectedRoot) return { ok: false, message: 'That destination is a protected Windows or application-data location. Choose a normal data folder.' };
  try {
    if (fs.existsSync(target)) {
      const targetStats = fs.lstatSync(target);
      if (targetStats.isSymbolicLink() || !targetStats.isDirectory()) return { ok: false, message: 'The OpenCrate destination already exists and is not a normal folder. Choose another parent directory.' };
      if (fs.readdirSync(target).length) return { ok: false, message: 'The destination already contains files. Choose an empty parent folder or a different location; OpenCrate will not overwrite existing data.' };
    }
    fs.mkdirSync(staging, { recursive: false });
    const excluded = new Set(['cache', 'code cache', 'gpu cache', 'dawncache', 'shadercache', 'crashpad', 'temp']);
    const filter = (sourcePath) => {
      const base = path.basename(sourcePath).toLowerCase();
      try { if (fs.lstatSync(sourcePath).isSymbolicLink()) return false; } catch { return false; }
      if (excluded.has(base)) return false;
      if (/^(singletonlock|singletoncookie|singletonsock(et)?)$/i.test(base) || /\.lock$/i.test(base)) return false;
      return true;
    };
    await fs.promises.cp(source, staging, { recursive: true, force: false, errorOnExist: true, filter });
    fs.writeFileSync(path.join(staging, '.opencrate-data-root'), 'OpenCrate user data root\n', 'utf8');
    // Verify every copied file by relative path, size and SHA-256 before switching.
    const collect = (base, current = base, out = []) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (!filter(full)) continue;
        if (entry.isDirectory()) collect(base, full, out);
        else if (entry.isFile()) out.push(path.relative(base, full));
      }
      return out;
    };
    const files = collect(source);
    for (const rel of files) {
      const a = fs.readFileSync(path.join(source, rel));
      const b = fs.readFileSync(path.join(staging, rel));
      if (a.length !== b.length || createHash('sha256').update(a).digest('hex') !== createHash('sha256').update(b).digest('hex')) throw new Error(`Verification failed for ${rel}`);
    }
    if (fs.existsSync(target)) fs.rmdirSync(target); // only an empty directory is allowed here
    fs.renameSync(staging, target);
    targetCreatedByMove = true;
    const previousStorePath = storePath;
    try {
      storePath = path.join(target, 'opencrate-data.json');
      saveStore();
      let previousBackups = [];
      try { const oldConfig = JSON.parse(fs.readFileSync(DATA_LOCATION_CONFIG, 'utf8')); if (Array.isArray(oldConfig.backupPaths)) previousBackups = oldConfig.backupPaths.filter((value) => typeof value === 'string' && path.isAbsolute(value)); } catch { /* first move or unreadable old pointer */ }
      const backupPaths = [...new Set([...previousBackups.map((value) => path.resolve(value)), source].filter((value) => value.toLowerCase() !== target.toLowerCase()))];
      const configTemp = `${DATA_LOCATION_CONFIG}.tmp`;
      fs.writeFileSync(configTemp, JSON.stringify({ path: target, backupPaths, movedAt: new Date().toISOString(), schemaVersion: 1 }, null, 2), 'utf8');
      fs.renameSync(configTemp, DATA_LOCATION_CONFIG);
      dataLocationBackupPaths = backupPaths;
      try { app.setPath('userData', target); } catch { /* the new location is activated on restart via pointer file */ }
    } catch (switchError) {
      storePath = previousStorePath;
      throw switchError;
    }
    return { ok: true, path: target, restartRequired: true, message: 'Your OpenCrate data was copied and verified. Restart OpenCrate to activate the new location. The previous folder is kept as a backup until you confirm the new location works.' };
  } catch (error) {
    try { if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true }); } catch { /* source remains untouched */ }
    try { fs.rmSync(`${DATA_LOCATION_CONFIG}.tmp`, { force: true }); } catch { /* temporary pointer cleanup is best-effort */ }
    if (targetCreatedByMove) {
      try { if (fs.existsSync(path.join(target, '.opencrate-data-root'))) fs.rmSync(target, { recursive: true, force: true }); } catch { /* do not touch unmarked folders */ }
    }
    return { ok: false, message: `Could not move OpenCrate data: ${error.message}. Your original data folder has not been changed.` };
  }
});
handleIpc('app:restart', () => { app.relaunch(); app.exit(0); return { ok: true }; });

// Open an app link (discord://, stremio://) so the app starts detached from OpenCrate.
// shell.openExternal makes the launched app a child of OpenCrate, and Electron-based apps
// such as Discord then attach to OpenCrate's console window and print their own startup log
// there ("Quitting secondary instance", "Unable to move the cache"…), which looks like
// OpenCrate errors. Handing the link to Windows Explorer starts the app from the shell instead.
function protocolRegistered(scheme) {
  if (process.platform !== 'win32') return Promise.resolve(true);
  if (!/^[a-z][a-z0-9+.-]{1,31}$/i.test(scheme)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false; const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const child = spawn('reg.exe', ['query', `HKEY_CLASSES_ROOT\\${scheme}`, '/v', 'URL Protocol'], { windowsHide: true, stdio: 'ignore' });
      child.once('error', () => finish(false)); child.once('exit', (code) => finish(code === 0));
      setTimeout(() => { try { child.kill(); } catch { /* already gone */ } finish(false); }, 5000);
    } catch { finish(false); }
  });
}
async function openAppLink(link) {
  const url = new URL(link);
  const scheme = url.protocol.replace(/:$/, '');
  if (process.platform !== 'win32') { await shell.openExternal(url.toString()); return; }
  if (!(await protocolRegistered(scheme))) throw new Error(`No app is registered for ${scheme}: links.`);
  await new Promise((resolve, reject) => {
    const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [url.toString()], { detached: true, windowsHide: true, stdio: 'ignore' });
    child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
  });
}

handleIpc('community:open', async () => {
  const webInvite = OPENCRATE_DISCORD_INVITE;
  const customInvite = `discord://-/invite/${OPENCRATE_DISCORD_CODE}`;
  try { await openAppLink(customInvite); return { ok: true, message: 'Opening the Discord desktop app…' }; }
  catch { /* Discord desktop protocol is unavailable; try the web invite. */ }
  try { await shell.openExternal(webInvite); return { ok: true, message: 'Opening the community invite in your browser…' }; }
  catch {
    clipboard.writeText(webInvite);
    return { ok: false, copied: true, message: 'Could not open Discord. The invite link has been copied to your clipboard.' };
  }
});
handleIpc('community:copy', () => {
  clipboard.writeText(OPENCRATE_DISCORD_INVITE);
  return { ok: true, message: 'Discord invite copied to your clipboard.' };
});

handleIpc('catalog:get', () => catalog);
handleIpc('system:status', async () => {
  const isWindows = process.platform === 'win32';
  if (!isWindows) return { supported: false, platform: process.platform, winget: false, message: 'The installer currently supports Windows 10/11 only.' };
  const result = await runProcess('winget.exe', ['--version'], { timeout: 15000 });
  const version = (result.output || '').trim().split(/\r?\n/)[0];
  const winget = result.ok && /^v?\d/i.test(version);
  return {
    supported: true,
    platform: process.platform,
    winget,
    wingetVersion: winget ? version : null,
    message: winget ? `Windows Package Manager ${version} is ready.` : 'Windows Package Manager (App Installer) was not found.'
  };
});

handleIpc('dialog:pick-directory', async (_event, options = {}) => {
  ensureWindows();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: String(options.title || 'Choose a destination folder').slice(0, 120),
    defaultPath: typeof options.defaultPath === 'string' && path.isAbsolute(options.defaultPath) ? options.defaultPath : undefined,
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled || !result.filePaths?.[0] ? { canceled: true, path: null } : { canceled: false, path: result.filePaths[0] };
});

function sanitizeInstallFolderName(value) {
  const name = String(value || '').trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/[. ]+$/g, '')
    .slice(0, 80);
  if (!name || name === '.' || name === '..' || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(name)) {
    throw new Error('Enter a valid Windows folder name.');
  }
  return name;
}
function alphabeticGroupSuffix(index) {
  let value = Math.max(0, Math.floor(Number(index) || 0));
  let suffix = '';
  do {
    suffix = String.fromCharCode(65 + (value % 26)) + suffix;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return suffix;
}
handleIpc('install-folder:create', (_event, payload = {}) => {
  ensureWindows();
  try {
    if (typeof payload.parentPath !== 'string' || !path.isAbsolute(payload.parentPath)) throw new Error('Choose an existing parent folder first.');
    const parentPath = path.resolve(payload.parentPath);
    const parentStat = fs.statSync(parentPath);
    if (!parentStat.isDirectory()) throw new Error('The selected parent path is not a folder.');

    let folderName;
    let folderPath;
    if (Number.isInteger(payload.autoIndex) && payload.autoIndex >= 0 && payload.autoIndex < 10000) {
      // Default names continue GroupA…GroupZ, GroupAA, GroupAB…; skip names already present on disk.
      for (let index = payload.autoIndex; index < 10000; index += 1) {
        const candidateName = `Group${alphabeticGroupSuffix(index)}`;
        const candidatePath = path.join(parentPath, candidateName);
        try {
          fs.mkdirSync(candidatePath, { recursive: false });
          folderName = candidateName;
          folderPath = candidatePath;
          break;
        } catch (error) {
          if (error.code === 'EEXIST') continue;
          throw error;
        }
      }
      if (!folderPath) throw new Error('Could not find an unused default group name in the selected folder.');
    } else {
      folderName = sanitizeInstallFolderName(payload.folderName);
      folderPath = path.join(parentPath, folderName);
      if (path.dirname(folderPath) !== parentPath) throw new Error('The folder name must not contain a path.');
      fs.mkdirSync(folderPath, { recursive: false });
    }
    createdInstallFolders.add(path.resolve(folderPath));
    return { ok: true, path: folderPath, name: folderName, parentPath };
  } catch (error) {
    const message = error.code === 'EEXIST'
      ? 'A folder with that name already exists in the selected location. Choose another name.'
      : `Could not create the installation folder: ${error.message}`;
    return { ok: false, message };
  }
});
handleIpc('install-folder:rename', (_event, payload = {}) => {
  ensureWindows();
  try {
    if (typeof payload.folderPath !== 'string' || !path.isAbsolute(payload.folderPath)) throw new Error('The folder path is invalid.');
    const currentPath = path.resolve(payload.folderPath);
    if (!createdInstallFolders.has(currentPath)) throw new Error('OpenCrate can rename only a folder it created in this installation-planning session.');
    const folderName = sanitizeInstallFolderName(payload.folderName);
    const parentPath = path.dirname(currentPath);
    const nextPath = path.join(parentPath, folderName);
    if (path.dirname(nextPath) !== parentPath) throw new Error('The new name must stay inside the selected parent folder.');
    if (nextPath !== currentPath) {
      fs.renameSync(currentPath, nextPath);
      createdInstallFolders.delete(currentPath);
      createdInstallFolders.add(nextPath);
    }
    return { ok: true, path: nextPath, name: folderName, parentPath };
  } catch (error) {
    const message = error.code === 'EEXIST'
      ? 'A folder with that name already exists in the selected location. Choose another name.'
      : `Could not rename the installation folder: ${error.message}`;
    return { ok: false, message };
  }
});

async function showWingetPackage(packageId, operationId = null) {
  const common = ['show', '--id', packageId, '--exact', '--source', 'winget', '--disable-interactivity', '--accept-source-agreements'];
  const x64 = await runProcess('winget.exe', [...common, '--architecture', 'x64'], { timeout: 90000, maxOutput: 250000, operationId });
  if (x64.ok || x64.cancelled || (operationId && cancelledOperations.has(operationId))) return x64;
  // Some packages (for example WinSCP) publish only x86 installers; retry the unfiltered manifest.
  return runProcess('winget.exe', common, { timeout: 90000, maxOutput: 250000, operationId });
}

handleIpc('installer:run', async (event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  ensureWindows();
  const item = catalog.apps.find((appItem) => appItem.id === payload.appId);
  if (!item || !item.installId || item.manual) return { ok: false, message: 'This item does not have an approved one-click package entry. Use its publisher page instead.' };
  let installPath = null;
  if (payload.installPath) {
    if (typeof payload.installPath !== 'string' || !path.isAbsolute(payload.installPath) || payload.installPath.length > 1000) {
      return { ok: false, message: 'The selected install destination is not a valid absolute path.' };
    }
    installPath = path.resolve(payload.installPath);
    if (isInsideWindowsDirectory(installPath)) {
      return { ok: false, message: 'Applications cannot be installed inside the Windows system folder. Choose another destination.' };
    }
    try { fs.mkdirSync(installPath, { recursive: true }); }
    catch (error) { return { ok: false, message: `Could not create the selected destination: ${error.message}` }; }
  }

  const sourceCheck = await showWingetPackage(item.installId.trim(), typeof payload.operationId === 'string' ? payload.operationId : null);
  if (payload.operationId && cancelledOperations.has(payload.operationId)) return { ok: false, cancelled: true, message: 'Installation cancelled during package preflight.' };
  if (!sourceCheck.ok) return { ok: false, unavailable: true, message: `${item.name} could not be verified in WinGet. The package may have been deprecated, renamed, temporarily unavailable or the source may be unreachable. Open the publisher page to check for a current download.`, output: sourceCheck.output, publisherUrl: item.website };
  const installerUrlMatch = String(sourceCheck.output || '').match(/(?:Installer\s*URL|Download\s*URL)\s*:\s*(https?:\/\/[^\s]+)/i);
  let installerHost = null;
  try { if (installerUrlMatch) installerHost = new URL(installerUrlMatch[1].replace(/[),]+$/, '')).hostname.toLowerCase(); } catch { /* WinGet output may omit or reformat this field */ }
  if (installerHost && /(^|\.)sourceforge\.net$/.test(installerHost)) {
    notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nDownload source: ${installerHost}. SourceForge downloads can be slow or intermittently unresponsive; OpenCrate will detect a download that stops reporting progress.\n` });
  }
  if (item.id === 'qbittorrent' && isQbittorrentVerifiedManifest(sourceCheck.output)) {
    installerHost = 'sourceforge.net';
    return installQbittorrentVerified(item, installPath, payload);
  }
  if (installerUrlMatch) {
    const reachability = await checkInstallerUrlReachability(installerUrlMatch[1].replace(/[),]+$/, ''), { operationId: payload.operationId });
    if (reachability.cancelled) return { ok: false, cancelled: true, message: reachability.message, publisherUrl: item.website, output: sourceCheck.output };
    if (!reachability.ok) return { ok: false, unavailable: true, message: `${item.name}: ${reachability.message} Open the publisher page to check for a replacement installer.`, publisherUrl: item.website, installerHost, output: sourceCheck.output };
    if (reachability.unknown) notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nInstaller URL preflight was inconclusive: ${reachability.message}\n` });
  }
  const args = [
    'install', '--id', item.installId.trim(), '--exact', '--source', 'winget',
    '--accept-package-agreements', '--accept-source-agreements', '--interactive'
  ];
  if (installPath) args.push('--location', installPath);
  const result = await runProcess('winget.exe', args, {
    timeout: 45 * 60 * 1000,
    downloadIdleTimeout: 8 * 60 * 1000,
    channel: 'installer:log',
    payload: { appId: item.id },
    operationId: typeof payload.operationId === 'string' ? payload.operationId : null
  });
  const groupId = validGroupId(payload.groupId) ? payload.groupId : randomUUID();
  const groupName = String(payload.groupName || 'OpenCrate installs').trim().slice(0, 80) || 'OpenCrate installs';
  const installedVersionInfo = result.ok ? await getWingetPackageVersions(item.installId.trim(), payload.operationId || null) : null;
  const installedVersionEntry = installedVersionInfo?.ok
    ? (installedVersionInfo.versions.find((entry) => safePackageVersion(entry.version)) || null)
    : null;
  const installedVersion = installedVersionEntry?.version || null;
  recordInstallation({ groupId, groupName, item, installPath, result, installedVersion, source: installedVersionEntry?.source || 'winget' });
  return {
    ok: result.ok,
    cancelled: result.cancelled,
    code: result.code,
    message: result.ok ? `${item.name} installation finished.` : `${item.name}: ${result.message || 'Winget installation failed.'}`,
    output: result.output,
    publisherUrl: item.website,
    installerHost,
    stalled: result.stalled,
    groupId
  };
});

// A full inventory runs several WinGet and PowerShell processes. Callers that
// ask while the same scan is already running share its result instead of
// starting a duplicate set of processes (and racing on the registry cache).
// A scan is only shared while nothing has changed on the system since it
// started; after an install, update, repair or uninstall a fresh scan runs.
const scansInFlight = new Map();
function scanWingetShared(mode) {
  const current = scansInFlight.get(mode);
  if (current && current.generation === inventoryGeneration) return current.promise;
  const previous = current ? current.promise.catch(() => {}) : Promise.resolve();
  const entry = { generation: inventoryGeneration, promise: null };
  entry.promise = previous.then(() => scanWinget(mode)).finally(() => { if (scansInFlight.get(mode) === entry) scansInFlight.delete(mode); });
  scansInFlight.set(mode, entry);
  return entry.promise;
}
handleIpc('installed:scan', async () => scanWingetShared('installed'));
handleIpc('updates:scan', async () => scanWingetShared('updates'));
handleIpc('package:versions', async (_event, payload = {}) => {
  ensureWindows();
  const packageId = String(payload.packageId || '').trim();
  if (!packageIdAllowed(packageId)) return { ok: false, message: 'This package ID is not in the current verified inventory or OpenCrate catalog.', versions: [] };
  return getWingetPackageVersions(packageId);
});
handleIpc('history:get', () => store.historyGroups);
handleIpc('history:rename', (_event, payload = {}) => {
  const group = store.historyGroups.find((entry) => entry.id === payload.groupId);
  if (!group) return { ok: false, message: 'Installation group was not found.' };
  const name = String(payload.name || '').trim().slice(0, 80);
  if (!name) return { ok: false, message: 'Please enter a group name.' };
  group.name = name;
  saveStore();
  return { ok: true, group };
});
handleIpc('history:delete', (_event, payload = {}) => {
  const index = store.historyGroups.findIndex((entry) => entry.id === payload.groupId);
  if (index < 0) return { ok: false, message: 'Installation group was not found.' };
  store.historyGroups.splice(index, 1);
  saveStore();
  return { ok: true };
});

function isUninstallerUserCancellation(result) {
  if (result?.cancelled) return true;
  const code = Number(result?.code);
  if ([1602, 1223].includes(code)) return true; // MSI user cancel / Win32 ERROR_CANCELLED
  const message = `${result?.message || ''}\n${result?.output || ''}\n${result?.stderr || ''}`;
  return /(?:user\s+(?:cancelled|canceled)|(?:cancelled|canceled)\s+by\s+user|operation\s+(?:was\s+)?cancelled|operation\s+(?:was\s+)?canceled)/i.test(message);
}

async function runWingetUninstallAllVersions(packageId, operationId = null) {
  const initialVersions = await getWingetPackageVersions(packageId, operationId);
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled before it started.' };
  if (!initialVersions.ok) {
    return { ok: false, message: `OpenCrate could not verify the installed-version inventory for ${packageId}; it did not run the all-versions uninstall. ${initialVersions.message || ''}`.trim(), output: initialVersions.output || '' };
  }
  if (!initialVersions.versions.length) {
    return { ok: false, message: `WinGet did not detect an installed version of ${packageId}. Scan installed apps again before attempting removal.`, output: initialVersions.output || '' };
  }

  const outputs = [];
  let bulkResult = null;
  bulkResult = await runProcess('winget.exe', [
    'uninstall', '--id', packageId, '--exact', '--all-versions', '--interactive', '--accept-source-agreements'
  ], { timeout: 45 * 60 * 1000, downloadIdleTimeout: 8 * 60 * 1000, channel: 'package-action:log', payload: { packageId, action: 'uninstall', allVersions: true }, operationId });
  if (bulkResult.output) outputs.push(bulkResult.output);
  if (isUninstallerUserCancellation(bulkResult) || (operationId && cancelledOperations.has(operationId))) {
    return { ...bulkResult, ok: false, cancelled: true, message: 'Uninstall all versions was cancelled. OpenCrate stopped without launching additional version uninstallers.', output: outputs.join('\n\n') };
  }

  // WinGet's bulk flag is attempted first. Verify its result because some client
  // versions have had side-by-side uninstall edge cases involving a shared uninstaller.
  let remainingInfo = await getWingetPackageVersions(packageId, operationId);
  if (remainingInfo.ok && remainingInfo.versions.length) {
    notifyRenderer('package-action:log', {
      packageId, action: 'uninstall', stream: 'system',
      text: `\nWinGet still reports ${remainingInfo.versions.length} version/source record(s) after --all-versions. OpenCrate is now checking each remaining exact version.\n`
    });
    const candidates = remainingInfo.versions;
    const attempted = new Set();
    for (const entry of candidates) {
      if (operationId && cancelledOperations.has(operationId)) break;
      const version = safePackageVersion(entry.version);
      if (!version) continue;
      const source = normalizeWingetSource(entry.source);
      const key = `${version.toLowerCase()}|${String(entry.source || '').toLowerCase()}`;
      if (attempted.has(key)) continue;
      attempted.add(key);
      const stillListed = remainingInfo.versions.some((candidate) => `${String(candidate.version).toLowerCase()}|${String(candidate.source || '').toLowerCase()}` === key);
      if (!stillListed) continue;
      const args = ['uninstall', '--id', packageId, '--exact'];
      if (source) args.push('--source', source);
      args.push('--version', version, '--interactive', '--accept-source-agreements');
      const targeted = await runProcess('winget.exe', args, {
        timeout: 45 * 60 * 1000,
        downloadIdleTimeout: 8 * 60 * 1000,
        channel: 'package-action:log',
        payload: { packageId, action: 'uninstall', version, source, allVersions: true },
        operationId
      });
      if (targeted.output) outputs.push(`[EXACT VERSION ${version}${source ? ` · ${source}` : ''}]\n${targeted.output}`);
      if (isUninstallerUserCancellation(targeted) || (operationId && cancelledOperations.has(operationId))) {
        return { ...targeted, ok: false, cancelled: true, message: 'Uninstall all versions was cancelled during exact-version cleanup. OpenCrate stopped without launching another uninstaller.', output: outputs.join('\n\n') };
      }
      remainingInfo = await getWingetPackageVersions(packageId, operationId);
      if (!remainingInfo.ok || !remainingInfo.versions.length) break;
    }
  }
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall all versions was cancelled during exact-version cleanup.', output: outputs.join('\n\n') };

  const finalVersions = await getWingetPackageVersions(packageId, operationId);
  if (finalVersions.ok && finalVersions.versions.length === 0) {
    return {
      ok: true,
      cancelled: false,
      code: 0,
      message: `All WinGet-detected versions of ${packageId} have been removed. OpenCrate verified that no matching installed versions remain.`,
      output: outputs.join('\n\n')
    };
  }
  if (finalVersions.ok && finalVersions.versions.length) {
    const remaining = finalVersions.versions.map((entry) => `${entry.version}${entry.source ? ` (${entry.source})` : ''}`).join(', ');
    return {
      ok: false,
      cancelled: false,
      code: bulkResult?.code ?? null,
      message: `WinGet still detects ${finalVersions.versions.length} installed version/source record(s) after the all-versions uninstall attempt: ${remaining}. OpenCrate has not marked the package as fully uninstalled. Use the exact-version action or the publisher's remaining uninstaller, then scan again.`,
      output: outputs.join('\n\n')
    };
  }
  return {
    ok: false,
    cancelled: Boolean(bulkResult?.cancelled),
    code: bulkResult?.code ?? null,
    message: 'WinGet ran the all-versions uninstall, but OpenCrate could not verify the final installed-version inventory. Scan installed apps again before assuming the package was fully removed.',
    output: outputs.join('\n\n')
  };
}

async function runWingetPackageAction(action, packageId, context = {}, operationId = null) {
  ensureWindows();
  if (!packageIdAllowed(packageId)) return { ok: false, message: 'This package ID is not in the current verified inventory or OpenCrate catalog.' };
  const selectedVersion = safePackageVersion(context.version);
  const source = normalizeWingetSource(context.source);
  const recoveryInstallLocation = action === 'repair'
    ? (safeRecoveryInstallLocation(context.installLocation) || (context.useRecordedInstallPath === false ? null : safeRecoveryInstallLocation(getRecordedInstallPath(packageId))))
    : null;
  const sourceArgs = source ? ['--source', source] : [];
  const previousVersion = action === 'update' ? await getInstalledVersion(packageId, operationId) : null;
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Package operation cancelled before it started.' };
  if (action === 'uninstall' && context.allVersions === true) return runWingetUninstallAllVersions(packageId, operationId);

  if (action === 'update') {
    const sourceCheck = await showWingetPackage(packageId, operationId);
    if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Update cancelled during package preflight.' };
    if (!sourceCheck.ok) return { ok: false, unavailable: true, message: `WinGet could not verify the current installer manifest for ${packageId}. The package may have been deprecated or its source may be unavailable.`, output: sourceCheck.output };
    if (packageId.toLowerCase() === 'qbittorrent.qbittorrent' && isQbittorrentVerifiedManifest(sourceCheck.output)) {
      const directResult = await runQbittorrentVerifiedUpdate(operationId);
      let updatedVersion = directResult.ok ? await getInstalledVersion(packageId, operationId) : null;
      if (directResult.ok && previousVersion && updatedVersion && previousVersion !== updatedVersion) {
        if (!Array.isArray(store.versionHistory[packageId])) store.versionHistory[packageId] = [];
        store.versionHistory[packageId].push({ fromVersion: previousVersion, toVersion: updatedVersion, updatedAt: new Date().toISOString(), action: 'update' });
        store.versionHistory[packageId] = store.versionHistory[packageId].slice(-40);
        saveStore();
      }
      return { ...directResult, previousVersion, updatedVersion, verifiedDirectDownload: true };
    }
    const updateUrl = String(sourceCheck.output || '').match(/(?:Installer\s*URL|Download\s*URL)\s*:\s*(https?:\/\/[^\s]+)/i)?.[1]?.replace(/[),]+$/, '');
    if (updateUrl) {
      const reachability = await checkInstallerUrlReachability(updateUrl, { operationId });
      if (reachability.cancelled) return { ok: false, cancelled: true, message: reachability.message };
      if (!reachability.ok) return { ok: false, unavailable: true, message: `Update stopped: ${reachability.message} Open the publisher page and retry when the package is available.`, output: sourceCheck.output };
      if (reachability.unknown) notifyRenderer('package-action:log', { packageId, action, stream: 'system', text: `\nInstaller URL preflight was inconclusive: ${reachability.message}\n` });
    }
  }

  let args;
  if (action === 'repair') {
    args = ['repair', '--id', packageId, '--exact', ...sourceArgs];
    if (selectedVersion) args.push('--version', selectedVersion);
    args.push('--interactive', '--accept-source-agreements', '--accept-package-agreements');
  } else if (action === 'uninstall') {
    if (context.allVersions === true && selectedVersion) return { ok: false, message: 'Choose one version or all versions, not both.' };
    args = ['uninstall', '--id', packageId, '--exact', ...sourceArgs];
    if (context.allVersions === true) args.push('--all-versions');
    else if (selectedVersion) args.push('--version', selectedVersion);
    args.push('--interactive', '--accept-source-agreements');
  } else {
    args = ['upgrade', '--id', packageId, '--exact', ...sourceArgs, '--interactive', '--accept-source-agreements', '--accept-package-agreements'];
  }

  // Intentionally do not pass --allow-reboot. WinGet's default is not to authorize a reboot.
  const result = await runProcess('winget.exe', args, {
    timeout: 45 * 60 * 1000,
    downloadIdleTimeout: 8 * 60 * 1000,
    channel: 'package-action:log',
    payload: { packageId, action, ...context },
    operationId
  });

  if (action === 'uninstall' && result.ok && selectedVersion) {
    const remaining = await getWingetPackageVersions(packageId, operationId);
    const selectedSource = normalizeWingetSource(context.source);
    if (remaining.ok && remaining.versions.some((entry) => String(entry.version).toLowerCase() === selectedVersion.toLowerCase() && (!selectedSource || normalizeWingetSource(entry.source) === selectedSource))) {
      return {
        ...result,
        ok: false,
        message: `WinGet reported that ${packageId} ${selectedVersion} was uninstalled, but the same version is still listed. OpenCrate has not marked it as removed. Try Repair or use the publisher's registered uninstaller.`,
        output: result.output || ''
      };
    }
  }

  if (action === 'uninstall' && !result.ok && !result.cancelled && /multiple versions.*installed|either refine the search|--all-versions/i.test(`${result.output || ''}\n${result.stderr || ''}`)) {
    return {
      ...result,
      message: 'WinGet found multiple installed versions. Scan the package versions again, then choose one exact version or explicitly select “Uninstall all versions”. No version was removed by OpenCrate.'
    };
  }

  if (action === 'repair' && !result.ok && !result.cancelled) {
    if (!selectedVersion) {
      return {
        ...result,
        message: `${result.message || 'The publisher repair operation failed.'} OpenCrate did not automatically reinstall the package because it could not identify an exact installed version. This avoids silently replacing it with a different release.`
      };
    }
    // Verify that the exact installed version is still available before a forced reinstall.
    const verifyArgs = ['show', '--id', packageId, '--exact', '--version', selectedVersion, ...sourceArgs, '--disable-interactivity', '--accept-source-agreements'];
    const verification = await runProcess('winget.exe', verifyArgs, { timeout: 90000, maxOutput: 250000, operationId });
    if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Repair recovery cancelled before the package could be re-downloaded.', output: result.output || '' };
    if (!verification.ok) {
      return {
        ...result,
        message: `${result.message || 'The publisher repair operation failed.'} WinGet could not verify version ${selectedVersion} in the configured source, so OpenCrate did not substitute another version or start a reinstall.`,
        output: [result.output, verification.output].filter(Boolean).join('\n\n')
      };
    }
    if (packageId.toLowerCase() === 'qbittorrent.qbittorrent' && selectedVersion === QBITTORRENT_VERIFIED_SOURCEFORGE.version) {
      if (recoveryInstallLocation) {
        try {
          fs.mkdirSync(recoveryInstallLocation, { recursive: true });
          if (!fs.statSync(recoveryInstallLocation).isDirectory()) throw new Error('The saved installation destination is not a directory.');
        } catch (error) {
          return { ...result, message: `${result.message || 'The publisher repair operation failed.'} The verified qBittorrent reinstall was not started because OpenCrate could not safely recreate the recorded destination: ${error.message}` };
        }
      }
      const directRepair = await runQbittorrentVerifiedUpdate(operationId, recoveryInstallLocation, 'repair-reinstall');
      return {
        ...directRepair,
        repairFallbackAttempted: true,
        previousVersion: selectedVersion,
        verifiedDirectDownload: true,
        message: directRepair.ok
          ? `The standard repair action failed, but OpenCrate re-downloaded qBittorrent ${selectedVersion}, verified its SHA-256 and PGP signature, and re-ran the installer.`
          : `The standard repair action and the verified qBittorrent reinstall both failed. ${directRepair.message || 'Review the package log or use the publisher’s recovery instructions.'}`,
        output: [result.output, '\n[VERIFIED qBITTORRENT REINSTALL]\n', directRepair.output].filter(Boolean).join('\n')
      };
    }
    notifyRenderer('package-action:log', {
      packageId, action: 'repair', stream: 'system',
      text: `\nThe package's normal repair action did not complete. OpenCrate verified that version ${selectedVersion} is available and is now downloading/running that exact version's installer with --force. This can restore missing program files and the registered uninstaller.\n`
    });
    const reinstallArgs = ['install', '--id', packageId, '--exact', ...sourceArgs, '--version', selectedVersion, '--force', '--interactive', '--accept-source-agreements', '--accept-package-agreements'];
    if (recoveryInstallLocation) {
      try {
        fs.mkdirSync(recoveryInstallLocation, { recursive: true });
        if (!fs.statSync(recoveryInstallLocation).isDirectory()) throw new Error('The saved installation destination is not a directory.');
        reinstallArgs.push('--location', recoveryInstallLocation);
        notifyRenderer('package-action:log', { packageId, action: 'repair', stream: 'system', text: `
The recorded application destination will be recreated and passed to the installer: ${recoveryInstallLocation}
` });
      } catch (error) {
        return {
          ...result,
          message: `${result.message || 'The publisher repair operation failed.'} The exact-version reinstall was not started because OpenCrate could not safely recreate the recorded destination: ${error.message}`
        };
      }
    }
    const reinstall = await runProcess('winget.exe', reinstallArgs, {
      timeout: 45 * 60 * 1000,
      downloadIdleTimeout: 8 * 60 * 1000,
      channel: 'package-action:log',
      payload: { packageId, action: 'repair-reinstall', requestedVersion: selectedVersion, ...context },
      operationId
    });
    return {
      ...reinstall,
      repairFallbackAttempted: true,
      previousVersion: selectedVersion,
      message: reinstall.ok
        ? `The standard repair action failed, but OpenCrate re-downloaded and re-ran the installer for ${packageId} version ${selectedVersion}. Check the installed-app scan to confirm recovery.`
        : `The standard repair action and the exact-version reinstall both failed. ${reinstall.message || 'Review the package log or use the publisher’s recovery instructions.'}`,
      output: [result.output, '\n[EXACT-VERSION REINSTALL]\n', reinstall.output].filter(Boolean).join('\n')
    };
  }

  let updatedVersion = null;
  if (action === 'update' && result.ok) {
    updatedVersion = await getInstalledVersion(packageId, operationId);
    if (previousVersion && updatedVersion && previousVersion !== updatedVersion) {
      if (!Array.isArray(store.versionHistory[packageId])) store.versionHistory[packageId] = [];
      store.versionHistory[packageId].push({ fromVersion: previousVersion, toVersion: updatedVersion, updatedAt: new Date().toISOString(), action: 'update' });
      store.versionHistory[packageId] = store.versionHistory[packageId].slice(-40);
      saveStore();
    }
  }
  return { ...result, previousVersion, updatedVersion };
}

handleIpc('installed:uninstall-registry', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  ensureWindows();
  const registryPath = typeof payload.registryPath === 'string' ? payload.registryPath : '';
  const cachedEntry = lastKnownRegistryEntries.get(registryPath);
  if (cachedEntry?.broken) return { ok: false, broken: true, message: cachedEntry.brokenReason || 'This entry is broken.' };
  if (!cachedEntry || !cachedEntry.canUninstall) return { ok: false, message: 'A safe registered uninstaller was not found. Use Windows Settings to remove this application.' };
  const operationId = typeof payload.operationId === 'string' ? payload.operationId : null;
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled.' };
  const freshRegistry = await scanRegistryInstalledApps(operationId);
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled while re-checking the registered uninstaller.' };
  if (!freshRegistry.ok) return { ok: false, message: 'Could not re-verify the registered uninstaller. Use Windows Settings instead.' };
  const freshEntry = freshRegistry.items.find((candidate) => candidate.registryPath === registryPath);
  if (!freshEntry) return { ok: true, alreadyGone: true, message: `${cachedEntry.name} is no longer listed by Windows.`, appName: cachedEntry.name };
  const freshUninstaller = resolveRegistryUninstaller(freshEntry);
  const freshHealth = assessRegistryEntryHealth(freshEntry);
  if (freshHealth.broken) { lastKnownRegistryEntries.set(registryPath, { ...freshEntry, ...freshUninstaller, ...freshHealth }); return { ok: false, broken: true, message: freshHealth.brokenReason }; }
  const entry = freshUninstaller?.canUninstall ? { ...freshEntry, ...freshUninstaller } : null;
  if (!entry?.canUninstall) return { ok: false, message: 'The registered uninstaller changed or is no longer safe to launch. Use Windows Settings instead.' };
  lastKnownRegistryEntries.set(registryPath, entry);
  uninstallAttempts.add(registryPath);
  const log = (text) => notifyRenderer('package-action:log', { packageId: entry.name, action: 'uninstall', stream: 'system', text: `${text}\n` });
  // Known blockers (for example Autodesk Genuine Service).
  const quirk = uninstallQuirkFor(entry);
  if (quirk) {
    const others = quirk.others([...lastKnownRegistryEntries.values()].filter((e) => e.registryPath !== registryPath));
    if (others.length) return { ok: false, quirkBlocked: true, appName: entry.name, message: `${entry.name} is kept — and put back — by Autodesk while other Autodesk software is installed: ${others.slice(0, 4).map((e) => e.name).join(', ')}${others.length > 4 ? '…' : ''}. Remove those first, then remove ${entry.name}.` };
    const files = quirk.blockers().filter((f) => { try { return fs.existsSync(f); } catch { return false; } });
    if (files.length) {
      log(`${quirk.note}\nMoving to the Recycle Bin: ${files.join(', ')}`);
      const moved = await runOpenCrateScript((resultFile) => buildRecycleFilesScript(files, resultFile), true, 120000);
      if (!moved.ok) return { ok: false, appName: entry.name, message: moved.declined ? 'Administrator approval was declined, so the files that block this uninstaller were left in place.' : `Could not move the files that block this uninstaller: ${moved.message || 'unknown error'}` };
    }
  }
  if (operationId && cancelledOperations.has(operationId)) return { ok: false, cancelled: true, message: 'Uninstall cancelled.' };
  log(entry.uninstallKind === 'msi' ? `Starting Windows Installer: msiexec /x ${entry.productCode}` : `Starting the publisher's uninstaller: ${entry.uninstallExecutable}`);
  log('The uninstaller may open behind OpenCrate. Follow it to finish.');
  // Shown, not hidden: the uninstaller's own window and Windows Installer prompts must be visible.
  const result = entry.uninstallKind === 'msi'
    ? await runProcess('msiexec.exe', ['/x', entry.productCode, '/norestart'], { timeout: 45 * 60 * 1000, channel: 'package-action:log', payload: { packageId: entry.name, action: 'uninstall' }, operationId, visible: true })
    : await runProcess(entry.uninstallExecutable, entry.uninstallArgs || [], { timeout: 45 * 60 * 1000, channel: 'package-action:log', payload: { packageId: entry.name, action: 'uninstall' }, operationId, visible: true });
  const rebootCode = [3010, 1641].includes(result.code);
  const unknownProduct = entry.uninstallKind === 'msi' && result.code === 1605;
  // Several uninstallers start a second copy of themselves and exit at once; give them a moment.
  let stillListed = false;
  if (!result.cancelled) {
    for (let i = 0; i < 4; i += 1) {
      const after = await scanRegistryInstalledApps(null);
      stillListed = Boolean(after.ok && after.items.some((x) => x.registryPath === registryPath));
      if (!stillListed || i === 3) break;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  const success = (result.ok || rebootCode) && !stillListed;
  let message;
  if (unknownProduct) message = `Windows Installer says ${entry.name} is not installed (error 1605), but it is still listed. The entry is a leftover.`;
  else if (success) message = `${entry.name} uninstaller finished.${rebootCode ? ' Windows may need a restart to complete removal.' : ''}`;
  else if ((result.ok || rebootCode) && stillListed) message = `The uninstaller finished, but ${entry.name} is still listed by Windows.`;
  else message = `${entry.name}: ${result.message || 'The registered uninstaller did not complete.'}`;
  if (success) {
    uninstallAttempts.delete(registryPath);
    store.forceRemoved = [{ key: entry.registryKey, name: entry.name, publisher: entry.publisher || '', at: new Date().toISOString() }, ...(store.forceRemoved || []).filter((x) => x.key !== entry.registryKey)].slice(0, 100);
    saveStore();
  }
  return { ...result, ok: success, restartRequired: rebootCode, stillListed: stillListed && !result.cancelled, broken: unknownProduct, message, appName: entry.name, publisher: entry.publisher, installLocation: entry.installLocation, registryKey: entry.registryKey };
});

// Removes broken "installed" entries: the Windows uninstall key and, for MSI programs, Windows
// Installer's own record. Each key is exported to a .reg backup first. Only for entries that are
// broken, or whose uninstaller was already tried in this session and left the entry behind.
handleIpc('installed:force-remove', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  const wanted = [...new Set((Array.isArray(input.registryPaths) ? input.registryPaths : []).filter((x) => typeof x === 'string'))].slice(0, 60);
  const items = []; const refused = [];
  for (const registryPath of wanted) {
    const entry = lastKnownRegistryEntries.get(registryPath);
    const key = entry ? nativeRegistryPath(entry.registryPath) : null;
    if (!entry || !key) { refused.push({ registryPath, ok: false, message: 'Scan installed apps again first.' }); continue; }
    if (!entry.broken && !uninstallAttempts.has(registryPath)) { refused.push({ registryPath, ok: false, message: `${entry.name} still has a working uninstaller. Use Remove so it can clean up properly.` }); continue; }
    const productCode = registryEntryProductCode(entry);
    const machine = /^HKEY_LOCAL_MACHINE\\/i.test(key);
    items.push({ id: `fr${items.length}`, registryPath, entry, script: { id: `fr${items.length}`, key, packed: productCode ? msiPackedGuid(productCode) : null, machine } });
  }
  if (!items.length) return { ok: false, results: refused, message: refused[0]?.message || 'Nothing to remove.' };
  const dir = path.join(app.getPath('userData'), 'leftover-backups'); fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const label = items.length === 1 ? String(items[0].entry.name).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) : `${items.length}-entries`;
  const results = [...refused];
  for (const elevated of [false, true]) {
    const group = items.filter((x) => x.script.machine === elevated);
    if (!group.length) continue;
    const backupFile = path.join(dir, `entry-${label}-${stamp}-${elevated ? 'machine' : 'user'}.reg`);
    const run = await runOpenCrateScript((resultFile) => buildForceRemoveScript(group.map((x) => x.script), backupFile, resultFile), elevated, 180000);
    for (const x of group) {
      const r = run.ok ? run.value.find((v) => v && v.id === x.id) : null;
      results.push({ registryPath: x.registryPath, name: x.entry.name, ok: Boolean(r?.ok), message: r ? String(r.message || '').slice(0, 300) : (run.declined ? 'Administrator approval was declined.' : (run.message || 'Could not remove the entry.')) });
    }
  }
  const removed = results.filter((r) => r.ok);
  if (removed.length) {
    const now = new Date().toISOString();
    for (const r of removed) {
      const entry = items.find((x) => x.registryPath === r.registryPath).entry;
      lastKnownRegistryEntries.delete(r.registryPath); uninstallAttempts.delete(r.registryPath);
      store.forceRemoved = [{ key: entry.registryKey, name: entry.name, publisher: entry.publisher || '', at: now }, ...(store.forceRemoved || []).filter((x) => x.key !== entry.registryKey)].slice(0, 100);
      store.recentUninstalls = [{ packageId: entry.name.slice(0, 160), name: entry.name.slice(0, 120), publisher: String(entry.publisher || '').slice(0, 120), catalogId: null, installLocation: entry.installLocation ? String(entry.installLocation).slice(0, 260) : null, at: now }, ...(store.recentUninstalls || []).filter((x) => x.name !== entry.name)].slice(0, 25);
    }
    saveStore();
  }
  return { ok: removed.length > 0, removed: removed.length, failed: results.length - removed.length, results, backupsFolder: dir, message: removed.length ? (removed.length === 1 ? 'Removed 1 broken entry from the installed list. A .reg backup was saved first.' : `Removed ${removed.length} broken entries from the installed list. A .reg backup was saved first.`) : (results[0]?.message || 'No entries could be removed.') };
});

function isBrokenIgnored(registryPath) {
  const key = String(registryPath || '').toLowerCase();
  return Boolean(key) && (store.brokenIgnored || []).some((x) => x.path.toLowerCase() === key);
}
// Marks (or un-marks) a broken entry as a false positive. Remembered across scans and restarts.
handleIpc('installed:set-broken-ignored', (_event, payload = {}) => {
  const registryPath = typeof payload?.registryPath === 'string' ? payload.registryPath : '';
  const entry = lastKnownRegistryEntries.get(registryPath);
  if (!entry) return { ok: false, message: 'Scan installed apps again first.' };
  const ignored = payload.ignored === true;
  store.brokenIgnored = (store.brokenIgnored || []).filter((x) => x.path.toLowerCase() !== registryPath.toLowerCase());
  if (ignored) store.brokenIgnored.unshift({ path: registryPath, name: String(entry.name || '').slice(0, 160), at: new Date().toISOString() });
  store.brokenIgnored = store.brokenIgnored.slice(0, 300);
  saveStore();
  const wasBroken = Boolean(entry.broken || entry.brokenIgnored);
  const updated = { ...entry, broken: wasBroken && !ignored, brokenIgnored: wasBroken && ignored };
  lastKnownRegistryEntries.set(registryPath, updated);
  return { ok: true, registryPath, broken: updated.broken, brokenIgnored: updated.brokenIgnored, message: ignored ? `${entry.name} is marked as not broken. You can undo this any time.` : `${entry.name} is treated as a broken entry again.` };
});

handleIpc('installed:find-reinstallers', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  const known = typeof input.registryPath === 'string' ? lastKnownRegistryEntries.get(input.registryPath) : null;
  const entry = known || { name: String(input.name || '').slice(0, 120), publisher: String(input.publisher || '').slice(0, 120), installLocation: typeof input.installLocation === 'string' ? input.installLocation.slice(0, 260) : '' };
  const tokens = reinstallerTokens(entry);
  if (!tokens.length) return { ok: true, items: [], tokens };
  const run = await runOpenCrateScript(() => buildReinstallerScanScript(tokens), false, 120000);
  if (!run.ok) return { ok: false, items: [], message: run.message || 'Could not check services and scheduled tasks.' };
  const items = run.value.filter((x) => x && x.name).map((x) => ({ kind: ['service', 'task', 'startup'].includes(x.kind) ? x.kind : 'other', name: String(x.name).slice(0, 200), detail: String(x.detail || '').slice(0, 300), state: String(x.state || '').slice(0, 120) }));
  return { ok: true, items, tokens };
});

handleIpc('installed:launch', async (_event, payload = {}) => {
  ensureWindows();
  const key = typeof payload?.launchKey === 'string' ? payload.launchKey : '';
  const target = lastLaunchTargets.get(key);
  if (!target) return { ok: false, message: 'OpenCrate could not find how to start this app. Scan installed apps again.' };
  try {
    const child = spawn('explorer.exe', [`shell:AppsFolder\\${target.appId}`], { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.on('error', () => {});
    child.unref();
    return { ok: true, message: `Starting ${target.name}…` };
  } catch (error) { return { ok: false, message: `Could not start ${target.name}: ${error.message}` }; }
});

handleIpc('system:open-tool', async (_event, tool) => {
  ensureWindows();
  const tools = { services: ['mmc.exe', ['services.msc']], tasks: ['mmc.exe', ['taskschd.msc']] };
  if (tool === 'startup') { await shell.openExternal('ms-settings:startupapps'); return { ok: true }; }
  const t = tools[tool]; if (!t) return { ok: false, message: 'Unknown tool.' };
  const child = spawn(t[0], t[1], { detached: true, stdio: 'ignore', windowsHide: false, shell: false }); child.on('error', () => {}); child.unref();
  return { ok: true };
});

handleIpc('package:action', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  const action = ['repair', 'update', 'uninstall'].includes(payload.action) ? payload.action : null;
  if (!action) return { ok: false, message: 'Unsupported package action.' };
  if (action === 'uninstall' && typeof payload.registryPath === 'string' && lastKnownRegistryEntries.has(payload.registryPath)) uninstallAttempts.add(payload.registryPath);
  const result = await runWingetPackageAction(action, payload.packageId, {
    catalogId: payload.catalogId || null,
    source: payload.source || null,
    version: payload.version || null,
    installLocation: payload.installLocation || null,
    useRecordedInstallPath: payload.useRecordedInstallPath !== false,
    allVersions: payload.allVersions === true
  }, payload.operationId || null);
  if (action === 'uninstall' && result.ok) {
    // Remembered so leftovers can be looked for later from Windows tune-up → Clean up.
    try {
      const entry = { packageId: String(payload.packageId).slice(0, 160), name: String(payload.displayName || payload.packageId).slice(0, 120), publisher: String(payload.publisher || '').slice(0, 120), catalogId: typeof payload.catalogId === 'string' ? payload.catalogId.slice(0, 80) : null, installLocation: typeof payload.installLocation === 'string' ? payload.installLocation.slice(0, 260) : null, at: new Date().toISOString() };
      store.recentUninstalls = [entry, ...(store.recentUninstalls || []).filter((x) => x.packageId.toLowerCase() !== entry.packageId.toLowerCase())].slice(0, 25);
      saveStore();
    } catch { /* optional */ }
    const remaining = await getWingetPackageVersions(payload.packageId, payload.operationId || null);
    const remainingVersions = remaining.ok ? remaining.versions : null;
    const now = new Date().toISOString();
    let changed = false;
    for (const group of store.historyGroups || []) {
      for (const item of group.items || []) {
        if (!item.packageId || item.packageId.toLowerCase() !== payload.packageId.toLowerCase() || item.status === 'uninstalled') continue;
        const selectedSource = normalizeWingetSource(payload.source);
        const sameVersionAndSource = payload.version && item.version
          && String(item.version).toLowerCase() === String(payload.version).toLowerCase()
          && selectedSource && normalizeWingetSource(item.source) === selectedSource;
        const shouldMarkRemoved = Array.isArray(remainingVersions) && remainingVersions.length === 0
          ? true
          : Boolean(sameVersionAndSource);
        if (shouldMarkRemoved) {
          item.status = 'uninstalled';
          item.uninstalledAt = now;
          changed = true;
        }
      }
    }
    if (changed) saveStore();
  }
  return { ok: result.ok, cancelled: result.cancelled, code: result.code, message: result.message, output: result.output, previousVersion: result.previousVersion, updatedVersion: result.updatedVersion, repairFallbackAttempted: Boolean(result.repairFallbackAttempted), allVersions: payload.allVersions === true };
});

handleIpc('package:rollback', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  ensureWindows();
  const packageId = payload.packageId;
  const operationId = payload.operationId || null;
  if (!packageIdAllowed(packageId)) return { ok: false, message: 'This package ID is not in the current verified inventory or OpenCrate catalog.' };
  const targetVersion = getRollbackVersion(packageId);
  if (!targetVersion) return { ok: false, message: 'No previously recorded version is available to restore.' };
  const verification = await runProcess('winget.exe', ['show', '--id', packageId, '--exact', '--architecture', 'x64', '--source', 'winget', '--version', targetVersion, '--accept-source-agreements', '--disable-interactivity'], { timeout: 90000, operationId });
  if (!verification.ok) return { ok: false, cancelled: verification.cancelled, message: verification.cancelled ? 'Rollback cancelled before the previous version was reinstalled.' : `WinGet could not verify that version ${targetVersion} is still available. No rollback was attempted.`, output: verification.output };
  const currentVersion = await getInstalledVersion(packageId, operationId);
  const result = await runProcess('winget.exe', ['install', '--id', packageId, '--exact', '--source', 'winget', '--version', targetVersion, '--force', '--interactive', '--accept-source-agreements', '--accept-package-agreements'], {
    timeout: 45 * 60 * 1000, downloadIdleTimeout: 8 * 60 * 1000, channel: 'package-action:log', payload: { packageId, action: 'rollback' }, operationId
  });
  const afterVersion = result.ok ? await getInstalledVersion(packageId, operationId) : null;
  if (result.ok && afterVersion) {
    if (!Array.isArray(store.versionHistory[packageId])) store.versionHistory[packageId] = [];
    store.versionHistory[packageId].push({ fromVersion: currentVersion || 'Unknown', toVersion: afterVersion, updatedAt: new Date().toISOString(), action: 'rollback' });
    store.versionHistory[packageId] = store.versionHistory[packageId].slice(-40);
    saveStore();
  }
  return { ok: result.ok, cancelled: result.cancelled, message: result.ok ? `Rollback installer finished. Detected version: ${afterVersion || 'Unknown'}.` : result.message, output: result.output, targetVersion, afterVersion };
});

handleIpc('history:group-action', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  const action = ['repair', 'update', 'uninstall'].includes(payload.action) ? payload.action : null;
  const operationId = payload.operationId || null;
  const group = store.historyGroups.find((entry) => entry.id === payload.groupId);
  if (!action || !group) return { ok: false, message: 'The requested group or action was not found.', results: [] };
  if (IS_LINUX) {
    const backend = linuxBackend();
    let ids = [...new Set((group.items || []).filter((item) => item.status === 'installed' && item.packageId).map((item) => item.packageId))];
    if (action === 'update') { const scan = await backend.scanUpdates(); const pending = new Set(scan.items.map((x) => x.id)); ids = ids.filter((id) => pending.has(id)); if (!ids.length) return { ok: true, results: [], message: 'No pending updates were found for this installation group.' }; }
    const results = [];
    for (const packageId of ids) {
      if (operationId && cancelledOperations.has(operationId)) break;
      const result = await backend.packageAction(action, packageId, {}, operationId);
      results.push({ packageId, ok: result.ok, cancelled: result.cancelled, message: result.message, output: result.output });
      if (action === 'uninstall' && result.ok) for (const item of group.items || []) if (item.packageId === packageId) { item.status = 'uninstalled'; item.uninstalledAt = new Date().toISOString(); }
    }
    saveStore();
    const okCount = results.filter((r) => r.ok).length;
    return { ok: okCount === results.length, results, message: `${okCount} of ${results.length} package action(s) finished.` };
  }
  let packageIds = [...new Set((group.items || []).filter((item) => item.status === 'installed' && item.packageId).map((item) => item.packageId))];
  if (action === 'update') {
    const updateScan = await scanWingetShared('updates');
    if (!updateScan.ok) return { ok: false, results: [], message: `Could not check update availability: ${updateScan.message}` };
    const updateSet = new Set(updateScan.items.map((item) => (item.id || '').toLowerCase()));
    packageIds = packageIds.filter((id) => updateSet.has(id.toLowerCase()));
    if (!packageIds.length) return { ok: true, results: [], message: 'No pending updates were found for this installation group.' };
  }
  const results = [];
  for (const packageId of packageIds) {
    if (operationId && cancelledOperations.has(operationId)) break;
    const versionInfo = await getWingetPackageVersions(packageId, operationId);
    if (!versionInfo.ok) {
      results.push({ packageId, ok: false, message: `Could not inspect installed versions: ${versionInfo.message}`, output: versionInfo.output || '' });
      continue;
    }
    const versions = versionInfo.versions || [];
    const knownVersions = versions.filter((entry) => safePackageVersion(entry.version));
    const sources = [...new Set(versions.map((entry) => normalizeWingetSource(entry.source)).filter(Boolean))];
    const source = sources.length === 1 ? sources[0] : null;
    const targets = action === 'repair' && knownVersions.length > 1
      ? knownVersions
      : [null];
    for (const target of targets) {
      if (operationId && cancelledOperations.has(operationId)) break;
      const allVersions = action === 'uninstall' && versions.length > 1;
      const targetSource = normalizeWingetSource(target?.source) || source;
      const result = await runWingetPackageAction(action, packageId, {
        groupId: group.id,
        source: targetSource,
        version: target?.version || (knownVersions.length === 1 ? knownVersions[0].version : null),
        installLocation: action === 'repair' && versions.length === 1 && knownVersions.length === 1 ? getRecordedInstallPath(packageId) : null,
        useRecordedInstallPath: action === 'repair' && versions.length === 1 && knownVersions.length === 1,
        allVersions
      }, operationId);
      results.push({ packageId, version: target?.version || null, ok: result.ok, cancelled: result.cancelled, message: result.message, output: result.output });
      if (action === 'uninstall' && result.ok) {
        const remaining = await getWingetPackageVersions(packageId, operationId);
        if (remaining.ok && remaining.versions.length === 0) {
          const now = new Date().toISOString();
          let changed = false;
          for (const historyGroup of store.historyGroups || []) {
            for (const item of historyGroup.items || []) {
              if (item.packageId && item.packageId.toLowerCase() === packageId.toLowerCase() && item.status === 'installed') {
                item.status = 'uninstalled'; item.uninstalledAt = now; changed = true;
              }
            }
          }
          if (changed) saveStore();
        } else if (remaining.ok && target?.version) {
          const now = new Date().toISOString();
          let changed = false;
          for (const historyGroup of store.historyGroups || []) {
            for (const item of historyGroup.items || []) {
              const itemSource = normalizeWingetSource(item.source);
              const targetSource = normalizeWingetSource(target.source) || source;
              if (item.packageId && item.packageId.toLowerCase() === packageId.toLowerCase() && item.status === 'installed' && String(item.version || '').toLowerCase() === target.version.toLowerCase() && itemSource && targetSource && itemSource === targetSource) {
                item.status = 'uninstalled'; item.uninstalledAt = now; changed = true;
              }
            }
          }
          if (changed) saveStore();
        }
      }
    }
  }
  const completed = results.filter((r) => r.ok).length;
  const cancelled = Boolean(operationId && cancelledOperations.has(operationId));
  return { ok: !cancelled && results.length > 0 && results.every((result) => result.ok), cancelled, results, message: cancelled ? `Cancelled after ${completed}/${results.length} completed package action(s).` : (results.length ? `${action} completed for ${completed}/${results.length} package(s).` : `No installed WinGet packages are recorded in this group.`) };
});

handleIpc('process:cancel', (_event, payload = {}) => cancelOperation(payload.operationId));
handleIpc('process:finish', (_event, payload = {}) => { finishOperation(payload.operationId); return { ok: true }; });

handleIpc('settings:get', () => ({ ...store.preferences, appearance: { ...defaultStore().preferences.appearance, ...(store.preferences.appearance || {}) }, userDataPath: path.dirname(storePath), dataLocationStartupIssue }));
handleIpc('settings:complete-welcome-guide', () => {
  store.preferences.welcomeGuideCompleted = true;
  saveStore();
  return { ok: true, completed: true };
});

handleIpc('settings:set-console', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (typeof options.enabled === 'boolean') store.preferences.consoleEnabled = options.enabled;
  if (typeof options.minimized === 'boolean') store.preferences.consoleMinimized = options.minimized;
  saveStore();
  return { ok: true, enabled: store.preferences.consoleEnabled !== false, minimized: Boolean(store.preferences.consoleMinimized) };
});
handleIpc('settings:set-completion-alerts', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (typeof options.notify === 'boolean') store.preferences.notifyOnComplete = options.notify;
  if (typeof options.chime === 'boolean') store.preferences.chimeOnComplete = options.chime;
  if (typeof options.toasts === 'boolean') store.preferences.toastsEnabled = options.toasts;
  saveStore();
  return { ok: true, notify: store.preferences.notifyOnComplete !== false, chime: store.preferences.chimeOnComplete !== false, toasts: store.preferences.toastsEnabled !== false };
});
// Shows a Windows toast when a queue finishes. The renderer plays its own chime, so the toast is silent.
let lastCompletionNotification = null;
// Keyboard shortcuts the user can rebind. Values look like "Ctrl+Shift+F" or "F5". A binding
// needs Ctrl or Alt (or is a function key) so it never steals ordinary typing; '' unbinds.
function shortcutIsSafe(combo) {
  if (combo === '') return true;
  if (!SHORTCUT_PATTERN.test(combo)) return false;
  return /^(?:Ctrl|Alt)\+/.test(combo) || /(?:^|\+)F(?:[1-9]|1[0-2])$/.test(combo);
}
function sanitizeShortcuts(value) {
  const out = {};
  if (!isPlainObject(value)) return out;
  for (const id of SHORTCUT_ACTIONS) if (typeof value[id] === 'string' && shortcutIsSafe(value[id])) out[id] = value[id];
  const used = new Set();
  for (const [id, combo] of Object.entries(out)) { if (combo && used.has(combo)) delete out[id]; else if (combo) used.add(combo); }
  return out;
}
handleIpc('settings:set-shortcuts', (_event, payload = {}) => {
  const requested = isPlainObject(payload) && isPlainObject(payload.shortcuts) ? payload.shortcuts : {};
  const clean = sanitizeShortcuts(requested);
  if (Object.keys(requested).some((id) => !(id in clean))) return { ok: false, message: 'That shortcut cannot be used. Use Ctrl or Alt with a letter, number or key, or a function key (F1–F12).', shortcuts: store.preferences.shortcuts || {} };
  store.preferences.shortcuts = clean;
  saveStore();
  return { ok: true, shortcuts: clean };
});
// ---- Leftovers after uninstalling an app (1.5.8) ----
// WinGet runs the publisher's uninstaller, which often leaves settings folders and registry keys.
// The scan is read-only and only looks for EXACT names derived from the app (its name, package ID
// and publisher\app) in AppData, ProgramData, Program Files and the Software registry keys —
// never broad wildcards. Removal only accepts items from OpenCrate's own last scan: folders go to
// the Recycle Bin and registry keys are exported to a .reg backup before they are deleted.
const LEFTOVER_PROTECTED_NAMES = new Set(['windows', 'microsoft', 'common files', 'windowsapps', 'microsoft shared', 'packages', 'temp', 'tmp', 'programs', 'system32', 'syswow64', 'users', 'public', 'default', 'microsoft.net', 'windows defender', 'windows nt', 'windowspowershell', 'internet explorer', 'application data', 'opencrate', 'classes', 'policies', 'wow6432node', 'clients', 'registeredapplications', 'intel', 'nvidia', 'nvidia corporation', 'amd', 'realtek', 'dell', 'hp', 'lenovo', 'app', 'apps', 'data', 'cache', 'config', 'settings', 'update', 'updater', 'installer', 'setup', 'tools', 'common', 'shared', 'local', 'roaming', 'locallow', 'appdata', 'programdata', 'program files', 'package cache', 'crashdumps', 'd3dscache', 'fonts', 'start menu']);
let lastLeftoverScan = null;
function leftoverNameVariants(info) {
  const out = new Set();
  const add = (value) => {
    const v = String(value || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (v.length < 3 || v.length > 80 || LEFTOVER_PROTECTED_NAMES.has(v.toLowerCase())) return;
    out.add(v);
  };
  const name = String(info.name || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+v?\d+(\.\d+)+.*$/i, '').trim();
  add(name); add(name.replace(/\s+/g, ''));
  const idParts = String(info.packageId || '').split('.').filter(Boolean);
  if (idParts.length >= 2) { add(idParts.slice(1).join('.')); add(idParts[idParts.length - 1]); }
  if (info.catalogId && !/^[a-z0-9]{1,3}$/.test(info.catalogId)) add(info.catalogId);
  return [...out].slice(0, 8);
}
function leftoverPublisherVariants(info) {
  const out = new Set();
  const add = (value) => { const v = String(value || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim(); if (v.length >= 2 && v.length <= 80) out.add(v); };
  add(info.publisher); add(String(info.publisher || '').replace(/,?\s+(inc|llc|ltd|gmbh|corp|corporation|co)\.?$/i, ''));
  const first = String(info.packageId || '').split('.')[0]; if (first && first.length >= 2) add(first);
  // Publishers are only ever used as the parent folder (publisher\\app), never removed themselves.
  return [...out].slice(0, 4);
}
function buildLeftoverScanScript(config) {
  return `$ErrorActionPreference = 'SilentlyContinue'
$cfg = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(config))}
$items = New-Object System.Collections.Generic.List[object]
$seen = @{}
$stillInstalled = $false
$roots = @(
  @{ path = [Environment]::GetFolderPath('ApplicationData'); admin = $false; label = 'AppData (Roaming)' },
  @{ path = [Environment]::GetFolderPath('LocalApplicationData'); admin = $false; label = 'AppData (Local)' },
  @{ path = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs'); admin = $false; label = 'Local Programs' },
  @{ path = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) '..\\LocalLow'); admin = $false; label = 'AppData (LocalLow)' },
  @{ path = [Environment]::GetFolderPath('CommonApplicationData'); admin = $true; label = 'ProgramData' },
  @{ path = $env:ProgramFiles; admin = $true; label = 'Program Files' },
  @{ path = \${env:ProgramFiles(x86)}; admin = $true; label = 'Program Files (x86)' }
)
# Folders another installed program still uses are never offered.
$inUse = New-Object System.Collections.Generic.List[string]
foreach ($u in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')) {
  foreach ($e in @(Get-ItemProperty -Path $u)) { if ($e.InstallLocation -and $e.DisplayName -and ($cfg.names -notcontains [string]$e.DisplayName)) { $inUse.Add(([string]$e.InstallLocation).TrimEnd('\\')) } }
}
function UsedByOther([string]$p) { foreach ($l in $inUse) { if ($l -and ($l.StartsWith($p, [StringComparison]::OrdinalIgnoreCase) -or $p.StartsWith($l + '\\', [StringComparison]::OrdinalIgnoreCase) -or $p -ieq $l)) { return $true } }; return $false }
function AddFolder([string]$full, [bool]$admin, [string]$where) {
  if (-not $full -or $seen.ContainsKey($full.ToLowerInvariant())) { return }
  if (-not (Test-Path -LiteralPath $full -PathType Container)) { return }
  $full = (Resolve-Path -LiteralPath $full).ProviderPath
  if (UsedByOther $full) { return }
  $seen[$full.ToLowerInvariant()] = $true
  $bytes = 0; $files = 0
  foreach ($f in @(Get-ChildItem -LiteralPath $full -Recurse -Force -File -ErrorAction SilentlyContinue | Select-Object -First 200000)) { $bytes += $f.Length; $files++ }
  $items.Add([pscustomobject]@{ kind = 'folder'; path = $full; where = $where; admin = $admin; bytes = $bytes; files = $files })
}
foreach ($r in $roots) {
  if (-not $r.path) { continue }
  foreach ($n in $cfg.names) {
    AddFolder (Join-Path $r.path $n) $r.admin $r.label
    foreach ($pub in $cfg.publishers) { AddFolder (Join-Path (Join-Path $r.path $pub) $n) $r.admin $r.label }
  }
}
if ($cfg.installLocation) { AddFolder ([string]$cfg.installLocation) ([string]$cfg.installLocation -notlike ([Environment]::GetFolderPath('UserProfile') + '*')) 'Install folder' }
function AddKey([string]$key, [bool]$admin, [string]$where) {
  if ($seen.ContainsKey($key.ToLowerInvariant())) { return }
  if (-not (Test-Path -LiteralPath ('Registry::' + $key))) { return }
  $seen[$key.ToLowerInvariant()] = $true
  $count = @(Get-ChildItem -LiteralPath ('Registry::' + $key) -Recurse -ErrorAction SilentlyContinue).Count
  $items.Add([pscustomobject]@{ kind = 'registry'; path = $key; where = $where; admin = $admin; bytes = 0; files = $count })
}
$hives = @(@{ k = 'HKEY_CURRENT_USER\\Software'; a = $false; w = 'Registry (your user)' }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE'; a = $true; w = 'Registry (this PC)' }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node'; a = $true; w = 'Registry (this PC, 32-bit)' })
foreach ($h in $hives) {
  foreach ($n in $cfg.names) {
    AddKey ($h.k + '\\' + $n) $h.a $h.w
    foreach ($pub in $cfg.publishers) { AddKey ($h.k + '\\' + $pub + '\\' + $n) $h.a $h.w }
  }
}
# Uninstall entries left behind for this app (their program is gone).
foreach ($u in @(@{ k = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; a = $false }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; a = $true }, @{ k = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; a = $true })) {
  foreach ($sub in @(Get-ChildItem -LiteralPath ('Registry::' + $u.k))) {
    $p = Get-ItemProperty -LiteralPath $sub.PSPath
    if (-not $p.DisplayName) { continue }
    $match = $false; foreach ($n in $cfg.names) { if ([string]$p.DisplayName -ieq $n -or ([string]$p.DisplayName).StartsWith($n + ' ', [StringComparison]::OrdinalIgnoreCase)) { $match = $true } }
    if (-not $match) { continue }
    $exe = ([string]$p.UninstallString) -replace '^"([^"]+)".*$', '$1' -replace '^(\\S+\\.exe).*$', '$1'
    $gone = (-not $p.InstallLocation -or -not (Test-Path -LiteralPath ([string]$p.InstallLocation))) -and (-not $exe -or -not (Test-Path -LiteralPath $exe))
    if ($gone) { AddKey ($u.k + '\\' + $sub.PSChildName) $u.a 'Uninstall entry (program is gone)' } else { $stillInstalled = $true }
  }
}
$json = ConvertTo-Json -InputObject ([pscustomobject]@{ installed = $stillInstalled; items = @($items.ToArray()) }) -Depth 5 -Compress
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
function buildLeftoverRemoveScript(items, backupFile, resultFile) {
  return `$ErrorActionPreference = 'Stop'
$items = ConvertFrom-Json -InputObject ${powershellLiteral(JSON.stringify(items))}
$backup = ${powershellLiteral(backupFile)}
$resultFile = ${resultFile ? powershellLiteral(resultFile) : '$null'}
Add-Type -AssemblyName Microsoft.VisualBasic
$out = New-Object System.Collections.Generic.List[object]
foreach ($it in $items) {
  try {
    if ($it.kind -eq 'registry') {
      $tmp = [IO.Path]::GetTempFileName()
      & reg.exe export ([string]$it.path) $tmp /y | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'The registry key could not be backed up, so it was left in place.' }
      $text = [IO.File]::ReadAllText($tmp)
      if (-not (Test-Path -LiteralPath $backup)) { [IO.File]::WriteAllText($backup, $text, [Text.Encoding]::Unicode) } else { [IO.File]::AppendAllText($backup, ([Environment]::NewLine + ($text -replace '^Windows Registry Editor Version 5\\.00\\s*', '')), [Text.Encoding]::Unicode) }
      Remove-Item -LiteralPath $tmp -Force
      Remove-Item -LiteralPath ('Registry::' + [string]$it.path) -Recurse -Force
    } else {
      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory([string]$it.path, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
    }
    $out.Add([pscustomobject]@{ id = $it.id; ok = $true })
  } catch { $out.Add([pscustomobject]@{ id = $it.id; ok = $false; message = $_.Exception.Message }) }
}
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 3 -Compress
if ($resultFile) { [IO.File]::WriteAllText($resultFile, $json, [Text.Encoding]::UTF8) }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
`;
}
handleIpc('leftovers:scan', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  const info = { name: String(input.name || '').slice(0, 120), publisher: String(input.publisher || '').slice(0, 120), packageId: typeof input.packageId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+\-]{0,159}$/.test(input.packageId) ? input.packageId : '', catalogId: typeof input.catalogId === 'string' ? input.catalogId.slice(0, 80) : '' };
  const names = leftoverNameVariants(info);
  if (!names.length) return { ok: false, message: 'OpenCrate cannot look for leftovers of this app safely — its name is too short or too generic.' };
  const installLocation = typeof input.installLocation === 'string' && path.win32.isAbsolute(input.installLocation) && input.installLocation.length < 260 && !/^[a-z]:\\?$/i.test(input.installLocation.trim()) ? input.installLocation : '';
  const run = await runOpenCrateScript(() => buildLeftoverScanScript({ names, publishers: leftoverPublisherVariants(info), installLocation }), false, 180000);
  if (!run.ok) return { ok: false, message: run.message || 'The leftover scan could not run.' };
  const report = run.value[0] || {};
  if (report.installed) { lastLeftoverScan = null; return { ok: false, stillInstalled: true, message: `${info.name || 'This app'} still appears to be installed, so OpenCrate will not look for leftovers. Uninstall it first.` }; }
  const found = Array.isArray(report.items) ? report.items : (report.items ? [report.items] : []);
  const items = found.filter((x) => x && typeof x.path === 'string' && ['folder', 'registry'].includes(x.kind))
    .filter((x) => { const leaf = x.path.split('\\').pop().toLowerCase(); return !LEFTOVER_PROTECTED_NAMES.has(leaf); })
    .map((x, i) => ({ id: `lo${i}`, kind: x.kind, path: x.path, where: String(x.where || ''), admin: Boolean(x.admin), bytes: Number(x.bytes) || 0, files: Number(x.files) || 0 }));
  lastLeftoverScan = { token: createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 24), app: info.name || info.packageId, items };
  return { ok: true, token: lastLeftoverScan.token, app: lastLeftoverScan.app, items, names };
});
handleIpc('leftovers:remove', async (_event, payload = {}) => {
  ensureWindows();
  const input = isPlainObject(payload) ? payload : {};
  if (!lastLeftoverScan || input.token !== lastLeftoverScan.token) return { ok: false, message: 'Scan again before removing leftovers.' };
  const wanted = new Set(Array.isArray(input.ids) ? input.ids.map(String) : []);
  const chosen = lastLeftoverScan.items.filter((x) => wanted.has(x.id));
  if (!chosen.length) return { ok: false, message: 'Nothing was selected.' };
  const dir = path.join(app.getPath('userData'), 'leftover-backups'); fs.mkdirSync(dir, { recursive: true });
  const safeApp = String(lastLeftoverScan.app || 'app').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'app';
  const backupFile = path.join(dir, `${safeApp}-${new Date().toISOString().replace(/[:.]/g, '-')}.reg`);
  const results = [];
  for (const elevated of [false, true]) {
    const group = chosen.filter((x) => x.admin === elevated);
    if (!group.length) continue;
    const run = await runOpenCrateScript((resultFile) => buildLeftoverRemoveScript(group, backupFile.replace(/\.reg$/, elevated ? '-machine.reg' : '-user.reg'), resultFile), elevated, 300000);
    if (!run.ok) { for (const x of group) results.push({ id: x.id, ok: false, message: run.declined ? 'Administrator approval was declined.' : (run.message || 'Could not remove.') }); continue; }
    for (const r of run.value) if (r && r.id) results.push({ id: String(r.id), ok: Boolean(r.ok), message: r.message ? String(r.message).slice(0, 300) : '' });
  }
  const removed = results.filter((r) => r.ok).length;
  lastLeftoverScan.items = lastLeftoverScan.items.filter((x) => !results.some((r) => r.ok && r.id === x.id));
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith(path.basename(backupFile, '.reg'))).map((f) => path.join(dir, f));
  return { ok: removed > 0, removed, failed: results.length - removed, results, backups, message: removed ? `Removed ${removed} leftover item(s).` : 'No leftovers could be removed.' };
});
handleIpc('leftovers:recent', () => ({ ok: true, items: Array.isArray(store.recentUninstalls) ? store.recentUninstalls : [] }));
// ---- Browser plugins: add to Chromium browsers (1.5.8) ----
// Chromium reads per-user "external extension" keys at start-up and then asks the user
// whether to enable the extension, so nothing is switched on silently. Chrome and Brave
// (and most other Chromium browsers) share Google's key; Edge has its own.
const CHROME_WEB_STORE_UPDATE_URL = 'https://clients2.google.com/service/update2/crx';
const BROWSER_EXTENSION_TARGETS = {
  chrome: { label: 'Chrome, Brave and other Chromium browsers', key: 'HKCU\\Software\\Google\\Chrome\\Extensions' },
  edge: { label: 'Microsoft Edge', key: 'HKCU\\Software\\Microsoft\\Edge\\Extensions' }
};
function detectChromiumBrowsers(env = process.env) {
  const pf = env.ProgramFiles || 'C:\\Program Files'; const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'; const local = env.LOCALAPPDATA || '';
  const any = (...parts) => parts.some((p) => { try { return Boolean(p) && fs.existsSync(p); } catch { return false; } });
  const found = {
    chrome: any(path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'), local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    brave: any(path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), local && path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')),
    vivaldi: any(local && path.join(local, 'Vivaldi', 'Application', 'vivaldi.exe'), path.join(pf, 'Vivaldi', 'Application', 'vivaldi.exe')),
    edge: any(path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  };
  return { ...found, targets: { chrome: found.chrome || found.brave || found.vivaldi, edge: found.edge } };
}
function browserExtensionEntry(id) {
  const item = (catalog.browserExtensions || []).find((x) => x.id === id);
  if (!item || !/^[a-p]{32}$/.test(String(item.chromeWebStoreId || ''))) return null;
  return item;
}
function sanitizeBrowserTargets(targets) {
  return [...new Set((Array.isArray(targets) ? targets : []).map(String))].filter((t) => Object.hasOwn(BROWSER_EXTENSION_TARGETS, t));
}
handleIpc('extensions:browsers', () => {
  if (process.platform !== 'win32') return { ok: true, supported: false, browsers: {}, added: store.browserExtensionAdds || {} };
  return { ok: true, supported: true, browsers: detectChromiumBrowsers(), added: store.browserExtensionAdds || {} };
});
handleIpc('extensions:add-to-browser', async (_event, payload = {}) => {
  ensureWindows();
  const item = browserExtensionEntry(String(payload?.id || ''));
  if (!item) return { ok: false, message: 'This plugin can only be opened in its store.' };
  const targets = sanitizeBrowserTargets(payload?.targets);
  if (!targets.length) return { ok: false, message: 'Choose at least one browser.' };
  const results = [];
  for (const target of targets) {
    const key = `${BROWSER_EXTENSION_TARGETS[target].key}\\${item.chromeWebStoreId}`;
    const r = await runProcess('reg.exe', ['add', key, '/v', 'update_url', '/t', 'REG_SZ', '/d', CHROME_WEB_STORE_UPDATE_URL, '/f'], { timeout: 20000 });
    results.push({ target, ok: r.ok, message: r.ok ? '' : (r.message || r.output || 'Could not write the registry key.').slice(0, 300) });
  }
  const done = results.filter((r) => r.ok).map((r) => r.target);
  if (done.length) {
    store.browserExtensionAdds = store.browserExtensionAdds || {};
    store.browserExtensionAdds[item.id] = [...new Set([...(store.browserExtensionAdds[item.id] || []), ...done])];
    saveStore();
  }
  return { ok: done.length > 0, results, added: store.browserExtensionAdds?.[item.id] || [], message: done.length ? `${item.name} is queued. Restart the browser and confirm the “New extension added” prompt to turn it on.` : 'The browser could not be prepared.' };
});
handleIpc('extensions:remove-from-browser', async (_event, payload = {}) => {
  ensureWindows();
  const item = browserExtensionEntry(String(payload?.id || ''));
  if (!item) return { ok: false, message: 'Unknown plugin.' };
  const targets = sanitizeBrowserTargets(payload?.targets?.length ? payload.targets : store.browserExtensionAdds?.[item.id]);
  const results = [];
  for (const target of targets) {
    const key = `${BROWSER_EXTENSION_TARGETS[target].key}\\${item.chromeWebStoreId}`;
    const r = await runProcess('reg.exe', ['delete', key, '/f'], { timeout: 20000 });
    // A missing key already means "not queued".
    results.push({ target, ok: r.ok || /unable to find|not find/i.test(r.output || r.message || '') });
  }
  const left = (store.browserExtensionAdds?.[item.id] || []).filter((t) => !results.some((r) => r.ok && r.target === t));
  store.browserExtensionAdds = store.browserExtensionAdds || {};
  if (left.length) store.browserExtensionAdds[item.id] = left; else delete store.browserExtensionAdds[item.id];
  saveStore();
  return { ok: results.every((r) => r.ok), results, added: left, message: `${item.name} will no longer be offered to the browser. If it is already enabled, remove it from the browser's extensions page.` };
});

handleIpc('leftovers:open-backups', async () => {
  const dir = path.join(app.getPath('userData'), 'leftover-backups'); fs.mkdirSync(dir, { recursive: true });
  const error = await shell.openPath(dir);
  return { ok: !error, message: error || '' };
});

// ---- Background mode: tray icon and close-button behaviour (1.5.6) ----
let tray = null;
let appIsQuitting = false;
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show(); mainWindow.focus();
}
function trayMenu() {
  const running = autoUpdateRun !== null;
  return Menu.buildFromTemplate([
    { label: 'Open OpenCrate', click: showMainWindow },
    { type: 'separator' },
    { label: running ? 'Auto-updating apps…' : 'Run auto-update groups now', enabled: !running && store.autoUpdateGroups.some((g) => g.enabled && g.packages.length), click: () => { runDueAutoUpdateGroups({ force: true }).catch(() => {}); } },
    { type: 'separator' },
    { label: 'Quit OpenCrate', click: () => { appIsQuitting = true; app.quit(); } }
  ]);
}
function ensureTray() {
  if (tray || !app.isReady()) return tray;
  try {
    const image = nativeImage.createFromPath(TRAY_ICON_PATH);
    tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
    tray.setToolTip('OpenCrate');
    tray.setContextMenu(trayMenu());
    tray.on('click', showMainWindow);
    tray.on('double-click', showMainWindow);
  } catch { tray = null; }
  return tray;
}
function refreshTrayMenu() { if (tray) { try { tray.setContextMenu(trayMenu()); } catch { /* tray gone */ } } }
function destroyTray() { if (tray) { try { tray.destroy(); } catch { /* already gone */ } tray = null; } }
function showTrayHint() {
  if (!tray) return;
  try {
    if (process.platform === 'win32' && typeof tray.displayBalloon === 'function') {
      tray.displayBalloon({ iconType: 'info', title: 'OpenCrate is still running', content: 'It keeps working in the hidden icons area. Right-click the icon to open or quit OpenCrate.' });
    }
  } catch { /* balloons are optional */ }
}
handleIpc('settings:set-window-behavior', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (['quit', 'tray'].includes(options.closeAction)) store.preferences.closeAction = options.closeAction;
  if (typeof options.startHiddenInTray === 'boolean') store.preferences.startHiddenInTray = options.startHiddenInTray;
  saveStore();
  if (store.preferences.closeAction === 'tray') ensureTray(); else destroyTray();
  return { ok: true, closeAction: store.preferences.closeAction, startHiddenInTray: store.preferences.startHiddenInTray, trayActive: Boolean(tray) };
});

// ---- Auto-update groups (1.5.6) ----
// A group is a named set of WinGet package IDs that OpenCrate updates on its own, daily or
// weekly, while it is running (including in the background). Updates run silently through
// the same WinGet path as manual updates; nothing is installed that is not already installed.
const AUTO_UPDATE_FREQUENCIES = { daily: 24 * 60 * 60 * 1000, weekly: 7 * 24 * 60 * 60 * 1000 };
let autoUpdateRun = null;
let autoUpdateTimer = null;
function sanitizeAutoUpdateGroup(value) {
  if (!isPlainObject(value)) return null;
  const id = typeof value.id === 'string' && /^[a-z0-9-]{6,40}$/.test(value.id) ? value.id : null;
  const name = String(value.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60);
  if (!id || !name) return null;
  const seen = new Set();
  const packages = (Array.isArray(value.packages) ? value.packages : [])
    .filter((p) => isPlainObject(p) && typeof p.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+:\-]{1,159}$/.test(p.id))
    .filter((p) => { const k = p.id.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 150)
    .map((p) => ({ id: p.id, name: String(p.name || p.id).replace(/[\u0000-\u001f]/g, ' ').slice(0, 120), catalogId: typeof p.catalogId === 'string' ? p.catalogId.slice(0, 80) : null }));
  return {
    id, name, packages,
    frequency: Object.prototype.hasOwnProperty.call(AUTO_UPDATE_FREQUENCIES, value.frequency) ? value.frequency : 'daily',
    enabled: value.enabled !== false,
    lastRunAt: typeof value.lastRunAt === 'string' ? value.lastRunAt : null,
    lastResult: isPlainObject(value.lastResult) ? { updated: Number(value.lastResult.updated) || 0, failed: Number(value.lastResult.failed) || 0, upToDate: Number(value.lastResult.upToDate) || 0, message: String(value.lastResult.message || '').slice(0, 300) } : null
  };
}
function autoUpdateGroupDue(group, now = Date.now()) {
  if (!group.enabled || !group.packages.length) return false;
  const last = Date.parse(group.lastRunAt || '') || 0;
  return now - last >= AUTO_UPDATE_FREQUENCIES[group.frequency];
}
function sendAutoUpdateStatus(patch) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auto-update:status', { running: autoUpdateRun !== null, groups: store.autoUpdateGroups, ...patch });
}
async function runAutoUpdateGroups(groups) {
  if (!['win32', 'linux'].includes(process.platform) || !groups.length) return { ok: false, message: 'Nothing to update.' };
  if (activeProcesses.size || activeDownloads.size) return { ok: false, busy: true, message: 'Another install or update is running. Auto-update will try again shortly.' };
  const scan = IS_LINUX ? await linuxBackend().scanUpdates() : await scanWingetShared('updates');
  if (!scan?.ok) return { ok: false, message: scan?.message || 'WinGet could not check for updates.' };
  const available = new Map((scan.items || []).filter((item) => item.id).map((item) => [String(item.id).toLowerCase(), item]));
  const summary = [];
  for (const group of groups) {
    let updated = 0; let failed = 0; let upToDate = 0; const names = [];
    for (const pkg of group.packages) {
      const candidate = available.get(pkg.id.toLowerCase());
      if (!candidate) { upToDate++; continue; }
      // Linux: background updates are Flatpak-only, because distribution packages would need a password prompt.
      if (IS_LINUX && !String(candidate.id).startsWith('flatpak:')) { failed++; continue; }
      if (activeProcesses.size) { failed++; continue; }
      sendAutoUpdateStatus({ current: { group: group.name, app: pkg.name } });
      let result;
      try { result = IS_LINUX ? await linuxBackend().packageAction('update', candidate.id, {}, null) : await runWingetPackageAction('update', candidate.id, { catalogId: pkg.catalogId }, null); } catch (error) { result = { ok: false, message: error.message }; }
      if (result?.ok) { updated++; names.push(pkg.name); available.delete(pkg.id.toLowerCase()); } else failed++;
    }
    group.lastRunAt = new Date().toISOString();
    group.lastResult = { updated, failed, upToDate, message: updated ? `Updated ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}` : (failed ? 'Some updates could not be installed.' : 'Everything was already up to date.') };
    summary.push({ group: group.name, updated, failed, names });
  }
  saveStore();
  const totalUpdated = summary.reduce((n, s) => n + s.updated, 0); const totalFailed = summary.reduce((n, s) => n + s.failed, 0);
  if ((totalUpdated || totalFailed) && store.preferences.notifyOnComplete !== false && Notification.isSupported()) {
    try {
      const body = totalUpdated ? `${totalUpdated} app(s) updated automatically: ${summary.flatMap((s) => s.names).slice(0, 5).join(', ')}${totalFailed ? ` · ${totalFailed} could not be updated` : ''}` : `${totalFailed} automatic update(s) could not be installed. Open OpenCrate to review.`;
      const note = new Notification({ title: 'OpenCrate auto-update', body, silent: true, ...(fs.existsSync(APP_ICON_PATH) ? { icon: APP_ICON_PATH } : {}) });
      note.on('click', showMainWindow); lastCompletionNotification = note; note.show();
    } catch { /* notifications are optional */ }
  }
  return { ok: true, summary, updated: totalUpdated, failed: totalFailed };
}
async function runDueAutoUpdateGroups({ force = false, groupId = null } = {}) {
  if (autoUpdateRun) return autoUpdateRun;
  const groups = store.autoUpdateGroups.filter((g) => (groupId ? g.id === groupId : true) && g.enabled && g.packages.length && (force || autoUpdateGroupDue(g)));
  if (!groups.length) return { ok: true, summary: [], updated: 0, failed: 0, message: 'No group is due.' };
  autoUpdateRun = runAutoUpdateGroups(groups);
  refreshTrayMenu(); sendAutoUpdateStatus({});
  try { return await autoUpdateRun; } finally { autoUpdateRun = null; refreshTrayMenu(); sendAutoUpdateStatus({ current: null }); }
}
function startAutoUpdateScheduler() {
  if (autoUpdateTimer || !['win32', 'linux'].includes(process.platform)) return;
  setTimeout(() => runDueAutoUpdateGroups().catch(() => {}), 3 * 60 * 1000).unref?.();
  autoUpdateTimer = setInterval(() => runDueAutoUpdateGroups().catch(() => {}), 20 * 60 * 1000);
  autoUpdateTimer.unref?.();
}
handleIpc('autoupdate:get', () => ({ ok: true, groups: store.autoUpdateGroups, running: autoUpdateRun !== null, closeAction: store.preferences.closeAction }));
handleIpc('autoupdate:save', (_event, payload = {}) => {
  const input = isPlainObject(payload) && isPlainObject(payload.group) ? payload.group : {};
  const existing = typeof input.id === 'string' ? store.autoUpdateGroups.find((g) => g.id === input.id) : null;
  const id = existing ? existing.id : `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const group = sanitizeAutoUpdateGroup({ ...(existing || {}), ...input, id });
  if (!group) return { ok: false, message: 'Please give the group a name.' };
  if (!group.packages.length) return { ok: false, message: 'Choose at least one app for the group.' };
  if (!existing && store.autoUpdateGroups.length >= 30) return { ok: false, message: 'You can create up to 30 groups.' };
  if (existing) Object.assign(existing, group); else store.autoUpdateGroups.push(group);
  saveStore();
  return { ok: true, group, groups: store.autoUpdateGroups };
});
handleIpc('autoupdate:delete', (_event, payload = {}) => {
  const id = isPlainObject(payload) ? String(payload.id || '') : '';
  const before = store.autoUpdateGroups.length;
  store.autoUpdateGroups = store.autoUpdateGroups.filter((g) => g.id !== id);
  if (store.autoUpdateGroups.length === before) return { ok: false, message: 'Group not found.' };
  saveStore();
  return { ok: true, groups: store.autoUpdateGroups };
});
handleIpc('autoupdate:run', async (_event, payload = {}) => {
  if (!IS_LINUX) ensureWindows();
  const id = isPlainObject(payload) && typeof payload.id === 'string' ? payload.id : null;
  const result = await runDueAutoUpdateGroups({ force: true, groupId: id });
  return { ...result, groups: store.autoUpdateGroups };
});

// ---- Display preferences: interface level and download counts (1.5.5) ----
handleIpc('settings:set-display', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (['basic', 'advanced'].includes(options.experienceLevel)) store.preferences.experienceLevel = options.experienceLevel;
  if (typeof options.showDownloadCounts === 'boolean') store.preferences.showDownloadCounts = options.showDownloadCounts;
  if (typeof options.monkeyMode === 'boolean') store.preferences.monkeyMode = options.monkeyMode;
  saveStore();
  return { ok: true, experienceLevel: store.preferences.experienceLevel, showDownloadCounts: store.preferences.showDownloadCounts, monkeyMode: store.preferences.monkeyMode === true };
});

// ---- Download counts (1.5.5) ----
// WinGet does not publish download numbers. The Chocolatey community repository does, for
// each package (all versions combined), so apps the catalog maps to a Chocolatey package
// (chocoId) show that figure, labelled as Chocolatey downloads. Counts are cached for 7 days.
// A count is only kept when the package title matches the app, so a wrong mapping shows nothing.
const DOWNLOAD_STATS_TTL = 7 * 24 * 60 * 60 * 1000;
let downloadStatsRefresh = null;
function normalizeTitle(value) { return String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim(); }
function chocoTitleMatches(appItem, title) {
  // Compare against the app's own name only: a wrongly mapped package would always match its own id.
  const t = normalizeTitle(title); const n = normalizeTitle(appItem.name);
  if (!t) return false;
  if (t.includes(n) || n.includes(t)) return true;
  const words = (text) => text.split(' ').filter((w) => w.length >= 3 && !['the', 'for', 'and', 'app', 'desktop', 'player', 'install', 'client', 'windows'].includes(w));
  const appWords = new Set(words(n));
  return words(t).some((w) => appWords.has(w));
}
async function fetchChocolateyPackage(chocoId) {
  // Every version entry carries the package-wide DownloadCount, so the unfiltered query is a safe fallback.
  return (await fetchChocolateyEntry(chocoId, true)) || fetchChocolateyEntry(chocoId, false);
}
function parseChocolateyFeed(body) {
  const start = body.indexOf('<entry'); if (start < 0) return null;
  const entry = body.slice(start);
  const count = /<d:DownloadCount[^>]*>(\d+)<\/d:DownloadCount>/.exec(entry);
  const title = /<d:Title[^>]*>([^<]*)<\/d:Title>/.exec(entry) || /<title[^>]*>([^<]*)<\/title>/.exec(entry);
  return count ? { count: Number(count[1]), title: title ? title[1].replace(/&amp;/g, '&') : '' } : null;
}
function fetchChocolateyEntry(chocoId, latestOnly) {
  return new Promise((resolve) => {
    const url = `https://community.chocolatey.org/api/v2/FindPackagesById()?id=%27${encodeURIComponent(chocoId)}%27${latestOnly ? '&$filter=IsLatestVersion' : ''}`;
    const request = https.get(url, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()} (download counts)`, Accept: 'application/atom+xml' }, timeout: 15000 }, (response) => {
      if (response.statusCode !== 200) { response.resume(); resolve(null); return; }
      let body = ''; response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; if (body.length > 512 * 1024) request.destroy(); });
      response.on('end', () => resolve(parseChocolateyFeed(body)));
      response.on('error', () => resolve(null));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
  });
}
// Linux: Flathub publishes install totals per app. Only the first bytes of the reply are read,
// because "installs_total" comes first and the rest is large per-day data.
function fetchFlathubInstalls(appId) {
  return new Promise((resolve) => {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{2,150}$/.test(appId)) { resolve(null); return; }
    const request = https.get(`https://flathub.org/api/v2/stats/${encodeURIComponent(appId)}`, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()}`, Accept: 'application/json' }, timeout: 15000 }, (response) => {
      if (response.statusCode !== 200) { response.resume(); resolve(null); return; }
      let body = ''; response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        const match = /"installs_total"\s*:\s*(\d+)/.exec(body);
        if (match) { resolve({ count: Number(match[1]) }); response.destroy(); }
        else if (body.length > 8192) { resolve(null); response.destroy(); }
      });
      response.on('end', () => resolve(null)); response.on('error', () => resolve(null));
    });
    request.on('timeout', () => request.destroy()); request.on('error', () => resolve(null));
  });
}
async function refreshFlathubStats() {
  const apps = catalog.apps.filter((item) => typeof item.installId === 'string' && item.source === 'flatpak');
  const counts = {}; let index = 0;
  const worker = async () => {
    while (index < apps.length) {
      const item = apps[index++];
      const found = await fetchFlathubInstalls(item.installId);
      if (found && found.count > 0) counts[item.id] = { count: found.count, source: 'flathub', packageId: item.installId };
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (Object.keys(counts).length) { store.downloadStats = { fetchedAt: new Date().toISOString(), counts, platform: 'linux' }; saveStore(); }
  return store.downloadStats;
}
async function refreshDownloadStats() {
  if (IS_LINUX) return refreshFlathubStats();
  const apps = catalog.apps.filter((item) => typeof item.chocoId === 'string' && /^[a-z0-9][a-z0-9.+_-]{0,99}$/i.test(item.chocoId));
  const counts = {}; let index = 0;
  const worker = async () => {
    while (index < apps.length) {
      const item = apps[index++];
      const found = await fetchChocolateyPackage(item.chocoId);
      if (found && found.count > 0 && chocoTitleMatches(item, found.title, item.chocoId)) counts[item.id] = { count: found.count, source: 'chocolatey', packageId: item.chocoId };
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (Object.keys(counts).length) { store.downloadStats = { fetchedAt: new Date().toISOString(), counts }; saveStore(); }
  return store.downloadStats;
}
handleIpc('stats:downloads', async (_event, payload = {}) => {
  if (store.preferences.showDownloadCounts === false) return { ok: true, enabled: false, counts: {} };
  let cached = store.downloadStats || { fetchedAt: null, counts: {} };
  if (IS_LINUX !== (cached.platform === 'linux')) cached = { fetchedAt: null, counts: {} };
  const stale = !cached.fetchedAt || Date.now() - Date.parse(cached.fetchedAt) > DOWNLOAD_STATS_TTL;
  if (isPlainObject(payload) && payload.refresh && stale) {
    if (!downloadStatsRefresh) downloadStatsRefresh = refreshDownloadStats().finally(() => { downloadStatsRefresh = null; });
    const fresh = await downloadStatsRefresh;
    return { ok: true, enabled: true, counts: fresh.counts || {}, fetchedAt: fresh.fetchedAt, refreshed: true };
  }
  return { ok: true, enabled: true, counts: cached.counts || {}, fetchedAt: cached.fetchedAt, stale };
});

handleIpc('settings:set-auto-cleanup', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (options.value !== undefined) store.preferences.autoCleanup = ['off', 'weekly', 'monthly'].includes(options.value) ? options.value : 'off';
  if (['ask', 'auto'].includes(options.confirm)) store.preferences.autoCleanupConfirm = options.confirm;
  saveStore();
  return { ok: true, autoCleanup: store.preferences.autoCleanup, autoCleanupConfirm: store.preferences.autoCleanupConfirm };
});
// Records when an automatic cleanup last ran (called by the renderer after a scheduled sweep).
handleIpc('cleanup:mark-auto-run', (_event, _payload = {}) => {
  autoCleanupReminderShown = false;
  if (isPlainObject(_payload) && _payload.snooze) {
    // "Remind me tomorrow": keep the schedule, ask again in a day.
    store.preferences.autoCleanupSnoozeUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    saveStore();
    return { ok: true, snoozed: true };
  }
  store.preferences.autoCleanupSnoozeUntil = null;
  store.preferences.lastAutoCleanupAt = new Date().toISOString();
  saveStore();
  return { ok: true, lastAutoCleanupAt: store.preferences.lastAutoCleanupAt };
});
handleIpc('app:notify-complete', (_event, payload = {}) => {
  if (store.preferences.notifyOnComplete === false) return { ok: true, shown: false, reason: 'disabled' };
  if (!Notification.isSupported()) return { ok: false, shown: false, reason: 'unsupported' };
  const options = isPlainObject(payload) ? payload : {};
  const title = String(options.title || 'OpenCrate').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120);
  const body = String(options.body || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').slice(0, 400);
  const iconPath = APP_ICON_PATH;
  const notification = new Notification({ title, body, silent: true, ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}) });
  notification.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
  });
  // Keep a reference so the toast is not garbage-collected before Windows shows it.
  lastCompletionNotification = notification;
  notification.show();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  return { ok: true, shown: true };
});
handleIpc('settings:set-update-restart-consent', (_event, enabled) => {
  const value = Boolean(enabled);
  store.preferences.acceptUpdateRestartRisk = value;
  saveStore();
  return { ok: true, enabled: value, message: value ? 'Restart-risk consent saved. Updates will skip per-app confirmations after you approve a batch.' : 'Per-app update confirmations restored.' };
});
handleIpc('settings:save', (_event, payload = {}) => {
  const appearance = payload.appearance || {};
  const themes = new Set(['dark', 'light', 'midnight']);
  const textSizes = new Set(['small', 'normal', 'large']);
  const densities = new Set(['compact', 'comfortable', 'spacious']);
  const languages = new Set(['en', 'el', 'es']);
  store.preferences.appearance = {
    theme: themes.has(appearance.theme) ? appearance.theme : store.preferences.appearance.theme,
    uiScale: Math.max(85, Math.min(135, Number(appearance.uiScale) || 100)),
    textSize: textSizes.has(appearance.textSize) ? appearance.textSize : 'normal',
    density: densities.has(appearance.density) ? appearance.density : 'comfortable',
    language: languages.has(appearance.language) ? appearance.language : 'en',
    layout: ['classic', 'dock', 'rail', 'gallery'].includes(appearance.layout) ? appearance.layout : 'dock'
  };
  saveStore();
  return { ok: true, appearance: store.preferences.appearance };
});
// ---- OpenCrate self-update (1.5.5) ----
// The installer is downloaded from the release on GitHub, checked against the SHA-256 digest
// GitHub reports for the asset (or the release's SHA256SUMS.txt), and run silently after
// OpenCrate closes; the NSIS installer relaunches OpenCrate when it finishes.
const UPDATE_DOWNLOAD_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com']);
const UPDATE_MODES = ['auto', 'notify', 'off'];
let appUpdateState = { phase: 'idle', release: null, received: 0, total: 0, message: '' };
let appUpdateDownload = null;
function updatesDirectory() { return path.join(app.getPath('userData'), 'updates'); }
const SELF_UPDATE_KINDS = new Set(['nsis', 'msi', 'appimage', 'deb', 'rpm']);
function appInstallKind() {
  if (!app.isPackaged) return 'source';
  if (IS_LINUX) { const kind = linuxBackend().installKind(); return ['appimage', 'deb', 'rpm'].includes(kind) ? kind : 'unsupported'; }
  if (process.platform !== 'win32') return 'unsupported';
  const dir = path.dirname(process.execPath);
  if (fs.existsSync(path.join(dir, `Uninstall ${app.getName()}.exe`)) || fs.existsSync(path.join(dir, 'Uninstall OpenCrate.exe'))) return 'nsis';
  return 'msi';
}
function pickUpdateAsset(release, kind) {
  const suffix = { msi: 'x64\\.msi', nsis: 'x64\\.exe', appimage: 'x86_64\\.AppImage', deb: 'amd64\\.deb', rpm: 'x86_64\\.rpm' }[kind] || 'x64\\.exe';
  const pattern = new RegExp(`^OpenCrate-[0-9][0-9A-Za-z.+-]*-${suffix}$`, 'i');
  return (release.assets || []).find((asset) => pattern.test(asset.name)) || null;
}
function includePrereleaseUpdates() {
  return store.preferences.includeBetaUpdates === true || Boolean(parseSemver(app.getVersion())?.prerelease.length);
}
function sendUpdateState(patch = {}) {
  appUpdateState = { ...appUpdateState, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app-update-state', publicUpdateState());
}
function publicUpdateState() {
  const pending = store.pendingAppUpdate;
  return {
    phase: appUpdateState.phase, message: appUpdateState.message,
    received: appUpdateState.received, total: appUpdateState.total,
    latestVersion: appUpdateState.release?.version || pending?.version || null,
    ready: Boolean(pending && pending.verified && fs.existsSync(pending.file || '')),
    readyVersion: pending?.version || null,
    mode: store.preferences.appUpdates, installKind: appInstallKind(),
    lastIssue: isPlainObject(store.lastUpdateIssue) ? store.lastUpdateIssue : null
  };
}
function httpsGetFollow(url, onResponse, redirects = 0) {
  let parsed;
  try { parsed = new URL(url); } catch { onResponse(new Error('Invalid download address.')); return null; }
  if (parsed.protocol !== 'https:' || !UPDATE_DOWNLOAD_HOSTS.has(parsed.hostname)) { onResponse(new Error(`Refusing to download from ${parsed.hostname}.`)); return null; }
  const request = https.get(parsed, { headers: { 'User-Agent': `OpenCrate/${app.getVersion()} (self-update)`, Accept: 'application/octet-stream' }, timeout: 30000 }, (response) => {
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
      response.resume();
      if (redirects >= 6) { onResponse(new Error('Too many redirects while downloading the update.')); return; }
      httpsGetFollow(new URL(response.headers.location, parsed).toString(), onResponse, redirects + 1);
      return;
    }
    if (response.statusCode !== 200) { response.resume(); onResponse(new Error(`GitHub returned HTTP ${response.statusCode} for the installer.`)); return; }
    onResponse(null, response);
  });
  request.on('timeout', () => request.destroy(new Error('The update download stalled.')));
  request.on('error', (error) => onResponse(error));
  return request;
}
function fetchSmallText(url, limit = 65536) {
  return new Promise((resolve) => {
    httpsGetFollow(url, (error, response) => {
      if (error) { resolve(null); return; }
      let body = ''; response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; if (body.length > limit) response.destroy(); });
      response.on('end', () => resolve(body)); response.on('error', () => resolve(null));
    });
  });
}
async function expectedUpdateDigest(release, asset) {
  const fromApi = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
  if (fromApi) return { sha256: fromApi[1].toLowerCase(), source: 'GitHub asset digest' };
  // Windows installers are listed in SHA256SUMS.txt, Linux packages in SHA256SUMS-linux.txt.
  for (const sums of (release.assets || []).filter((a) => /^SHA256SUMS(-linux)?(\.txt)?$/i.test(a.name))) {
    const text = await fetchSmallText(sums.url);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
      if (match && match[2].trim() === asset.name) return { sha256: match[1].toLowerCase(), source: sums.name };
    }
  }
  return null;
}
async function checkAppUpdate() {
  const currentVersion = app.getVersion();
  const result = await fetchLatestGitHubRelease({ includePrerelease: includePrereleaseUpdates() });
  store.preferences.lastAppUpdateCheckAt = new Date().toISOString(); saveStore();
  if (!result.ok) return { ok: false, configured: true, currentVersion, repositoryUrl: OPENCRATE_REPOSITORY_URL, message: result.message };
  const latest = result.release;
  const updateAvailable = compareVersions(latest.version, currentVersion) > 0;
  const kind = appInstallKind();
  const asset = updateAvailable ? pickUpdateAsset(latest, kind) : null;
  appUpdateState.release = updateAvailable ? latest : null;
  const channel = latest.prerelease ? 'beta prerelease' : 'stable release';
  const canSelfUpdate = Boolean(asset) && SELF_UPDATE_KINDS.has(kind);
  const pending = store.pendingAppUpdate;
  sendUpdateState({ phase: updateAvailable ? (pending?.version === latest.version && pending.verified ? 'ready' : 'available') : 'current', message: '' });
  return {
    ok: true, configured: true, currentVersion, repositoryUrl: OPENCRATE_REPOSITORY_URL,
    latestVersion: latest.version, releaseName: latest.name, releaseUrl: latest.url, publishedAt: latest.publishedAt,
    releaseNotes: latest.body, prerelease: latest.prerelease, updateAvailable,
    canSelfUpdate, installKind: kind, assetName: asset?.name || null, assetSize: asset?.size || 0,
    ready: Boolean(pending && pending.verified && pending.version === latest.version && fs.existsSync(pending.file || '')),
    message: updateAvailable
      ? `OpenCrate ${latest.version} (${channel}) is available.${kind === 'source' ? ' You are running OpenCrate from source, so update it with git or download the new release.' : (!asset ? ' This release has no installer for your installation type yet.' : '')}`
      : `You are using the latest published release (${currentVersion}).`
  };
}
handleIpc('app:check-update', async () => checkAppUpdate());
handleIpc('app:update-download', async () => {
  if (appUpdateDownload) return appUpdateDownload;
  appUpdateDownload = (async () => {
    const kind = appInstallKind();
    if (!SELF_UPDATE_KINDS.has(kind)) return { ok: false, message: kind === 'source' ? 'OpenCrate is running from source. Update it with git or install the release instead.' : 'Automatic updates are only available for the installed Windows app.' };
    let release = appUpdateState.release;
    if (!release) { const check = await checkAppUpdate(); if (!check.ok || !check.updateAvailable) return { ok: false, message: check.message }; release = appUpdateState.release; }
    const pending = store.pendingAppUpdate;
    if (pending && pending.verified && pending.version === release.version && fs.existsSync(pending.file || '')) { sendUpdateState({ phase: 'ready' }); return { ok: true, ready: true, version: release.version }; }
    const asset = pickUpdateAsset(release, kind);
    if (!asset) return { ok: false, message: 'This release does not include an installer for your installation type.' };
    if (!asset.size || asset.size > 600 * 1024 * 1024) return { ok: false, message: 'The installer size reported by GitHub is not valid.' };
    const expected = await expectedUpdateDigest(release, asset);
    if (!expected) return { ok: false, message: 'GitHub did not provide a SHA-256 fingerprint for this installer, so OpenCrate will not install it automatically. You can download it from the release page instead.' };
    const dir = updatesDirectory(); fs.mkdirSync(dir, { recursive: true });
    const finalPath = path.join(dir, asset.name); const partPath = `${finalPath}.download`;
    try { fs.rmSync(partPath, { force: true }); } catch { /* ignore */ }
    sendUpdateState({ phase: 'downloading', received: 0, total: asset.size, message: '' });
    const hash = createHash('sha256'); let received = 0; let lastSent = 0;
    const downloaded = await new Promise((resolve) => {
      const out = fs.createWriteStream(partPath, { mode: 0o600 });
      out.on('error', (error) => resolve({ ok: false, message: `Could not save the installer: ${error.message}` }));
      httpsGetFollow(asset.url, (error, response) => {
        if (error) { out.destroy(); resolve({ ok: false, message: error.message }); return; }
        response.on('data', (chunk) => {
          received += chunk.length; hash.update(chunk);
          if (received > asset.size) { response.destroy(new Error('The download is larger than GitHub reported.')); return; }
          const now = Date.now(); if (now - lastSent > 250) { lastSent = now; sendUpdateState({ received }); }
        });
        response.on('error', (err) => { out.destroy(); resolve({ ok: false, message: err.message }); });
        response.pipe(out);
        out.on('finish', () => resolve({ ok: true }));
      });
    });
    if (!downloaded.ok) { try { fs.rmSync(partPath, { force: true }); } catch { /* ignore */ } sendUpdateState({ phase: 'error', message: downloaded.message }); return downloaded; }
    sendUpdateState({ phase: 'verifying', received });
    const digest = hash.digest('hex');
    const head = Buffer.alloc(8); try { const fd = fs.openSync(partPath, 'r'); fs.readSync(fd, head, 0, 8, 0); fs.closeSync(fd); } catch { /* checked below */ }
    const MAGIC = { msi: [0xd0, 0xcf, 0x11, 0xe0], appimage: [0x7f, 0x45, 0x4c, 0x46], deb: [0x21, 0x3c, 0x61, 0x72], rpm: [0xed, 0xab, 0xee, 0xdb], nsis: [0x4d, 0x5a] };
    const magicOk = head.subarray(0, (MAGIC[kind] || MAGIC.nsis).length).equals(Buffer.from(MAGIC[kind] || MAGIC.nsis));
    if (received !== asset.size || digest !== expected.sha256 || !magicOk) {
      try { fs.rmSync(partPath, { force: true }); } catch { /* ignore */ }
      const message = 'The downloaded installer did not match the fingerprint published on GitHub, so it was deleted and nothing was installed.';
      sendUpdateState({ phase: 'error', message }); return { ok: false, message };
    }
    // Signed releases (1.5.9+): once this copy of OpenCrate is code-signed, an update must be signed
    // by the same publisher. A copy that is not signed yet accepts signed and unsigned updates.
    sendUpdateState({ phase: 'verifying', received, message: 'Checking the publisher signature…' });
    const signatureCheck = await checkUpdateSignature(partPath);
    if (!signatureCheck.ok) {
      try { fs.rmSync(partPath, { force: true }); } catch { /* ignore */ }
      sendUpdateState({ phase: 'error', message: signatureCheck.message }); return { ok: false, message: signatureCheck.message };
    }
    for (const name of fs.readdirSync(dir)) if (name !== path.basename(partPath)) { try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* ignore */ } }
    fs.renameSync(partPath, finalPath);
    store.pendingAppUpdate = { version: release.version, file: finalPath, sha256: digest, kind, verified: true, source: expected.source, signer: signatureCheck.update?.subject || null, downloadedAt: new Date().toISOString() };
    saveStore();
    sendUpdateState({ phase: 'ready', received, message: '' });
    return { ok: true, ready: true, version: release.version, verifiedBy: expected.source };
  })();
  try { return await appUpdateDownload; } finally { appUpdateDownload = null; }
});
// Hands over to the verified installer when OpenCrate quits.
// History: 1.5.5 first used a hidden PowerShell with an encoded command (commonly blocked by
// antivirus), then a batch file — but a detached cmd has no console, so every console tool
// it ran (tasklist, find, ping) popped up its own console window and could hang. Now, like
// electron-builder's own updater, OpenCrate starts the installer .exe directly (a windowed
// program: no console), detached, as OpenCrate quits. The installer waits for OpenCrate to
// close by itself in update mode, shows its progress, and reopens OpenCrate when it is done.
const UPDATE_LOG_FILE = 'update-log.txt';
// ---- Authenticode (code-signing) checks (1.5.9) ----
const authenticodeCache = new Map();
async function readAuthenticode(file) {
  if (process.platform !== 'win32') return { status: 'Unsupported', subject: '', thumbprint: '' };
  const key = `${file}|${(() => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } })()}`;
  if (authenticodeCache.has(key)) return authenticodeCache.get(key);
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$s = Get-AuthenticodeSignature -LiteralPath ${powershellLiteral(file)}
$c = $s.SignerCertificate
$o = [pscustomobject]@{ status = [string]$s.Status; subject = $(if ($c) { [string]$c.Subject } else { '' }); thumbprint = $(if ($c) { [string]$c.Thumbprint } else { '' }); issuer = $(if ($c) { [string]$c.Issuer } else { '' }); timestamped = [bool]$s.TimeStamperCertificate }
[Console]::Out.WriteLine('OPENCRATE_JSON:' + (ConvertTo-Json -InputObject $o -Compress))`;
  let out = { status: 'Unknown', subject: '', thumbprint: '' };
  try {
    const result = await runPowerShell(script, 60000, 64 * 1024);
    const decoded = result.ok ? extractPowerShellJson(result) : null;
    if (decoded?.ok && decoded.value) out = { status: String(decoded.value.status || 'Unknown'), subject: String(decoded.value.subject || ''), thumbprint: String(decoded.value.thumbprint || ''), issuer: String(decoded.value.issuer || ''), timestamped: Boolean(decoded.value.timestamped) };
  } catch { /* keep Unknown */ }
  // Unknown results (PowerShell busy, timed out) are not cached so a later check can succeed;
  // the cache only ever holds a handful of files.
  if (out.status !== 'Unknown') { if (authenticodeCache.size >= 16) authenticodeCache.delete(authenticodeCache.keys().next().value); authenticodeCache.set(key, out); }
  return out;
}
function signerCommonName(subject) { const m = /(?:^|,\s*)CN=(?:"((?:[^"]|"")*)"|([^,]+))/.exec(String(subject || '')); return m ? (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]).trim() : ''; }
// Decides whether a downloaded update may be installed, based on how the running copy is signed.
function evaluateUpdateSignature(current, update) {
  const currentSigned = current?.status === 'Valid' && Boolean(signerCommonName(current.subject));
  if (!currentSigned) return { ok: true, note: update?.status === 'Valid' ? `Update signed by ${signerCommonName(update.subject)}.` : 'This copy and the update are not code-signed; the SHA-256 fingerprint check protects it.' };
  if (update?.status !== 'Valid') return { ok: false, message: `This copy of OpenCrate is signed by ${signerCommonName(current.subject)}, but the downloaded update is not validly signed (${update?.status || 'Unknown'}). It was deleted and nothing was installed.` };
  if (signerCommonName(update.subject).toLowerCase() !== signerCommonName(current.subject).toLowerCase()) return { ok: false, message: `The downloaded update is signed by "${signerCommonName(update.subject)}", not by "${signerCommonName(current.subject)}" like this copy. It was deleted and nothing was installed.` };
  return { ok: true, note: `Signed by ${signerCommonName(update.subject)}.` };
}
async function checkUpdateSignature(file) {
  if (process.platform !== 'win32') return { ok: true, update: null };
  const [current, update] = await Promise.all([readAuthenticode(process.execPath), readAuthenticode(file)]);
  return { ...evaluateUpdateSignature(current, update), current, update };
}
let pendingInstallerLaunch = null;
function sha256FileSync(file) {
  const hash = createHash('sha256'); const fd = fs.openSync(file, 'r'); const buffer = Buffer.alloc(1024 * 1024);
  try { let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, n)); } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function appendUpdateLog(line) {
  try {
    fs.mkdirSync(updatesDirectory(), { recursive: true });
    const file = path.join(updatesDirectory(), UPDATE_LOG_FILE);
    // Keep only the most recent part of the log once it passes 256 KB.
    try { if (fs.statSync(file).size > 256 * 1024) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(-128 * 1024).replace(/^[^\n]*\n/, '')); } catch { /* no log yet */ }
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${line}\r\n`);
  } catch { /* logging is best effort */ }
}
function installerCommand(pending, relaunch) {
  // NSIS (electron-builder): --updated = update the existing install in place (skips the setup
  // pages, waits for the running app); without /S its progress window is shown and the app is
  // started again when it finishes. Silent (/S) is only used for install-on-quit.
  if (pending.kind === 'msi') {
    const system = process.env.SystemRoot || 'C:\\Windows';
    // MSI: the full wizard (its last page has "Run OpenCrate" ticked) — /passive cannot reopen the app.
    return { file: path.join(system, 'System32', 'msiexec.exe'), args: relaunch ? ['/i', pending.file] : ['/i', pending.file, '/quiet', '/norestart'] };
  }
  // --opencrate-relaunch is handled by build/installer.nsh (customInstall): electron-builder's assisted
  // installer ignores --force-run unless silent, so OpenCrate's own hook reopens the app.
  return { file: pending.file, args: relaunch ? ['--updated', '--force-run', '--opencrate-relaunch'] : ['--updated', '/S'] };
}
function launchPendingInstaller({ relaunch }) {
  const pending = store.pendingAppUpdate;
  if (!pending || !pending.verified || !fs.existsSync(pending.file || '')) return { ok: false, message: 'No verified update is ready to install.' };
  const dir = updatesDirectory();
  if (path.dirname(path.resolve(pending.file)) !== path.resolve(dir)) return { ok: false, message: 'The downloaded installer is not in OpenCrate’s update folder.' };
  // Re-check the fingerprint immediately before handing over.
  let actual = '';
  try { actual = sha256FileSync(pending.file); } catch (error) { return { ok: false, message: `The downloaded installer could not be read: ${error.message}` }; }
  if (actual !== pending.sha256) {
    try { fs.rmSync(pending.file, { force: true }); } catch { /* ignore */ }
    store.pendingAppUpdate = null; saveStore();
    return { ok: false, message: 'The downloaded installer changed after it was verified, so it was deleted. Download the update again.' };
  }
  pendingInstallerLaunch = installerCommand(pending, relaunch);
  appendUpdateLog(`Verified ${path.basename(pending.file)} (SHA-256 ${actual.slice(0, 16)}…); it starts as OpenCrate ${app.getVersion()} closes, to update to ${pending.version}.`);
  store.pendingAppUpdate = { ...pending, launchedAt: new Date().toISOString() };
  store.lastUpdateIssue = null;
  saveStore();
  return { ok: true };
}
// Runs during quit, after the windows have closed (the same moment electron-builder's updater uses).
function startPendingInstallerNow() {
  const command = pendingInstallerLaunch; pendingInstallerLaunch = null;
  if (!command) return false;
  try {
    const child = spawn(command.file, command.args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', (error) => appendUpdateLog(`Windows could not start the installer: ${error.message}`));
    child.unref();
    appendUpdateLog(`Started ${path.basename(command.file)} ${command.args.filter((a) => a !== store.pendingAppUpdate?.file).join(' ')}`);
    return true;
  } catch (error) { appendUpdateLog(`Windows could not start the installer: ${error.message}`); return false; }
}
app.on('quit', () => { startPendingInstallerNow(); });
let installingUpdateOnQuit = false;
// Linux: AppImages are replaced in place; .deb/.rpm installs go through the package manager
// (one password prompt). OpenCrate then restarts itself.
async function installLinuxUpdate({ relaunch }) {
  const pending = store.pendingAppUpdate;
  if (!pending || !pending.verified || !fs.existsSync(pending.file || '')) return { ok: false, message: 'No verified update is ready to install.' };
  if (path.dirname(path.resolve(pending.file)) !== path.resolve(updatesDirectory())) return { ok: false, message: 'The downloaded update is not in OpenCrate’s update folder.' };
  if (sha256FileSync(pending.file) !== pending.sha256) { try { fs.rmSync(pending.file, { force: true }); } catch { /* ignore */ } store.pendingAppUpdate = null; saveStore(); return { ok: false, message: 'The downloaded update changed after it was verified, so it was deleted. Download it again.' }; }
  const kind = appInstallKind();
  if (kind === 'appimage') {
    const target = process.env.APPIMAGE; const temp = `${target}.opencrate-new`;
    try { fs.copyFileSync(pending.file, temp); fs.chmodSync(temp, 0o755); fs.renameSync(temp, target); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ } return { ok: false, message: `The AppImage could not be replaced: ${error.message}. Check that you can write to ${path.dirname(target)}.` }; }
    appendUpdateLog(`Replaced ${target} with ${path.basename(pending.file)} (${pending.version}).`);
    if (relaunch) app.relaunch({ execPath: target, args: [] });
  } else {
    const backend = linuxBackend(); const family = backend.detect().family; const file = pending.file;
    const q = require('./linux-backend').sq;
    const script = kind === 'deb' ? `apt-get install -y ${q(file)}` : family === 'suse' ? `zypper --non-interactive install --allow-unsigned-rpm ${q(file)}` : `if command -v dnf >/dev/null; then dnf install -y ${q(file)}; else rpm -U ${q(file)}; fi`;
    const result = await runProcess('pkexec', ['/bin/sh', '-c', `export DEBIAN_FRONTEND=noninteractive PATH=/usr/sbin:/usr/bin:/sbin:/bin\n${script}`], { timeout: 20 * 60 * 1000, maxOutput: 100000 });
    if (!result.ok) { appendUpdateLog(`Package update failed: ${String(result.output || '').slice(-400)}`); return { ok: false, message: result.code === 126 ? 'The password prompt was cancelled, so OpenCrate was not updated.' : `The package manager could not install the update. ${String(result.output || '').trim().split('\n').slice(-1)[0] || ''}` }; }
    appendUpdateLog(`Installed ${path.basename(file)} with the package manager.`);
    if (relaunch) app.relaunch();
  }
  store.pendingAppUpdate = { ...pending, launchedAt: new Date().toISOString() }; store.lastUpdateIssue = null; saveStore();
  return { ok: true };
}
handleIpc('app:update-install', async () => {
  const kind = appInstallKind();
  if (!SELF_UPDATE_KINDS.has(kind)) return { ok: false, message: 'Automatic updates are only available for the installed app.' };
  if (activeProcesses.size || activeDownloads.size) return { ok: false, message: 'Wait for the current installs or updates to finish, then restart to update.' };
  if (IS_LINUX) {
    sendUpdateState({ phase: 'installing' });
    const done = await installLinuxUpdate({ relaunch: true });
    if (!done.ok) { sendUpdateState({ phase: 'ready', message: done.message }); return done; }
    installingUpdateOnQuit = true;
    setTimeout(() => app.quit(), 600);
    return { ok: true, message: 'OpenCrate updated and will reopen.' };
  }
  const started = launchPendingInstaller({ relaunch: true });
  if (!started.ok) return started;
  installingUpdateOnQuit = true;
  sendUpdateState({ phase: 'installing' });
  setTimeout(() => app.quit(), 900);
  return { ok: true, message: 'OpenCrate will close, update and reopen.' };
});
handleIpc('settings:set-app-updates', (_event, payload = {}) => {
  const options = isPlainObject(payload) ? payload : {};
  if (UPDATE_MODES.includes(options.mode)) store.preferences.appUpdates = options.mode;
  if (typeof options.includeBeta === 'boolean') store.preferences.includeBetaUpdates = options.includeBeta;
  saveStore();
  return { ok: true, mode: store.preferences.appUpdates, includeBeta: store.preferences.includeBetaUpdates === true, state: publicUpdateState() };
});
handleIpc('app:update-state', () => publicUpdateState());
// In "download and install automatically" mode, a verified update that was not installed
// with "Restart to update" is installed silently when OpenCrate is closed.
app.on('will-quit', () => {
  try { windowsToolsInstance?.stopSampler(); } catch { /* best effort */ }
  if (installingUpdateOnQuit) return;
  if (store.preferences.appUpdates !== 'auto') return;
  const pending = store.pendingAppUpdate;
  if (!pending || !pending.verified || pending.launchedAt || compareVersions(pending.version, app.getVersion()) <= 0) return;
  if (!SELF_UPDATE_KINDS.has(appInstallKind())) return;
  // Linux: only AppImages can be swapped silently on quit; packages need a password prompt.
  if (IS_LINUX) { if (appInstallKind() === 'appimage') { installingUpdateOnQuit = true; installLinuxUpdate({ relaunch: false }).catch(() => {}); } return; }
  installingUpdateOnQuit = true;
  try { launchPendingInstaller({ relaunch: false }); } catch { /* best effort */ }
});
// After an update (or when a downloaded update is no longer newer), remove the old installer.
function cleanupInstalledUpdate() {
  const pending = store.pendingAppUpdate;
  if (!pending) return;
  if (compareVersions(pending.version, app.getVersion()) <= 0 || !fs.existsSync(pending.file || '')) {
    try { fs.rmSync(updatesDirectory(), { recursive: true, force: true }); } catch { /* ignore */ }
    store.pendingAppUpdate = null; store.lastUpdateIssue = null; saveStore();
  } else if (pending.launchedAt) {
    // The installer was started but this is still the old version: keep the log so the
    // reason can be shown, and allow another attempt.
    let log = '';
    try { log = fs.readFileSync(path.join(updatesDirectory(), UPDATE_LOG_FILE), 'utf8').split(/\r?\n/).filter(Boolean).slice(-8).join('\n'); } catch { /* no log written */ }
    store.lastUpdateIssue = { version: pending.version, at: pending.launchedAt, log: `${log ? `${log}\n` : ''}OpenCrate ${app.getVersion()} is still installed, so the installer did not finish — it may have been cancelled, blocked by security software, or could not replace files in use.` };
    store.pendingAppUpdate = { ...pending, launchedAt: null }; saveStore();
  }
}
handleIpc('settings:set-startup', (_event, enabled) => {
  const value = Boolean(enabled);
  store.preferences.startupUpdateCheckEnabled = value;
  saveStore();
  if (IS_LINUX) {
    const result = linuxBackend().setStartup(value);
    if (!result.ok) { store.preferences.startupUpdateCheckEnabled = !value; saveStore(); return { ok: false, enabled: !value, message: `The autostart entry could not be written; the preference was not changed: ${result.message}` }; }
    return { ok: true, enabled: value, message: value ? 'OpenCrate will start when you sign in and ask before applying available updates.' : 'OpenCrate will not start automatically when you sign in.' };
  }
  if (process.platform === 'win32') {
    try {
      const args = app.isPackaged ? ['--opencrate-startup-check'] : [app.getAppPath(), '--opencrate-startup-check'];
      app.setLoginItemSettings({ openAtLogin: value, path: process.execPath, args, name: 'OpenCrate' });
    } catch (error) {
      store.preferences.startupUpdateCheckEnabled = !value;
      saveStore();
      return { ok: false, enabled: !value, message: `Windows startup registration failed; the preference was not changed: ${error.message}` };
    }
  }
  return { ok: true, enabled: value, message: value ? 'OpenCrate will start with Windows and ask before applying available updates.' : 'OpenCrate will not start automatically with Windows.' };
});
handleIpc('app:is-startup-launch', () => process.argv.includes('--opencrate-startup-check'));

handleIpc('debloat:get', () => ({
  items: catalog.debloat.map((item) => ({
    ...item,
    applied: Boolean(store.debloatState[item.id]?.applied),
    removed: Boolean(store.debloatState[item.id]?.removed),
    manualAction: Boolean(store.debloatState[item.id]?.manualAction),
    backupAvailable: Boolean(store.debloatState[item.id]?.backup || store.debloatState[item.id]?.sysBackup),
    admin: SYSTEM_TWEAKS[item.id] ? systemTweakNeedsAdmin(item.id) : false,
    system: Boolean(SYSTEM_TWEAKS[item.id])
  }))
}));

handleIpc('debloat:apply', async (_event, payload = {}) => {
  ensureWindows();
  const id = String(payload.id || '');
  const definition = catalog.debloat.find((item) => item.id === id);
  if (!definition) return { ok: false, message: 'Unknown debloat action.' };
  if (SYSTEM_TWEAKS[id]) return { ok: false, message: 'System tweaks are applied together through the batch engine.' };
  if (DEBLOAT_REGISTRY[id]) {
    const changes = DEBLOAT_REGISTRY[id];
    const json = JSON.stringify(changes);
    const wasAlreadyApplied = Boolean(store.debloatState[id]?.applied);

    // First capture and persist the original values. No registry write is made
    // until OpenCrate has parsed and saved the recovery record successfully.
    let saved = store.debloatState[id] || {};
    if (!Array.isArray(saved.backup) || !saved.backup.length) {
      const backupScript = `
        $ErrorActionPreference = 'Stop'
        $items = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
        $backup = @()
        foreach ($item in $items) {
          if (-not ([string]$item.path).StartsWith('HKCU:\\', [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Only current-user registry paths are permitted for this tune-up action.' }
          $relative = ([string]$item.path).Substring(6)
          $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($relative, $false)
          $exists = $false; $oldValue = $null; $oldKind = $null
          if ($null -ne $key) {
            $names = @($key.GetValueNames())
            if ($names -contains [string]$item.name) {
              $exists = $true
              $oldValue = $key.GetValue([string]$item.name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
              $oldKind = [string]$key.GetValueKind([string]$item.name)
            }
            $key.Close()
          }
          $backup += [pscustomobject]@{ path=[string]$item.path; name=[string]$item.name; exists=$exists; value=$oldValue; kind=$oldKind }
        }
        $jsonOut = ConvertTo-Json -InputObject @($backup) -Depth 6 -Compress
        [Console]::Out.WriteLine('OPENCRATE_JSON:' + $jsonOut)
      `;
      const backupResult = await runPowerShell(backupScript, 90000, 250000);
      if (!backupResult.ok) return { ok: false, message: `Could not read the previous Windows settings; no change was attempted. ${backupResult.message || ''}`, output: cleanPowerShellDiagnostics(backupResult.stderr || backupResult.output) };
      const decoded = extractPowerShellJson(backupResult);
      const backupValues = decoded.ok ? (Array.isArray(decoded.value) ? decoded.value : [decoded.value]) : [];
      if (!decoded.ok || backupValues.length !== changes.length || backupValues.some((entry) => !entry || typeof entry.path !== 'string' || typeof entry.name !== 'string' || typeof entry.exists !== 'boolean')) {
        return { ok: false, message: 'OpenCrate could not verify the registry backup record, so it did not change Windows settings. No action was applied.', output: cleanPowerShellDiagnostics(backupResult.stderr || backupResult.output) };
      }
      saved = { backup: backupValues, applied: false, backupSavedAt: new Date().toISOString() };
      store.debloatState[id] = saved;
      try { saveStore(); }
      catch (error) { delete store.debloatState[id]; return { ok: false, message: `Could not save the registry backup to OpenCrate data; no Windows change was attempted. ${error.message}` }; }
    }

    const applyScript = `
      $ErrorActionPreference = 'Stop'
      $items = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
      $appliedCount = 0
      foreach ($item in $items) {
        if (-not ([string]$item.path).StartsWith('HKCU:\\', [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Only current-user registry paths are permitted for this tune-up action.' }
        $relative = ([string]$item.path).Substring(6)
        $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($relative, $true)
        if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($relative) }
        if ($null -eq $key) { throw "Windows did not grant write access to $($item.path)." }
        try {
          $key.SetValue([string]$item.name, [int]$item.value, [Microsoft.Win32.RegistryValueKind]::DWord)
          $check = $key.GetValue([string]$item.name, $null)
          if ([int]$check -ne [int]$item.value) { throw "Registry read-back failed for $($item.name)." }
          $appliedCount++
        } finally { $key.Close() }
      }
      [Console]::Out.WriteLine('OPENCRATE_APPLIED:' + $appliedCount)
    `;
    const result = await runPowerShell(applyScript, 90000, 250000);
    const appliedMarker = String(result.stdout || '').match(/(?:^|\r?\n)OPENCRATE_APPLIED:(\d+)(?:\r?\n|$)/);
    const appliedCount = appliedMarker ? Number(appliedMarker[1]) : 0;
    if (!result.ok || appliedCount !== changes.length) {
      // Windows 11 may protect this legacy TaskbarDa switch (UCPD). Never try
      // to evade the OS protection by renaming/copying reg.exe or bypassing ACLs.
      if (id === 'widgets-button' && /access is denied|unauthorized|permission denied|securityexception|did not grant (?:write )?access/i.test(`${result.output || ''} ${result.stderr || ''} ${result.message || ''}`)) {
        try { await shell.openExternal('ms-settings:taskbar'); } catch { /* user can open Settings manually */ }
        if (!wasAlreadyApplied) {
          saved.backup = null; // No write occurred for this single-value action.
          saved.applied = false;
          saved.manualAction = true;
          store.debloatState[id] = saved;
          saveStore();
        }
        return { ok: false, manualAction: true, backupAvailable: Boolean(saved.backup), message: 'Windows protected the Widgets taskbar setting, so no registry change was applied. Taskbar Settings has been opened; turn Widgets off under Personalization → Taskbar. OpenCrate will not bypass Windows protection.', output: '' };
      }
      return { ok: false, backupAvailable: true, message: `Windows did not confirm all registry writes (${appliedCount}/${changes.length}). The original registry backup was saved, so you can use Undo to restore it if any part changed. ${result.message || ''}`, output: cleanPowerShellDiagnostics(result.stderr || result.output) };
    }
    saved.applied = true;
    saved.manualAction = false;
    saved.appliedAt = new Date().toISOString();
    store.debloatState[id] = saved;
    saveStore();
    return { ok: true, message: `${definition.title} applied for the current Windows user. Previous values were saved before the change.`, output: '' };
  }

  const packageName = DEBLOAT_APPX[id];
  if (packageName) {
    const script = `$ErrorActionPreference = 'Stop'; $name = ${powershellLiteral(packageName)}; $packages = @(Get-AppxPackage -Name $name -ErrorAction SilentlyContinue); if ($packages.Count -eq 0) { Write-Output 'Not installed for the current user; no change was made.' } else { $packages | Remove-AppxPackage -ErrorAction Stop; Write-Output ("Removed " + $packages.Count + " current-user package(s): " + $name) }`;
    const result = await runPowerShell(script, 120000);
    if (!result.ok) return { ok: false, message: result.message, output: cleanPowerShellDiagnostics(result.stderr || result.output) };
    if (/Not installed for the current user; no change was made/i.test(result.stdout || result.output)) {
      return { ok: true, message: `${definition.title}: this app was not installed for the current user, so nothing changed.`, output: '' };
    }
    store.debloatState[id] = { removed: true, applied: true, appliedAt: new Date().toISOString(), note: 'App removal is not automatically reversible.' };
    saveStore();
    return { ok: true, message: `${definition.title} processed for the current Windows user.`, output: '' };
  }
  return { ok: false, message: 'This debloat action has no implementation.' };
});

handleIpc('debloat:undo', async (_event, payload = {}) => {
  ensureWindows();
  const id = String(payload.id || '');
  if (SYSTEM_TWEAKS[id]) return undoSystemTweak(id);
  const definition = catalog.debloat.find((item) => item.id === id);
  const saved = store.debloatState[id];
  if (!definition || !DEBLOAT_REGISTRY[id] || !Array.isArray(saved?.backup) || !saved.backup.length) {
    return { ok: false, message: 'This action has no saved reversible settings. App removals must be reinstalled from Microsoft Store.' };
  }
  const json = JSON.stringify(saved.backup);
  const script = `
    $ErrorActionPreference = 'Stop'
    $items = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
    foreach ($item in $items) {
      if (-not ([string]$item.path).StartsWith('HKCU:\\', [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Only current-user registry paths are permitted for this tune-up action.' }
      $relative = ([string]$item.path).Substring(6)
      $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($relative, $true)
      if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($relative) }
      if ($null -eq $key) { throw "Windows did not grant access to $($item.path)." }
      try {
        if ($item.exists) {
          $kind = [Microsoft.Win32.RegistryValueKind]::DWord
          if ($item.kind) { $kind = [System.Enum]::Parse([Microsoft.Win32.RegistryValueKind], [string]$item.kind) }
          $value = $item.value
          switch ([string]$kind) {
            'DWord' { $value = [int]$item.value }
            'QWord' { $value = [long]$item.value }
            'String' { $value = [string]$item.value }
            'ExpandString' { $value = [string]$item.value }
            'MultiString' { $value = [string[]]$item.value }
            'Binary' { $value = [byte[]]$item.value }
            'None' { $value = [byte[]]$item.value }
          }
          $key.SetValue([string]$item.name, $value, $kind)
        } else { $key.DeleteValue([string]$item.name, $false) }
      } finally { $key.Close() }
    }
    [Console]::Out.WriteLine('OPENCRATE_RESTORED:' + $items.Count)
  `;
  const result = await runPowerShell(script, 90000, 250000);
  const restoredMarker = String(result.stdout || '').match(/(?:^|\r?\n)OPENCRATE_RESTORED:(\d+)(?:\r?\n|$)/);
  const restoredCount = restoredMarker ? Number(restoredMarker[1]) : 0;
  if (!result.ok || restoredCount !== saved.backup.length) return { ok: false, message: `Windows could not confirm every saved value was restored (${restoredCount}/${saved.backup.length}). The backup was kept so you can retry. ${result.message || ''}`, output: cleanPowerShellDiagnostics(result.stderr || result.output) };
  store.debloatState[id].applied = false;
  store.debloatState[id].manualAction = false;
  store.debloatState[id].backup = null;
  store.debloatState[id].undoneAt = new Date().toISOString();
  saveStore();
  return { ok: true, message: `${definition.title} reverted to its previous registry values.`, output: '' };
});

// ---------------------------------------------------------------------------
// Clean up & free space (1.5.1)
// Safe, well-understood temp and cache locations. Concrete folder paths are
// resolved here from the real user environment and passed to PowerShell, so
// user-profile paths stay correct even when the clean runs elevated.
// ---------------------------------------------------------------------------
const CLEANUP_TARGETS = [
  { id: 'user-temp', label: 'Temporary files (%TEMP%)', description: 'Your user temporary folder, where apps and installers leave scratch files. Files touched in the last few minutes are skipped so a running installer is never disturbed.', source: 'user-temp', kind: 'files', elevated: false, minAgeMinutes: 5, risk: 'Low', benefit: 'Often frees the most space', auto: true },
  { id: 'windows-temp', label: 'Windows Temp folder', description: 'The system temporary folder (C:\\Windows\\Temp). Shared scratch space that Windows and installers can write to. Needs administrator approval.', source: 'windows-temp', kind: 'files', elevated: true, minAgeMinutes: 5, risk: 'Low', benefit: 'Frees shared scratch space', auto: false },
  { id: 'prefetch', label: 'Prefetch data', description: 'Windows Prefetch files (C:\\Windows\\Prefetch) help apps and boot start faster. Windows rebuilds them automatically, so clearing them gives little benefit and can slow the next few launches. Needs administrator approval.', source: 'prefetch', kind: 'files', elevated: true, minAgeMinutes: 0, risk: 'Low', benefit: 'Low benefit — rebuilt by Windows', auto: false },
  { id: 'recycle-bin', label: 'Recycle Bin', description: 'Permanently remove everything currently in the Recycle Bin for your account.', source: 'recycle-bin', kind: 'recyclebin', elevated: false, minAgeMinutes: 0, risk: 'Low', benefit: 'Frees deleted-file space', auto: false },
  { id: 'thumbnail-cache', label: 'Thumbnail & icon cache', description: 'Cached thumbnail and icon images (thumbcache_*.db, iconcache_*.db). Windows rebuilds them on demand. Files locked by Explorer are skipped.', source: 'thumbnail-cache', kind: 'files', elevated: false, minAgeMinutes: 0, risk: 'Low', benefit: 'Small, rebuilt on demand', auto: true },
  { id: 'windows-update-cache', label: 'Windows Update cache', description: 'Downloaded Windows Update installers that have already been applied (C:\\Windows\\SoftwareDistribution\\Download). Windows re-downloads anything it still needs. Needs administrator approval.', source: 'windows-update-cache', kind: 'files', elevated: true, minAgeMinutes: 0, risk: 'Low', benefit: 'Frees old update downloads', auto: false },
  { id: 'delivery-optimization', label: 'Delivery Optimization files', description: 'Cached update files kept to share with other PCs on your network (C:\\Windows\\SoftwareDistribution\\DeliveryOptimization). Needs administrator approval.', source: 'delivery-optimization', kind: 'files', elevated: true, minAgeMinutes: 0, risk: 'Low', benefit: 'Frees peer-cache space', auto: false }
];

function cleanupTargetById(id) { return CLEANUP_TARGETS.find((t) => t.id === id) || null; }

// Resolve a target to concrete, validated folders from the current environment.
function resolveCleanupFolders(target) {
  // These are always Windows paths, so resolve and validate with the Win32 path
  // rules explicitly (correct on Windows, and keeps the logic testable off-Windows).
  const w = path.win32;
  const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const local = process.env.LOCALAPPDATA || (process.env.USERPROFILE ? w.join(process.env.USERPROFILE, 'AppData', 'Local') : '');
  let folders = [];
  let pattern = null;
  switch (target.source) {
    case 'user-temp': folders = [process.env.TEMP, process.env.TMP]; break;
    case 'windows-temp': folders = [w.join(windir, 'Temp')]; break;
    case 'prefetch': folders = [w.join(windir, 'Prefetch')]; break;
    case 'thumbnail-cache': folders = local ? [w.join(local, 'Microsoft', 'Windows', 'Explorer')] : []; pattern = 'thumbcache_*.db,iconcache_*.db'; break;
    case 'windows-update-cache': folders = [w.join(windir, 'SoftwareDistribution', 'Download')]; break;
    case 'delivery-optimization': folders = [w.join(windir, 'SoftwareDistribution', 'DeliveryOptimization')]; break;
    case 'recycle-bin': folders = []; break;
    default: folders = [];
  }
  // Keep only absolute, non-traversing, de-duplicated paths.
  const seen = new Set();
  folders = folders.filter((f) => typeof f === 'string' && f.length > 2 && w.isAbsolute(f) && !f.includes('..'))
    .map((f) => w.resolve(f))
    .filter((f) => (seen.has(f.toLowerCase()) ? false : (seen.add(f.toLowerCase()), true)));
  return { id: target.id, kind: target.kind, folders, pattern, minAgeMinutes: target.minAgeMinutes || 0 };
}

// One PowerShell routine used for both scanning and cleaning. Deletes only files
// inside the named folders, never follows reparse points (junctions/symlinks),
// skips locked and very recent files, and never removes the folder roots.
function buildCleanupPowerShell(mode, resolvedTargets, resultFile) {
  const json = JSON.stringify(resolvedTargets);
  return `
    $ErrorActionPreference = 'SilentlyContinue'
    $mode = ${powershellLiteral(mode)}
    $targets = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
    $results = @()
    foreach ($t in $targets) {
      $freed = 0; $before = 0; $count = 0; $deleted = 0; $errors = 0; $accessible = $true
      if ([string]$t.kind -eq 'recyclebin') {
        if ($mode -eq 'clean') { try { Clear-RecycleBin -Force -ErrorAction Stop } catch { $errors++ } }
        $results += [pscustomobject]@{ id=[string]$t.id; before=-1; freed=-1; deleted=-1; errors=$errors; accessible=$true }
        continue
      }
      $cutoff = (Get-Date).AddMinutes(-1 * [int]$t.minAgeMinutes)
      $patterns = $null
      if ($t.pattern) { $patterns = ([string]$t.pattern).Split(',') }
      foreach ($folder in @($t.folders)) {
        if ([string]::IsNullOrWhiteSpace($folder)) { continue }
        if (-not (Test-Path -LiteralPath $folder)) { continue }
        $root = $null
        try { $root = Get-Item -LiteralPath $folder -Force -ErrorAction Stop } catch { $accessible = $false; continue }
        # Never descend into a folder that is itself a reparse point.
        if ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
        $files = $null
        try {
          if ($patterns) { $files = @(); foreach ($pat in $patterns) { $files += Get-ChildItem -LiteralPath $folder -Filter $pat.Trim() -File -Force -ErrorAction SilentlyContinue } }
          else { $files = @(Get-ChildItem -LiteralPath $folder -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) }) }
        } catch { $accessible = $false; continue }
        foreach ($f in $files) {
          $before += $f.Length; $count++
          if ($mode -eq 'clean') {
            if ([int]$t.minAgeMinutes -gt 0 -and $f.LastWriteTime -gt $cutoff) { continue }
            $len = $f.Length
            try { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop; $freed += $len; $deleted++ }
            catch { $errors++ }
          }
        }
        if ($mode -eq 'clean' -and -not $patterns) {
          # Remove now-empty subdirectories, deepest first, but keep the root folder.
          try {
            Get-ChildItem -LiteralPath $folder -Recurse -Directory -Force -ErrorAction SilentlyContinue |
              Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
              Sort-Object { $_.FullName.Length } -Descending |
              ForEach-Object { if (-not (Get-ChildItem -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue } }
          } catch { }
        }
      }
      $results += [pscustomobject]@{ id=[string]$t.id; before=$before; freed=$freed; deleted=$deleted; errors=$errors; accessible=$accessible; files=$count }
    }
    $jsonOut = ConvertTo-Json -InputObject @($results) -Depth 5 -Compress
    ${resultFile ? `Set-Content -LiteralPath ${powershellLiteral(resultFile)} -Value $jsonOut -Encoding UTF8` : ''}
    [Console]::Out.WriteLine('OPENCRATE_JSON:' + $jsonOut)
  `;
}

handleIpc('cleanup:get', () => ({
  items: CLEANUP_TARGETS.map((t) => ({ id: t.id, label: t.label, description: t.description, elevated: t.elevated, risk: t.risk, benefit: t.benefit, auto: t.auto, kind: t.kind })),
  autoCleanup: store.preferences.autoCleanup || 'off', autoCleanupConfirm: store.preferences.autoCleanupConfirm || 'ask',
  lastAutoCleanupAt: store.preferences.lastAutoCleanupAt || null
}));

handleIpc('cleanup:scan', async (_event, payload = {}) => {
  ensureWindows();
  const ids = Array.isArray(payload.ids) && payload.ids.length ? payload.ids : CLEANUP_TARGETS.map((t) => t.id);
  const targets = ids.map(cleanupTargetById).filter(Boolean).map(resolveCleanupFolders);
  const run = await runOpenCrateScript(() => buildCleanupPowerShell('scan', targets, null), false, 120000);
  if (!run.ok) return { ok: false, message: 'Could not measure reclaimable space.', output: run.output };
  const byId = {};
  for (const row of run.value.filter(Boolean)) byId[row.id] = { bytes: Number(row.before) || 0, files: Number(row.files) || 0, accessible: row.accessible !== false, unknown: Number(row.before) < 0 };
  return { ok: true, targets: byId };
});

// Clean the selected targets. If any need administrator rights, the whole run is
// elevated once (a single UAC prompt); the elevated copy writes its result to a
// temp file that this process then reads.
handleIpc('cleanup:run', async (_event, payload = {}) => {
  ensureWindows();
  const ids = (Array.isArray(payload.ids) ? payload.ids : []).map(String);
  const targets = ids.map(cleanupTargetById).filter(Boolean);
  if (!targets.length) return { ok: false, message: 'No cleanup targets were selected.' };
  const needsAdmin = targets.some((t) => t.elevated);
  const resolved = targets.map(resolveCleanupFolders);
  // One shared runner: un-elevated when possible, otherwise a single administrator prompt.
  const run = await runOpenCrateScript((file) => buildCleanupPowerShell('clean', resolved, file), needsAdmin, 300000);
  if (!run.ok) return { ok: false, declined: Boolean(run.declined), message: run.declined ? 'Administrator approval was declined, so nothing was cleaned. Locations that do not need admin rights can be cleaned on their own.' : (run.message || 'The cleanup could not be completed.'), output: run.output };
  const rows = run.value.filter(Boolean);
  let freed = 0; let deleted = 0; let errors = 0;
  const byId = {};
  for (const row of rows) {
    const f = Number(row.freed); const d = Number(row.deleted);
    byId[row.id] = { freed: f, deleted: d, errors: Number(row.errors) || 0 };
    if (f > 0) freed += f; if (d > 0) deleted += d; errors += Number(row.errors) || 0;
  }
  return { ok: true, freed, deleted, errors, targets: byId };
});

// ---------------------------------------------------------------------------
// System tweaks (1.5.1) — machine-level Windows settings modelled on the
// open-source WinUtil project: HKLM policies, service start types and
// commands. Current-user (HKCU) parts always run un-elevated; machine parts
// run in ONE elevated PowerShell per batch (a single UAC prompt). Every
// registry value, key and service start type is captured before the first
// change so Undo can put it back exactly.
// ---------------------------------------------------------------------------
const HIVE_PREFIX = { HKCU: 'HKEY_CURRENT_USER', HKLM: 'HKEY_LOCAL_MACHINE', HKU: 'HKEY_USERS' };
function registryProviderPath(shortPath) {
  const match = /^(HKCU|HKLM|HKU)\\(.+)$/.exec(String(shortPath || ''));
  if (!match || /[\[\]*?`]/.test(match[2]) || match[2].includes('..')) throw new Error(`Invalid registry path: ${shortPath}`);
  return `Registry::${HIVE_PREFIX[match[1]]}\\${match[2]}`;
}
const hiveOf = (shortPath) => String(shortPath).split('\\')[0];
const isUserHive = (shortPath) => hiveOf(shortPath) === 'HKCU';
const reg = (path, name, type, value) => ({ path, name, type, value });
const regRemove = (path, name) => ({ path, name, remove: true });
const EXPLORER_ADV = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced';
const TCPIP6 = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip6\\Parameters';
const EDGE_POL = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge';
const BRAVE_POL = 'HKLM\\SOFTWARE\\Policies\\BraveSoftware\\Brave';
// Native tools return non-zero on failure; 3010 means "done, restart required".
const SYSTEM_TWEAKS = {
  'restore-point-create': { order: 0, action: true, commands: [
    "$k='HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore'; if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null }; $old=(Get-ItemProperty -Path $k -Name SystemRestorePointCreationFrequency -ErrorAction SilentlyContinue).SystemRestorePointCreationFrequency; Set-ItemProperty -Path $k -Name SystemRestorePointCreationFrequency -Value 0 -Type DWord; try { Checkpoint-Computer -Description 'OpenCrate tune-up' -RestorePointType MODIFY_SETTINGS -ErrorAction Stop } catch { throw ('Windows could not create a restore point. System Protection may be turned off for the system drive (System Properties > System Protection). ' + $_.Exception.Message) } finally { if ($null -eq $old) { Remove-ItemProperty -Path $k -Name SystemRestorePointCreationFrequency -ErrorAction SilentlyContinue } else { Set-ItemProperty -Path $k -Name SystemRestorePointCreationFrequency -Value $old -Type DWord } }"
  ] },
  'component-cleanup-run': { order: 1, action: true, commands: ['DISM.exe /Online /Cleanup-Image /StartComponentCleanup /Quiet /NoRestart'] },
  'activity-history-off': { reg: [
    reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System', 'EnableActivityFeed', 'DWord', 0),
    reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System', 'PublishUserActivities', 'DWord', 0),
    reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System', 'UploadUserActivities', 'DWord', 0)
  ] },
  'consumer-features-off': { reg: [reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', 'DisableWindowsConsumerFeatures', 'DWord', 1)] },
  'telemetry-off': {
    reg: [
      reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', 'AllowTelemetry', 'DWord', 0),
      reg('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\DataCollection', 'AllowTelemetry', 'DWord', 0),
      reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', 'DoNotShowFeedbackNotifications', 'DWord', 1),
      reg('HKCU\\Software\\Microsoft\\Siuf\\Rules', 'NumberOfSIUFInPeriod', 'DWord', 0),
      reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'POWERSHELL_TELEMETRY_OPTOUT', 'String', '1')
    ],
    services: [{ name: 'DiagTrack', startType: 'Disabled' }, { name: 'WerSvc', startType: 'Disabled' }]
  },
  'location-tracking-off': {
    reg: [
      reg('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\location', 'Value', 'String', 'Deny'),
      reg('HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Sensor\\Overrides\\{BFA794E4-F964-4FDB-90F6-51056BFE4B44}', 'SensorPermissionState', 'DWord', 0),
      reg('HKLM\\SYSTEM\\Maps', 'AutoUpdateEnabled', 'DWord', 0)
    ],
    services: [{ name: 'lfsvc', startType: 'Disabled' }]
  },
  'delivery-optimization-off': { reg: [reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization', 'DODownloadMode', 'DWord', 0)] },
  'device-metadata-off': { reg: [reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Device Metadata', 'PreventDeviceMetadataFromNetwork', 'DWord', 1)] },
  'wpbt-off': { reg: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager', 'DisableWpbtExecution', 'DWord', 1)] },
  'hibernation-off': {
    reg: [
      reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power', 'HibernateEnabled', 'DWord', 0),
      reg('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FlyoutMenuSettings', 'ShowHibernateOption', 'DWord', 0)
    ],
    commands: ['powercfg.exe /hibernate off'], undo: ['powercfg.exe /hibernate on']
  },
  'end-task-taskbar': { reg: [reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarDeveloperSettings', 'TaskbarEndTask', 'DWord', 1)] },
  'background-apps-off': { reg: [reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications', 'GlobalUserDisabled', 'DWord', 1)] },
  'storage-sense-off': { reg: [reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\StorageSense\\Parameters\\StoragePolicy', '01', 'DWord', 0)] },
  'reserved-storage-off': { commands: ['DISM.exe /Online /Set-ReservedStorageState /State:Disabled /Quiet'], undo: ['DISM.exe /Online /Set-ReservedStorageState /State:Enabled /Quiet'] },
  'visual-effects-performance': { reg: [
    reg('HKCU\\Control Panel\\Desktop', 'DragFullWindows', 'String', '0'),
    reg('HKCU\\Control Panel\\Desktop', 'MenuShowDelay', 'String', '200'),
    reg('HKCU\\Control Panel\\Desktop\\WindowMetrics', 'MinAnimate', 'String', '0'),
    reg('HKCU\\Control Panel\\Keyboard', 'KeyboardDelay', 'String', '0'),
    reg(EXPLORER_ADV, 'ListviewAlphaSelect', 'DWord', 0),
    reg(EXPLORER_ADV, 'ListviewShadow', 'DWord', 0),
    reg(EXPLORER_ADV, 'TaskbarAnimations', 'DWord', 0),
    reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects', 'VisualFXSetting', 'DWord', 3),
    reg('HKCU\\Software\\Microsoft\\Windows\\DWM', 'EnableAeroPeek', 'DWord', 0),
    reg('HKCU\\Control Panel\\Desktop', 'UserPreferencesMask', 'Binary', [0x90, 0x12, 0x03, 0x80, 0x10, 0x00, 0x00, 0x00])
  ] },
  'utc-time': { reg: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\TimeZoneInformation', 'RealTimeIsUniversal', 'QWord', 1)] },
  'classic-context-menu': {
    keys: [{ path: 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32', root: 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}' }],
    restartExplorer: true
  },
  'home-gallery-hide': { reg: [
    reg('HKCU\\Software\\Classes\\CLSID\\{e88865ea-0e1c-4e20-9aa6-edcd0212c87c}', 'System.IsPinnedToNameSpaceTree', 'DWord', 0),
    reg('HKCU\\Software\\Classes\\CLSID\\{f874310e-b6b7-47dc-bc84-b9e6b38f5903}', 'System.IsPinnedToNameSpaceTree', 'DWord', 0),
    reg(EXPLORER_ADV, 'LaunchTo', 'DWord', 1)
  ], restartExplorer: true },
  'notifications-calendar-off': { reg: [
    reg('HKCU\\Software\\Policies\\Microsoft\\Windows\\Explorer', 'DisableNotificationCenter', 'DWord', 1),
    reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications', 'ToastEnabled', 'DWord', 0)
  ], restartExplorer: true },
  'teredo-off': { commands: ['netsh.exe interface teredo set state disabled'], undo: ['netsh.exe interface teredo set state default'] },
  'prefer-ipv4': { group: 'ipv6', reg: [reg(TCPIP6, 'DisabledComponents', 'DWord', 32)] },
  'ipv6-off': { group: 'ipv6', reg: [reg(TCPIP6, 'DisabledComponents', 'DWord', 255)],
    commands: ['Disable-NetAdapterBinding -Name * -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue'],
    undo: ['Enable-NetAdapterBinding -Name * -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue'] },
  'edge-debloat': { reg: [
    ['PersonalizationReportingEnabled', 0], ['ShowRecommendationsEnabled', 0], ['HideFirstRunExperience', 1], ['UserFeedbackAllowed', 0],
    ['ConfigureDoNotTrack', 1], ['AlternateErrorPagesEnabled', 0], ['EdgeCollectionsEnabled', 0], ['EdgeShoppingAssistantEnabled', 0],
    ['MicrosoftEdgeInsiderPromotionEnabled', 0], ['ShowMicrosoftRewards', 0], ['WebWidgetAllowed', 0], ['DiagnosticData', 0],
    ['EdgeAssetDeliveryServiceEnabled', 0], ['CryptoWalletEnabled', 0], ['WalletDonationEnabled', 0]
  ].map(([n, v]) => reg(EDGE_POL, n, 'DWord', v)).concat([reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\EdgeUpdate', 'CreateDesktopShortcutDefault', 'DWord', 0)]) },
  'brave-debloat': { reg: [
    ['BraveRewardsDisabled', 1], ['BraveWalletDisabled', 1], ['BraveVPNDisabled', 1], ['BraveAIChatEnabled', 0], ['BraveNewsDisabled', 1],
    ['BraveTalkDisabled', 1], ['TorDisabled', 1], ['BraveStatsPingEnabled', 0], ['BraveP3AEnabled', 0], ['BraveWebDiscoveryEnabled', 0], ['MetricsReportingEnabled', 0]
  ].map(([n, v]) => reg(BRAVE_POL, n, 'DWord', v)) },
  'windows-ai-off': {
    reg: [
      reg('HKCU\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot', 'TurnOffWindowsCopilot', 'DWord', 1),
      reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsCopilot', 'TurnOffWindowsCopilot', 'DWord', 1),
      reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI', 'DisableAIDataAnalysis', 'DWord', 1),
      reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI', 'AllowRecallEnablement', 'DWord', 0),
      reg('HKLM\\SOFTWARE\\Policies\\WindowsNotepad', 'DisableAIFeatures', 'DWord', 1)
    ],
    // Recall is an optional feature on Copilot+ PCs; remember whether it was on so Undo only re-enables it if it was.
    commands: ["$f = Get-WindowsOptionalFeature -Online -FeatureName Recall -ErrorAction SilentlyContinue; $m='HKLM:\\SOFTWARE\\OpenCrate'; if (-not (Test-Path $m)) { New-Item -Path $m -Force | Out-Null }; if ($f -and $f.State -eq 'Enabled') { Set-ItemProperty -Path $m -Name RecallWasEnabled -Value 1 -Type DWord; Disable-WindowsOptionalFeature -Online -FeatureName Recall -NoRestart -ErrorAction Stop | Out-Null } else { Set-ItemProperty -Path $m -Name RecallWasEnabled -Value 0 -Type DWord }"],
    undo: ["$m='HKLM:\\SOFTWARE\\OpenCrate'; $was=(Get-ItemProperty -Path $m -Name RecallWasEnabled -ErrorAction SilentlyContinue).RecallWasEnabled; if ($was -eq 1) { Enable-WindowsOptionalFeature -Online -FeatureName Recall -NoRestart -ErrorAction SilentlyContinue | Out-Null }; Remove-ItemProperty -Path $m -Name RecallWasEnabled -ErrorAction SilentlyContinue"]
  }
};

// Split one tweak into its current-user part and its machine part.
function splitSystemTweak(id) {
  const def = SYSTEM_TWEAKS[id];
  if (!def) return null;
  const toPS = (e) => (e.remove ? { path: registryProviderPath(e.path), name: e.name, remove: true } : { path: registryProviderPath(e.path), name: e.name, type: e.type, value: e.value });
  const user = { id, reg: (def.reg || []).filter((e) => isUserHive(e.path)).map(toPS), keys: [], services: [], commands: [], undo: [] };
  const machine = { id, reg: (def.reg || []).filter((e) => !isUserHive(e.path)).map(toPS), keys: [], services: (def.services || []).map((s) => ({ ...s })), commands: [...(def.commands || [])], undo: [...(def.undo || [])] };
  for (const k of def.keys || []) (isUserHive(k.path) ? user : machine).keys.push({ path: registryProviderPath(k.path), root: registryProviderPath(k.root) });
  const has = (part) => part.reg.length || part.keys.length || part.services.length || part.commands.length || part.undo.length;
  return { id, user: has(user) ? user : null, machine: has(machine) ? machine : null, def };
}
function systemTweakNeedsAdmin(id) { const s = splitSystemTweak(id); return Boolean(s && s.machine); }

// Shared PowerShell helpers: read / write / delete a registry value via the Registry:: provider.
const PS_REGISTRY_HELPERS = `
function OCRead($p, $n) {
  $k = Get-Item -LiteralPath $p -ErrorAction SilentlyContinue
  if ($null -eq $k -or (@($k.GetValueNames()) -notcontains $n)) { return [pscustomobject]@{ path=$p; name=$n; exists=$false; value=$null; kind=$null } }
  $v = $k.GetValue($n, $null, 'DoNotExpandEnvironmentNames'); $kind = [string]$k.GetValueKind($n)
  if ($kind -eq 'Binary') { $v = @($v | ForEach-Object { [int]$_ }) }
  return [pscustomobject]@{ path=$p; name=$n; exists=$true; value=$v; kind=$kind }
}
function OCWrite($p, $n, $t, $v) {
  if (-not (Test-Path -LiteralPath $p)) { New-Item -Path $p -Force | Out-Null }
  switch ([string]$t) { 'Binary' { $v = [byte[]]@($v | ForEach-Object { [byte]$_ }) } 'DWord' { $v = [int]$v } 'QWord' { $v = [long]$v } 'MultiString' { $v = [string[]]@($v) } default { $v = [string]$v; $t = $(if ([string]$t -eq 'ExpandString') { 'ExpandString' } else { 'String' }) } }
  New-ItemProperty -LiteralPath $p -Name $n -PropertyType $t -Value $v -Force | Out-Null
}
function OCDelete($p, $n) { if (Test-Path -LiteralPath $p) { Remove-ItemProperty -LiteralPath $p -Name $n -Force -ErrorAction SilentlyContinue } }
function OCRun($c) {
  $global:LASTEXITCODE = 0
  & ([scriptblock]::Create($c))
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 3010 -and $null -ne $LASTEXITCODE) { throw ("Command failed with exit code " + $LASTEXITCODE + ": " + $c) }
}
function OCEmit($obj, $file) {
  $json = ConvertTo-Json -InputObject @($obj) -Depth 8 -Compress
  if ($file) { Set-Content -LiteralPath $file -Value $json -Encoding UTF8 }
  [Console]::Out.WriteLine('OPENCRATE_JSON:' + $json)
}
`;

// mode 'apply': capture (when no saved backup yet) then change. mode 'undo': restore from backup.
function buildSystemTweakScript(mode, parts, resultFile, restartExplorer = false) {
  const json = JSON.stringify(parts);
  const body = mode === 'apply' ? `
    foreach ($t in $parts) {
      $r = [ordered]@{ id=[string]$t.id; ok=$true; error=$null; backup=[ordered]@{ reg=@(); keys=@(); services=@() } }
      try {
        if ($t.capture) {
          foreach ($e in @($t.reg)) { $r.backup.reg += OCRead $e.path $e.name }
          foreach ($k in @($t.keys)) { $r.backup.keys += [pscustomobject]@{ path=$k.path; root=$k.root; rootExisted=[bool](Test-Path -LiteralPath $k.root); existed=[bool](Test-Path -LiteralPath $k.path) } }
          foreach ($s in @($t.services)) { $svc = Get-Service -Name $s.name -ErrorAction SilentlyContinue; $r.backup.services += [pscustomobject]@{ name=$s.name; startType=$(if ($svc) { [string]$svc.StartType } else { $null }) } }
        }
        foreach ($e in @($t.reg)) { if ($e.remove) { OCDelete $e.path $e.name } else { OCWrite $e.path $e.name $e.type $e.value } }
        foreach ($k in @($t.keys)) { New-Item -Path $k.path -Force -Value '' | Out-Null }
        foreach ($s in @($t.services)) { $svc = Get-Service -Name $s.name -ErrorAction SilentlyContinue; if ($svc) { if ($s.startType -eq 'Disabled') { Stop-Service -Name $s.name -Force -ErrorAction SilentlyContinue }; Set-Service -Name $s.name -StartupType $s.startType -ErrorAction Stop } }
        foreach ($c in @($t.commands)) { OCRun $c }
      } catch { $r.ok = $false; $r.error = $_.Exception.Message }
      $results += [pscustomobject]$r
    }` : `
    foreach ($t in $parts) {
      $r = [ordered]@{ id=[string]$t.id; ok=$true; error=$null }
      try {
        foreach ($e in @($t.backup.reg)) { if ($e.exists) { OCWrite $e.path $e.name $e.kind $e.value } else { OCDelete $e.path $e.name } }
        foreach ($k in @($t.backup.keys)) { if (-not $k.rootExisted) { Remove-Item -LiteralPath $k.root -Recurse -Force -ErrorAction SilentlyContinue } elseif (-not $k.existed) { Remove-Item -LiteralPath $k.path -Recurse -Force -ErrorAction SilentlyContinue } }
        foreach ($s in @($t.backup.services)) { if (@('Automatic','Manual','Disabled') -contains [string]$s.startType) { Set-Service -Name $s.name -StartupType $s.startType -ErrorAction SilentlyContinue } }
        foreach ($c in @($t.undo)) { OCRun $c }
      } catch { $r.ok = $false; $r.error = $_.Exception.Message }
      $results += [pscustomobject]$r
    }`;
  return `
    $ErrorActionPreference = 'Stop'
    ${PS_REGISTRY_HELPERS}
    $parts = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
    $results = @()
    ${body}
    ${restartExplorer ? "Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue" : ''}
    OCEmit $results ${resultFile ? powershellLiteral(resultFile) : '$null'}
  `;
}

// Run a script un-elevated, or once elevated (UAC), without ever putting the script on
// the command line (Windows caps command lines at 32,767 characters, which large tweak
// batches exceed). The script is written to a private temp folder; a short stub reads it,
// checks its SHA-256 against the value OpenCrate computed, and only then runs exactly the
// text it verified — so nothing can swap the file between writing it and running it as admin.
function scriptStub(scriptPath, sha256) {
  return `$ErrorActionPreference='Stop'; $p=${powershellLiteral(scriptPath)}; $c=[IO.File]::ReadAllText($p, [Text.Encoding]::UTF8); $sha=[Security.Cryptography.SHA256]::Create(); $h=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($c)))).Replace('-',''); if ($h -ne ${powershellLiteral(sha256.toUpperCase())}) { [Console]::Out.WriteLine('OPENCRATE_SCRIPT_TAMPERED'); exit 87 }; & ([scriptblock]::Create($c))`;
}
async function runOpenCrateScript(buildScript, elevated, timeout = 600000) {
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencrate-'));
    const resultFile = elevated ? path.join(dir, 'result.json') : null;
    const script = `$ProgressPreference='SilentlyContinue'\r\n${buildScript(resultFile)}`;
    const scriptPath = path.join(dir, 'task.ps1');
    fs.writeFileSync(scriptPath, script, { encoding: 'utf8', mode: 0o600 });
    const sha256 = createHash('sha256').update(script, 'utf8').digest('hex');
    const stub = scriptStub(scriptPath, sha256);
    if (!elevated) {
      const result = await runPowerShell(stub, timeout, 600000);
      if (/OPENCRATE_SCRIPT_TAMPERED/.test(String(result.stdout || ''))) return { ok: false, message: 'OpenCrate stopped because its temporary script was changed before it could run.' };
      const decoded = extractPowerShellJson(result);
      if (!decoded.ok) return { ok: false, message: result.message || 'Windows did not return a result.', output: cleanPowerShellDiagnostics(result.stderr || result.output) };
      return { ok: true, value: Array.isArray(decoded.value) ? decoded.value : [decoded.value] };
    }
    const stubEncoded = Buffer.from(stub, 'utf16le').toString('base64');
    // Start-Process -Verb RunAs shows the Windows approval prompt (or runs straight away if OpenCrate is already elevated).
    const launcher = `
      $ErrorActionPreference = 'Stop'
      try {
        $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',${powershellLiteral(stubEncoded)})
        [Console]::Out.WriteLine('OPENCRATE_ELEVATED_EXIT:' + $proc.ExitCode)
      } catch { [Console]::Out.WriteLine('OPENCRATE_UAC_DECLINED:' + $_.Exception.Message) }
    `;
    const launch = await runPowerShell(launcher, timeout, 60000);
    const text = String(launch.stdout || launch.output || '');
    if (/OPENCRATE_UAC_DECLINED/.test(text)) return { ok: false, declined: true, message: 'Administrator approval was declined, so nothing that needs admin rights was changed.' };
    const exit = (/OPENCRATE_ELEVATED_EXIT:(-?\d+)/.exec(text) || [])[1];
    if (exit === '87') return { ok: false, message: 'OpenCrate stopped because its temporary script was changed before it could run as administrator.' };
    if (!launch.ok && exit === undefined) return { ok: false, message: `Windows could not start the administrator step. ${launch.message || ''}`.trim(), output: cleanPowerShellDiagnostics(launch.stderr || launch.output) };
    try {
      const parsed = JSON.parse(fs.readFileSync(resultFile, 'utf8').replace(/^﻿/, ''));
      return { ok: true, value: Array.isArray(parsed) ? parsed : [parsed] };
    } catch (error) {
      return { ok: false, message: `The administrator step ran (exit code ${exit ?? 'unknown'}), but its result could not be read back. ${error.message}` };
    }
  } catch (error) {
    return { ok: false, message: `OpenCrate could not prepare the Windows script. ${error.message}` };
  } finally {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
}

// Apply several system tweaks in one go: machine parts first (one UAC prompt),
// then current-user parts only for tweaks whose machine part succeeded.
handleIpc('tweaks:apply-system', async (_event, payload = {}) => {
  ensureWindows();
  const requested = [...new Set((Array.isArray(payload.ids) ? payload.ids : []).map(String))].filter((id) => SYSTEM_TWEAKS[id] && catalog.debloat.some((d) => d.id === id));
  if (!requested.length) return { ok: false, message: 'No system tweaks were selected.' };
  const results = {};
  // Mutually exclusive groups (e.g. the two IPv6 modes write the same value).
  const groupsTaken = new Map();
  const ids = [];
  for (const id of requested.sort((a, b) => (SYSTEM_TWEAKS[a].order ?? 50) - (SYSTEM_TWEAKS[b].order ?? 50))) {
    const group = SYSTEM_TWEAKS[id].group;
    if (group) {
      const appliedSibling = Object.keys(SYSTEM_TWEAKS).find((other) => other !== id && SYSTEM_TWEAKS[other].group === group && store.debloatState[other]?.applied);
      if (appliedSibling || groupsTaken.has(group)) { results[id] = { ok: false, message: `This conflicts with "${catalog.debloat.find((d) => d.id === (appliedSibling || groupsTaken.get(group)))?.title}". Undo that one first, or apply only one of them.` }; continue; }
      groupsTaken.set(group, id);
    }
    ids.push(id);
  }
  const split = ids.map(splitSystemTweak);
  const machineParts = split.filter((s) => s.machine).map((s) => ({ ...s.machine, capture: !store.debloatState[s.id]?.sysBackup?.machine }));
  const machineResults = new Map();
  if (machineParts.length) {
    const run = await runOpenCrateScript((file) => buildSystemTweakScript('apply', machineParts, file), true);
    if (!run.ok) {
      for (const s of split) if (s.machine) results[s.id] = { ok: false, declined: Boolean(run.declined), message: run.message, output: run.output };
    } else for (const row of run.value) machineResults.set(row.id, row);
  }
  const userCandidates = split.filter((s) => s.user && !results[s.id] && (!s.machine || machineResults.get(s.id)?.ok));
  const userParts = userCandidates.map((s) => ({ ...s.user, capture: !store.debloatState[s.id]?.sysBackup?.user }));
  const userResults = new Map();
  if (userParts.length) {
    const restart = userCandidates.some((s) => s.def.restartExplorer);
    const run = await runOpenCrateScript((file) => buildSystemTweakScript('apply', userParts, file, restart), false);
    if (!run.ok) for (const s of userCandidates) results[s.id] = { ok: false, message: run.message, output: run.output };
    else for (const row of run.value) userResults.set(row.id, row);
  }
  let changed = false;
  for (const s of split) {
    if (results[s.id]) continue;
    const m = machineResults.get(s.id); const u = userResults.get(s.id);
    const okMachine = !s.machine || Boolean(m?.ok); const okUser = !s.user || Boolean(u?.ok);
    const previous = store.debloatState[s.id]?.sysBackup || {};
    const sysBackup = { user: previous.user || (u?.backup ?? null), machine: previous.machine || (m?.backup ?? null) };
    const ok = okMachine && okUser;
    if (!s.def.action) store.debloatState[s.id] = { applied: ok, sysBackup, appliedAt: ok ? new Date().toISOString() : store.debloatState[s.id]?.appliedAt, manualAction: false };
    else if (ok) store.debloatState[s.id] = { applied: true, appliedAt: new Date().toISOString(), action: true };
    changed = true;
    const title = catalog.debloat.find((d) => d.id === s.id)?.title || s.id;
    results[s.id] = ok
      ? { ok: true, message: s.def.action ? `${title}: done.` : `${title} applied. The previous values were saved so you can undo it.` }
      : { ok: false, message: `${title}: ${(m && !m.ok && m.error) || (u && !u.ok && u.error) || 'Windows did not confirm the change.'}${s.def.action ? '' : ' Any part that did change can be reverted with Undo.'}` };
  }
  if (changed) saveStore();
  return { ok: true, results, restartRecommended: ids.some((id) => ['hibernation-off', 'prefer-ipv4', 'ipv6-off', 'utc-time', 'visual-effects-performance', 'wpbt-off', 'windows-ai-off', 'reserved-storage-off'].includes(id)) };
});

async function undoSystemTweak(id) {
  const saved = store.debloatState[id];
  const s = splitSystemTweak(id);
  if (!s || s.def.action) return { ok: false, message: 'This action cannot be undone.' };
  if (!saved?.sysBackup) return { ok: false, message: 'No saved values were found for this tweak, so there is nothing to undo.' };
  const title = catalog.debloat.find((d) => d.id === id)?.title || id;
  const errors = [];
  if (s.machine && saved.sysBackup.machine) {
    const run = await runOpenCrateScript((file) => buildSystemTweakScript('undo', [{ id, backup: saved.sysBackup.machine, undo: s.machine.undo }], file), true);
    if (!run.ok) return { ok: false, declined: run.declined, message: run.message };
    if (!run.value[0]?.ok) errors.push(run.value[0]?.error || 'machine settings');
  }
  if (s.user && saved.sysBackup.user) {
    const run = await runOpenCrateScript((file) => buildSystemTweakScript('undo', [{ id, backup: saved.sysBackup.user, undo: [] }], file, Boolean(s.def.restartExplorer)), false);
    if (!run.ok) errors.push(run.message);
    else if (!run.value[0]?.ok) errors.push(run.value[0]?.error || 'user settings');
  }
  if (errors.length) return { ok: false, message: `${title}: some values could not be restored (${errors.join('; ')}). The saved values are kept so you can try again.` };
  delete store.debloatState[id];
  saveStore();
  return { ok: true, message: `${title} undone. The original Windows values were restored.` };
}

// ---------------------------------------------------------------------------
// Preferences: live on/off switches (WinUtil's "Customize Preferences").
// ---------------------------------------------------------------------------
const PREFS_SEARCH = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Search';
const START_HIDE = [
  ['HKLM\\SOFTWARE\\Microsoft\\PolicyManager\\current\\device\\Start', 'HideRecommendedSection'],
  ['HKLM\\SOFTWARE\\Microsoft\\PolicyManager\\current\\device\\Education', 'IsEducationEnvironment'],
  ['HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Explorer', 'HideRecommendedSection']
];
const PREFERENCE_TOGGLES = [
  { id: 'bsod-verbose', defaultOn: false, on: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CrashControl', 'DisplayParameters', 'DWord', 1), reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CrashControl', 'DisableEmoticon', 'DWord', 1)], off: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CrashControl', 'DisplayParameters', 'DWord', 0), reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CrashControl', 'DisableEmoticon', 'DWord', 0)] },
  { id: 'dark-theme', defaultOn: false, on: [reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', 'AppsUseLightTheme', 'DWord', 0), reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', 'SystemUsesLightTheme', 'DWord', 0)], off: [reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', 'AppsUseLightTheme', 'DWord', 1), reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', 'SystemUsesLightTheme', 'DWord', 1)] },
  { id: 'long-paths', defaultOn: false, on: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', 'LongPathsEnabled', 'DWord', 1)], off: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', 'LongPathsEnabled', 'DWord', 0)] },
  { id: 'file-extensions', defaultOn: false, on: [reg(EXPLORER_ADV, 'HideFileExt', 'DWord', 0)], off: [reg(EXPLORER_ADV, 'HideFileExt', 'DWord', 1)], restartExplorer: true },
  { id: 'hidden-files', defaultOn: false, on: [reg(EXPLORER_ADV, 'Hidden', 'DWord', 1)], off: [reg(EXPLORER_ADV, 'Hidden', 'DWord', 2)], restartExplorer: true },
  { id: 'game-mode', defaultOn: true, on: [reg('HKCU\\Software\\Microsoft\\GameBar', 'AllowAutoGameMode', 'DWord', 1), reg('HKCU\\Software\\Microsoft\\GameBar', 'AutoGameModeEnabled', 'DWord', 1)], off: [reg('HKCU\\Software\\Microsoft\\GameBar', 'AllowAutoGameMode', 'DWord', 0), reg('HKCU\\Software\\Microsoft\\GameBar', 'AutoGameModeEnabled', 'DWord', 0)] },
  { id: 'lock-screen-off', defaultOn: false, on: [reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization', 'NoLockScreen', 'DWord', 1)], off: [regRemove('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization', 'NoLockScreen')] },
  { id: 'logon-blur', defaultOn: true, on: [reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System', 'DisableAcrylicBackgroundOnLogon', 'DWord', 0)], off: [reg('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System', 'DisableAcrylicBackgroundOnLogon', 'DWord', 1)] },
  { id: 'logon-verbose', defaultOn: false, on: [reg('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', 'VerboseStatus', 'DWord', 1)], off: [reg('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', 'VerboseStatus', 'DWord', 0)] },
  { id: 'new-outlook', defaultOn: false, on: [reg('HKCU\\Software\\Microsoft\\Office\\16.0\\Outlook\\Preferences', 'UseNewOutlook', 'DWord', 1), reg('HKCU\\Software\\Microsoft\\Office\\16.0\\Outlook\\Options\\General', 'HideNewOutlookToggle', 'DWord', 0)], off: [reg('HKCU\\Software\\Microsoft\\Office\\16.0\\Outlook\\Preferences', 'UseNewOutlook', 'DWord', 0), reg('HKCU\\Software\\Microsoft\\Office\\16.0\\Outlook\\Options\\General', 'HideNewOutlookToggle', 'DWord', 1)] },
  { id: 'mouse-acceleration', defaultOn: true, on: [reg('HKCU\\Control Panel\\Mouse', 'MouseSpeed', 'String', '1'), reg('HKCU\\Control Panel\\Mouse', 'MouseThreshold1', 'String', '6'), reg('HKCU\\Control Panel\\Mouse', 'MouseThreshold2', 'String', '10')], off: [reg('HKCU\\Control Panel\\Mouse', 'MouseSpeed', 'String', '0'), reg('HKCU\\Control Panel\\Mouse', 'MouseThreshold1', 'String', '0'), reg('HKCU\\Control Panel\\Mouse', 'MouseThreshold2', 'String', '0')] },
  { id: 'numlock-startup', defaultOn: false, on: [reg('HKCU\\Control Panel\\Keyboard', 'InitialKeyboardIndicators', 'String', '2'), reg('HKU\\.DEFAULT\\Control Panel\\Keyboard', 'InitialKeyboardIndicators', 'String', '2')], off: [reg('HKCU\\Control Panel\\Keyboard', 'InitialKeyboardIndicators', 'String', '0'), reg('HKU\\.DEFAULT\\Control Panel\\Keyboard', 'InitialKeyboardIndicators', 'String', '0')] },
  { id: 's0-network', defaultOn: true, on: [reg('HKCU\\Software\\Policies\\Microsoft\\Power\\PowerSettings\\f15576e8-98b7-4186-b944-eafa664402d9', 'ACSettingIndex', 'DWord', 1)], off: [reg('HKCU\\Software\\Policies\\Microsoft\\Power\\PowerSettings\\f15576e8-98b7-4186-b944-eafa664402d9', 'ACSettingIndex', 'DWord', 0)] },
  { id: 's3-sleep', defaultOn: false, on: [reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power', 'PlatformAoAcOverride', 'DWord', 0)], off: [regRemove('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power', 'PlatformAoAcOverride')] },
  { id: 'scrollbars-visible', defaultOn: false, on: [reg('HKCU\\Control Panel\\Accessibility', 'DynamicScrollbars', 'DWord', 0)], off: [reg('HKCU\\Control Panel\\Accessibility', 'DynamicScrollbars', 'DWord', 1)] },
  { id: 'settings-home', defaultOn: true, on: [regRemove('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer', 'SettingsPageVisibility')], off: [reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer', 'SettingsPageVisibility', 'String', 'hide:home')] },
  { id: 'start-bing-search', defaultOn: true, on: [reg(PREFS_SEARCH, 'BingSearchEnabled', 'DWord', 1)], off: [reg(PREFS_SEARCH, 'BingSearchEnabled', 'DWord', 0)] },
  { id: 'start-recommendations', defaultOn: true, on: START_HIDE.map(([p, n]) => reg(p, n, 'DWord', 0)), off: START_HIDE.map(([p, n]) => reg(p, n, 'DWord', 1)), restartExplorer: true },
  { id: 'sticky-keys', defaultOn: true, offProbe: true, on: [reg('HKCU\\Control Panel\\Accessibility\\StickyKeys', 'Flags', 'String', '510')], off: [reg('HKCU\\Control Panel\\Accessibility\\StickyKeys', 'Flags', 'String', '58')] },
  { id: 'battery-percentage', defaultOn: false, on: [reg(EXPLORER_ADV, 'IsBatteryPercentageEnabled', 'DWord', 1)], off: [regRemove(EXPLORER_ADV, 'IsBatteryPercentageEnabled')], restartExplorer: true },
  { id: 'taskbar-centered', defaultOn: true, on: [reg(EXPLORER_ADV, 'TaskbarAl', 'DWord', 1)], off: [reg(EXPLORER_ADV, 'TaskbarAl', 'DWord', 0)] },
  { id: 'taskbar-search', defaultOn: true, on: [reg(PREFS_SEARCH, 'SearchboxTaskbarMode', 'DWord', 1)], off: [reg(PREFS_SEARCH, 'SearchboxTaskbarMode', 'DWord', 0)] },
  { id: 'taskbar-task-view', defaultOn: true, on: [reg(EXPLORER_ADV, 'ShowTaskViewButton', 'DWord', 1)], off: [reg(EXPLORER_ADV, 'ShowTaskViewButton', 'DWord', 0)] },
  { id: 'window-snapping', defaultOn: true, on: [reg('HKCU\\Control Panel\\Desktop', 'WindowArrangementActive', 'String', '1')], off: [reg('HKCU\\Control Panel\\Desktop', 'WindowArrangementActive', 'String', '0')] }
];
const prefById = (id) => PREFERENCE_TOGGLES.find((p) => p.id === id) || null;
const prefNeedsAdmin = (p) => [...p.on, ...p.off].some((e) => !isUserHive(e.path));

// Decide on/off from the values currently in the registry.
function evaluatePreferenceState(pref, values) {
  const lookup = (e) => values.find((v) => v.path === registryProviderPath(e.path) && v.name === e.name);
  const matches = (e) => { const v = lookup(e); if (e.remove) return !v?.exists; return Boolean(v?.exists) && String(Array.isArray(v.value) ? v.value.join(',') : v.value) === String(e.value); };
  if (pref.offProbe) { const offSet = pref.off.filter((e) => !e.remove); if (offSet.every((e) => !lookup(e)?.exists)) return pref.defaultOn; return !offSet.every(matches); }
  const concrete = pref.on.filter((e) => !e.remove);
  if (concrete.length && concrete.every((e) => !lookup(e)?.exists)) return pref.defaultOn;
  if (!concrete.length) return pref.on.every(matches);
  return pref.on.every(matches);
}
function buildReadValuesScript(entries) {
  const json = JSON.stringify(entries.map((e) => ({ path: registryProviderPath(e.path), name: e.name })));
  return `
    $ErrorActionPreference = 'SilentlyContinue'
    ${PS_REGISTRY_HELPERS}
    $items = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
    $out = @(); foreach ($i in $items) { $out += OCRead $i.path $i.name }
    OCEmit $out $null
  `;
}
function buildWriteEntriesScript(entries, resultFile, restartExplorer) {
  const json = JSON.stringify(entries.map((e) => (e.remove ? { path: registryProviderPath(e.path), name: e.name, remove: true } : { path: registryProviderPath(e.path), name: e.name, type: e.type, value: e.value })));
  return `
    $ErrorActionPreference = 'Stop'
    ${PS_REGISTRY_HELPERS}
    $items = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
    $res = [ordered]@{ ok=$true; error=$null }
    try { foreach ($e in $items) { if ($e.remove) { OCDelete $e.path $e.name } else { OCWrite $e.path $e.name $e.type $e.value } } } catch { $res.ok = $false; $res.error = $_.Exception.Message }
    ${restartExplorer ? "Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue" : ''}
    OCEmit ([pscustomobject]$res) ${resultFile ? powershellLiteral(resultFile) : '$null'}
  `;
}
async function readPreferenceStates(prefs = PREFERENCE_TOGGLES) {
  const entries = []; const seen = new Set();
  for (const p of prefs) for (const e of [...p.on, ...p.off]) { const key = `${e.path}|${e.name}`; if (!seen.has(key)) { seen.add(key); entries.push(e); } }
  const run = await runOpenCrateScript(() => buildReadValuesScript(entries), false, 90000);
  if (!run.ok) return null;
  return Object.fromEntries(prefs.map((p) => [p.id, evaluatePreferenceState(p, run.value)]));
}
// Is OpenCrate itself running elevated? fltmc.exe only succeeds for administrators. When it
// is, Start-Process -Verb RunAs runs straight away, so admin changes apply without a prompt.
let elevatedCache = null;
function isProcessElevated() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (elevatedCache !== null) return Promise.resolve(elevatedCache);
  return new Promise((resolve) => {
    let done = false; const finish = (v) => { if (!done) { done = true; elevatedCache = v; resolve(v); } };
    try {
      const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fltmc.exe'), [], { windowsHide: true, stdio: 'ignore' });
      child.once('error', () => finish(false)); child.once('exit', (code) => finish(code === 0));
      setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish(false); }, 5000);
    } catch { finish(false); }
  });
}
handleIpc('prefs:get', async () => {
  ensureWindows();
  const states = await readPreferenceStates();
  if (!states) return { ok: false, message: 'Could not read the current Windows preferences.' };
  return { ok: true, items: PREFERENCE_TOGGLES.map((p) => ({ id: p.id, on: states[p.id], admin: prefNeedsAdmin(p), restartExplorer: Boolean(p.restartExplorer) })), mpo: await readMpoMode(), elevated: await isProcessElevated() };
});
handleIpc('prefs:set', async (_event, payload = {}) => {
  ensureWindows();
  const pref = prefById(String(payload.id || ''));
  if (!pref) return { ok: false, message: 'Unknown preference.' };
  const entries = payload.on ? pref.on : pref.off;
  const machine = entries.filter((e) => !isUserHive(e.path)); const user = entries.filter((e) => isUserHive(e.path));
  if (machine.length) {
    const run = await runOpenCrateScript((file) => buildWriteEntriesScript(machine, file, false), true, 120000);
    if (!run.ok) return { ok: false, declined: run.declined, message: run.message };
    if (!run.value[0]?.ok) return { ok: false, message: run.value[0]?.error || 'Windows did not accept the change.' };
  }
  if (user.length) {
    const run = await runOpenCrateScript(() => buildWriteEntriesScript(user, null, Boolean(pref.restartExplorer)), false, 120000);
    if (!run.ok || !run.value[0]?.ok) return { ok: false, message: run.message || run.value?.[0]?.error || 'Windows did not accept the change.' };
  }
  const states = await readPreferenceStates([pref]);
  return { ok: true, on: states ? states[pref.id] : Boolean(payload.on) };
});

// Multiplane overlay: enabled (Windows default) / disabled for compatibility / fully disabled.
const MPO_DWM = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\Dwm';
const MPO_GFX = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';
async function readMpoMode() {
  const run = await runOpenCrateScript(() => buildReadValuesScript([{ path: MPO_DWM, name: 'OverlayTestMode' }, { path: MPO_GFX, name: 'DisableOverlays' }]), false, 60000);
  if (!run.ok) return 'enabled';
  const overlay = run.value.find((v) => v.name === 'OverlayTestMode'); const disable = run.value.find((v) => v.name === 'DisableOverlays');
  if (disable?.exists && Number(disable.value) === 1) return 'off';
  if (overlay?.exists && Number(overlay.value) === 5) return 'compat';
  return 'enabled';
}
handleIpc('system:set-mpo', async (_event, payload = {}) => {
  ensureWindows();
  const mode = ['enabled', 'compat', 'off'].includes(payload.mode) ? payload.mode : 'enabled';
  const entries = mode === 'enabled' ? [regRemove(MPO_DWM, 'OverlayTestMode'), regRemove(MPO_GFX, 'DisableOverlays')]
    : mode === 'compat' ? [reg(MPO_DWM, 'OverlayTestMode', 'DWord', 5), regRemove(MPO_GFX, 'DisableOverlays')]
      : [reg(MPO_DWM, 'OverlayTestMode', 'DWord', 5), reg(MPO_GFX, 'DisableOverlays', 'DWord', 1)];
  const run = await runOpenCrateScript((file) => buildWriteEntriesScript(entries, file, false), true, 120000);
  if (!run.ok) return { ok: false, declined: run.declined, message: run.message };
  if (!run.value[0]?.ok) return { ok: false, message: run.value[0]?.error || 'Windows did not accept the change.' };
  return { ok: true, mode: await readMpoMode(), message: 'Multiplane overlay updated. Restart Windows for it to take effect.' };
});

// DNS provider for every connected network adapter (IPv4).
const DNS_PROVIDERS = {
  auto: { label: 'Automatic (from your router / DHCP)', servers: [] },
  cloudflare: { label: 'Cloudflare', servers: ['1.1.1.1', '1.0.0.1'] },
  'cloudflare-malware': { label: 'Cloudflare — block malware', servers: ['1.1.1.2', '1.0.0.2'] },
  'cloudflare-family': { label: 'Cloudflare — block malware & adult content', servers: ['1.1.1.3', '1.0.0.3'] },
  google: { label: 'Google', servers: ['8.8.8.8', '8.8.4.4'] },
  quad9: { label: 'Quad9 — blocks malicious domains', servers: ['9.9.9.9', '149.112.112.112'] },
  opendns: { label: 'OpenDNS', servers: ['208.67.222.222', '208.67.220.220'] },
  adguard: { label: 'AdGuard — block ads & trackers', servers: ['94.140.14.14', '94.140.15.15'] },
  'adguard-family': { label: 'AdGuard Family — ads, trackers & adult content', servers: ['94.140.14.15', '94.140.15.16'] }
};
handleIpc('system:get-dns', async () => {
  ensureWindows();
  const script = `
    $ErrorActionPreference = 'SilentlyContinue'
    ${PS_REGISTRY_HELPERS}
    $out = @()
    foreach ($a in @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' })) {
      $s = (Get-DnsClientServerAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4).ServerAddresses
      $out += [pscustomobject]@{ name=$a.Name; servers=@($s) }
    }
    OCEmit $out $null
  `;
  const run = await runOpenCrateScript(() => script, false, 60000);
  if (!run.ok) return { ok: false, message: 'Could not read the current DNS settings.' };
  const adapters = run.value.filter(Boolean);
  const first = adapters[0]?.servers || [];
  const provider = Object.entries(DNS_PROVIDERS).find(([id, p]) => id !== 'auto' && p.servers.length && p.servers.every((s, i) => first[i] === s))?.[0] || 'auto';
  return { ok: true, provider, adapters: adapters.map((a) => ({ name: a.name, servers: a.servers })), providers: Object.entries(DNS_PROVIDERS).map(([id, p]) => ({ id, label: p.label, servers: p.servers })) };
});
handleIpc('system:set-dns', async (_event, payload = {}) => {
  ensureWindows();
  const id = String(payload.provider || '');
  const provider = DNS_PROVIDERS[id];
  if (!provider) return { ok: false, message: 'Unknown DNS provider.' };
  const servers = provider.servers.filter((s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s));
  const script = (file) => `
    $ErrorActionPreference = 'Stop'
    ${PS_REGISTRY_HELPERS}
    $res = [ordered]@{ ok=$true; error=$null; adapters=@() }
    try {
      foreach ($a in @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' })) {
        ${servers.length ? `Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ServerAddresses @(${servers.map((s) => powershellLiteral(s)).join(',')})` : 'Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ResetServerAddresses'}
        $res.adapters += $a.Name
      }
      Clear-DnsClientCache -ErrorAction SilentlyContinue
    } catch { $res.ok = $false; $res.error = $_.Exception.Message }
    OCEmit ([pscustomobject]$res) ${file ? powershellLiteral(file) : '$null'}
  `;
  const run = await runOpenCrateScript(script, true, 120000);
  if (!run.ok) return { ok: false, declined: run.declined, message: run.message };
  const row = run.value[0] || {};
  if (!row.ok) return { ok: false, message: row.error || 'Windows did not accept the DNS change.' };
  return { ok: true, provider: id, adapters: row.adapters || [], message: `DNS set to ${provider.label} on ${(row.adapters || []).length} connected adapter(s).` };
});

// Ultimate Performance power plan (Microsoft's hidden scheme e9a42b02-…). Not meant for laptops.
const ULTIMATE_SCHEME = 'e9a42b02-d5df-448d-aa00-03f14749eb61';
const BALANCED_SCHEME = '381b4222-f694-41f0-9685-ff5bb260df2e';
function parsePowerSchemes(text) {
  return String(text || '').split(/\r?\n/).map((line) => /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+\((.+?)\)\s*(\*)?/i.exec(line))
    .filter(Boolean).map((m) => ({ guid: m[1].toLowerCase(), name: m[2], active: Boolean(m[3]) }));
}
function ultimateSchemes(schemes) {
  const known = new Set((store.preferences.ultimatePlanGuids || []).map((g) => String(g).toLowerCase()));
  return schemes.filter((s) => known.has(s.guid) || /ultimate performance/i.test(s.name));
}
// Linux only (the Windows installer creates its own shortcuts); the Linux backend replaces these handlers.
handleIpc('shortcuts:get', async () => ({ ok: true, supported: false }));
// System tools (system monitor, startup apps, services, repairs). Windows uses windows-system.js;
// on Linux the Linux backend replaces these handlers with linux-system.js.
let windowsToolsInstance = null;
function windowsTools() {
  if (process.platform !== 'win32') return null;
  if (!windowsToolsInstance) {
    windowsToolsInstance = require('./windows-system').createWindowsSystemTools({
      runPowerShell, runOpenCrateScript, powershellLiteral, extractPowerShellJson, runProcess, shell, app,
      getStore: () => store, saveStore, notifyRenderer
    });
  }
  return windowsToolsInstance;
}
for (const channel of ['sysmon:specs', 'sysmon:sample', 'sysmon:processes', 'sysmon:end-process', 'sysmon:stop', 'startup:list', 'startup:set', 'startup:remove', 'services:list', 'services:set', 'repairs:list', 'repairs:run']) {
  handleIpc(channel, async (event, payload) => {
    const tools = windowsTools();
    if (tools?.handlers[channel]) return tools.handlers[channel](event, payload);
    return { ok: channel === 'sysmon:stop', supported: false, items: [], message: 'This section is not available on this system.' };
  });
}
handleIpc('shortcuts:set', async () => ({ ok: false, message: 'The Windows installer manages OpenCrate\'s shortcuts.' }));
handleIpc('system:get-power-plan', async () => {
  ensureWindows();
  const result = await runProcess('powercfg.exe', ['/list'], { timeout: 20000, maxOutput: 20000 });
  const schemes = parsePowerSchemes(result.stdout || result.output);
  const ultimate = ultimateSchemes(schemes);
  return { ok: true, installed: ultimate.length > 0, active: ultimate.some((s) => s.active), activeName: schemes.find((s) => s.active)?.name || '' };
});
handleIpc('system:power-plan', async (_event, payload = {}) => {
  ensureWindows();
  const action = payload.action === 'remove' ? 'remove' : 'add';
  const list = await runProcess('powercfg.exe', ['/list'], { timeout: 20000, maxOutput: 20000 });
  const existing = ultimateSchemes(parsePowerSchemes(list.stdout || list.output));
  if (action === 'add') {
    let guid = existing[0]?.guid;
    if (!guid) {
      const dup = await runProcess('powercfg.exe', ['-duplicatescheme', ULTIMATE_SCHEME], { timeout: 30000, maxOutput: 20000 });
      guid = (/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(dup.stdout || dup.output || '') || [])[1]?.toLowerCase();
      if (!guid) return { ok: false, message: 'Windows did not create the Ultimate Performance plan. Some editions hide it; Balanced or High performance will still work.' };
      store.preferences.ultimatePlanGuids = [...new Set([...(store.preferences.ultimatePlanGuids || []), guid])];
      saveStore();
    }
    const set = await runProcess('powercfg.exe', ['-setactive', guid], { timeout: 20000, maxOutput: 20000 });
    if (!set.ok) return { ok: false, message: `The plan exists but could not be activated. ${set.message || ''}` };
    return { ok: true, installed: true, active: true, message: 'Ultimate Performance power plan added and activated.' };
  }
  if (!existing.length) return { ok: true, installed: false, active: false, message: 'The Ultimate Performance plan is not installed.' };
  await runProcess('powercfg.exe', ['-setactive', BALANCED_SCHEME], { timeout: 20000, maxOutput: 20000 });
  for (const s of existing) await runProcess('powercfg.exe', ['-delete', s.guid], { timeout: 20000, maxOutput: 20000 });
  store.preferences.ultimatePlanGuids = [];
  saveStore();
  return { ok: true, installed: false, active: false, message: 'Ultimate Performance plan removed. Windows is back on the Balanced plan.' };
});




const BROWSER_EXECUTABLES = {
  firefox: 'firefox.exe', chrome: 'chrome.exe', edge: 'msedge.exe',
  brave: 'brave.exe', vivaldi: 'vivaldi.exe', opera: 'opera.exe'
};
const EXTENSION_STORE_HOSTS = new Set(['addons.mozilla.org', 'chromewebstore.google.com', 'microsoftedge.microsoft.com', 'addons.opera.com']);
const STREMIO_OFFICIAL_MANIFESTS = new Set([
  'https://opensubtitles-v3.strem.io/manifest.json',
  'https://watchhub.strem.io/manifest.json',
  'https://v3-channels.strem.io/manifest.json',
  'https://caching.stremio.net/publicdomainmovies.now.sh/manifest.json'
]);

handleIpc('browser:open-url', async (_event, payload) => {
  try {
    const browser = String(payload?.browser || '').toLowerCase();
    const executable = BROWSER_EXECUTABLES[browser];
    const target = new URL(String(payload?.url || ''));
    if (!executable || target.protocol !== 'https:' || !EXTENSION_STORE_HOSTS.has(target.hostname.toLowerCase())) {
      return { ok: false, message: 'Browser or extension-store URL is not approved.' };
    }
    const payloadB64 = Buffer.from(JSON.stringify({ executable, url: target.toString() }), 'utf8').toString('base64');
    const ps = `
      $data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payloadB64}')) | ConvertFrom-Json
      $exe = [string]$data.executable
      $url = [string]$data.url
      $keys = @(
        "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe",
        "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe",
        "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe"
      )
      $candidate = $null
      foreach ($key in $keys) {
        try {
          $item = Get-Item -LiteralPath $key -ErrorAction Stop
          $raw = [string]$item.GetValue('')
          if ($raw) {
            $path = [Environment]::ExpandEnvironmentVariables($raw.Trim('"'))
            if (Test-Path -LiteralPath $path) { $candidate = $path; break }
          }
        } catch { }
      }
      if (-not $candidate) {
        $command = Get-Command -Name $exe -ErrorAction SilentlyContinue
        if ($command) { $candidate = $command.Source }
      }
      if (-not $candidate) { exit 3 }
      Start-Process -FilePath $candidate -ArgumentList @($url) | Out-Null
      exit 0
    `;
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    const result = await new Promise((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: 'ignore' });
      child.once('error', (error) => resolve({ code: 1, message: error.message }));
      child.once('close', (code) => resolve({ code: code ?? 1 }));
    });
    return result.code === 0 ? { ok: true } : { ok: false, message: result.code === 3 ? `Could not locate ${browser} on this PC.` : (result.message || `Could not open ${browser}.`) };
  } catch (error) { return { ok: false, message: error.message }; }
});

handleIpc('stremio:install-official-addon', async (_event, manifest) => {
  try {
    const target = new URL(String(manifest || ''));
    if (target.protocol !== 'https:' || !STREMIO_OFFICIAL_MANIFESTS.has(target.toString())) {
      return { ok: false, message: 'This is not an approved official Stremio add-on manifest.' };
    }
    const deepLink = `stremio://${target.host}${target.pathname}${target.search}`;
    await openAppLink(deepLink);
    return { ok: true };
  } catch (error) { return { ok: false, message: error.message }; }
});

handleIpc('system:open-apps-settings', async () => {
  try { await shell.openExternal('ms-settings:appsfeatures'); return { ok: true }; }
  catch (error) { return { ok: false, message: `Could not open Windows Apps settings: ${error.message}` }; }
});

handleIpc('external:open', async (_event, target) => {
  try {
    const url = new URL(String(target));
    if (url.protocol !== 'https:') return { ok: false, message: 'Only HTTPS links are allowed.' };
    await shell.openExternal(url.toString());
    return { ok: true };
  } catch {
    return { ok: false, message: 'That link could not be opened.' };
  }
});

// Verified qBittorrent downloads are written to %TEMP% and deleted after use.
// If OpenCrate was killed or the PC lost power mid-download, the partial file
// (tens of MB each) would otherwise stay forever. Only OpenCrate's own
// UUID-named files older than six hours are removed.
function removeStaleTemporaryDownloads() {
  try {
    const tempRoot = app.getPath('temp');
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    const ownFile = /^OpenCrate-qBittorrent-(?:update-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:exe|asc)$/i;
    for (const name of fs.readdirSync(tempRoot)) {
      if (!ownFile.test(name)) continue;
      const full = path.join(tempRoot, name);
      try {
        const stats = fs.lstatSync(full);
        if (stats.isFile() && stats.mtimeMs < cutoff) fs.unlinkSync(full);
      } catch { /* in use or already removed */ }
    }
  } catch { /* temporary-folder cleanup is best-effort */ }
}

app.on('before-quit', () => {
  appIsQuitting = true;
  // Stop network downloads so their partial temporary files are discarded.
  for (const download of [...activeDownloads.values()]) { try { download.cancel(); } catch { /* already finished */ } }
});

// Windows only shows toast notifications for an app with an AppUserModelID (matches build.appId).
if (process.platform === 'win32') app.setAppUserModelId('app.opencrate.desktop');
// Periodic cleanup: on launch, if enabled and the interval has elapsed, quietly
// sweep only the safe, non-elevated locations (no UAC prompt, never the registry).
// Automatic cleanup. In "ask" mode (the default) OpenCrate does not clean on its own: it opens
// its window (also from the background) and asks, with Clean now / Remind me tomorrow / Skip.
// In "auto" mode it quietly clears the safe, non-admin locations, as before.
function autoCleanupDue(now = Date.now()) {
  const mode = store.preferences.autoCleanup;
  if (mode !== 'weekly' && mode !== 'monthly') return false;
  const intervalMs = (mode === 'weekly' ? 7 : 30) * 24 * 60 * 60 * 1000;
  const last = Date.parse(store.preferences.lastAutoCleanupAt || '') || 0;
  const snoozed = Date.parse(store.preferences.autoCleanupSnoozeUntil || '') || 0;
  return now - last >= intervalMs && now >= snoozed;
}
let autoCleanupReminderShown = false;
function maybeRunAutoCleanup() {
  if (process.platform !== 'win32') return;
  if (!autoCleanupDue()) return;
  if (store.preferences.autoCleanupConfirm !== 'auto') {
    if (autoCleanupReminderShown) return;
    autoCleanupReminderShown = true;
    showMainWindow();
    const send = () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('cleanup:due', { interval: store.preferences.autoCleanup, last: store.preferences.lastAutoCleanupAt }); };
    if (mainWindow?.webContents?.isLoading?.()) mainWindow.webContents.once('did-finish-load', () => setTimeout(send, 1500)); else send();
    return;
  }
  const targets = CLEANUP_TARGETS.filter((t) => t.auto && !t.elevated).map(resolveCleanupFolders);
  if (!targets.length) return;
  runOpenCrateScript(() => buildCleanupPowerShell('clean', targets, null), false, 240000)
    .then(() => { store.preferences.lastAutoCleanupAt = new Date().toISOString(); try { saveStore(); } catch { /* retried next launch */ } })
    .catch(() => { /* a failed automatic sweep simply retries next launch */ });
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  const activeDataRoot = app.getPath('userData');
  fs.mkdirSync(activeDataRoot, { recursive: true });
  try { fs.writeFileSync(path.join(activeDataRoot, '.opencrate-data-root'), 'OpenCrate user data root\n', { flag: 'wx' }); } catch { /* marker already exists */ }
  storePath = path.join(activeDataRoot, 'opencrate-data.json');
  loadStore();
  try { cleanupInstalledUpdate(); } catch { /* best effort */ }
  createWindow();
  if (IS_LINUX) setTimeout(() => { linuxBackend().ensureShortcuts().catch(() => {}); }, 4000).unref?.();
  setTimeout(removeStaleTemporaryDownloads, 15000).unref?.();
  setTimeout(maybeRunAutoCleanup, 30000).unref?.();
  // Re-check hourly too, so a reminder also appears while OpenCrate keeps running in the background.
  setInterval(maybeRunAutoCleanup, 60 * 60 * 1000).unref?.();
  startAutoUpdateScheduler();
}).catch((error) => {
  dialog.showErrorBox('OpenCrate could not start', `OpenCrate could not prepare its data folder:\n\n${error?.message || error}`);
  app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
