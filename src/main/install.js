'use strict';
// Catalogue and installation entry points: system status, folder pickers, install folders, source checks and installer runs.
const { dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const ctx = require('./context');
const { handleIpc, catalog, createdInstallFolders, notifyRenderer } = ctx;
const { ensureDirectory, ensureWindows, isPlainObject, isInsideWindowsDirectory, validGroupId, safePackageVersion } = require('./util');
const { runProcess, normalizeOperationId, cancelledOperations } = require('./processes');
const { recordInstallation } = require('./history');
const { checkHttpsUrl, isQbittorrentVerifiedManifest, installQbittorrentVerified, checkInstallerUrlReachability } = require('./downloads');
const { showWingetPackage, getWingetPackageVersions } = require('./winget');
const { classifyRebootCode } = require('./power');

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

handleIpc('system:status', async () => {
  const isWindows = process.platform === 'win32';
  const storeBuild = require('./store-package').isStorePackage();
  if (!isWindows) return { supported: false, platform: process.platform, winget: false, storeBuild, message: 'The installer currently supports Windows 10/11 only.' };
  const result = await runProcess('winget.exe', ['--version'], { timeout: 15000 });
  const version = (result.output || '').trim().split(/\r?\n/)[0];
  const winget = result.ok && /^v?\d/i.test(version);
  return {
    supported: true,
    platform: process.platform,
    storeBuild,
    winget,
    wingetVersion: winget ? version : null,
    message: winget ? `Windows Package Manager ${version} is ready.` : 'Windows Package Manager (App Installer) was not found.'
  };
});

handleIpc('dialog:pick-directory', async (_event, options = {}) => {
  ensureWindows();
  const result = await dialog.showOpenDialog(ctx.mainWindow, {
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
    if (path.parse(installPath).root === installPath) {
      return { ok: false, message: 'Choose a folder for the app, not a whole drive. Create or pick a folder on that drive, such as Apps.' };
    }
    if (isInsideWindowsDirectory(installPath)) {
      return { ok: false, message: 'Applications cannot be installed inside the Windows system folder. Choose another destination.' };
    }
    try { ensureDirectory(installPath); }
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
    '--accept-package-agreements', '--accept-source-agreements', ...(payload.silent === true ? ['--silent', '--disable-interactivity'] : ['--interactive'])
  ];
  // Headless/CLI installs (1.6.3) may ask for a specific version.
  if (typeof payload.version === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+\-]{0,59}$/.test(payload.version)) args.push('--version', payload.version);
  if (installPath) args.push('--location', installPath);
  const result = await runProcess('winget.exe', args, {
    timeout: 45 * 60 * 1000,
    downloadIdleTimeout: 8 * 60 * 1000,
    channel: 'installer:log',
    payload: { appId: item.id },
    operationId: typeof payload.operationId === 'string' ? payload.operationId : null
  });
  // A restart-required exit code (3010, 1641, WinGet's own) means the app IS installed and only a restart is missing.
  const rebootKind = classifyRebootCode(result.code);
  if (rebootKind === 'finish') { result.ok = true; result.message = 'Completed. A restart is needed to finish the installation.'; }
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
    rebootKind,
    groupId
  };
});

module.exports = {  };
