'use strict';
// WinGet packages: versions, scanning, package actions, uninstalling every version, rollback and history group actions.
const path = require('node:path');
const fs = require('node:fs');
const ctx = require('./context');
const { lastKnownRegistryEntries, catalog, lastKnownPackageIds, handleIpc, saveStore, notifyRenderer, IS_LINUX, linuxBackend } = ctx;
const { compareVersions, ensureWindows, isWinGetInvalidArguments, describeWinGetExitCode, cleanPowerShellDiagnostics, safePackageVersion, normalizeWingetSource, safeRecoveryInstallLocation, isPlainObject } = require('./util');
const { normalizeInstalledName, buildCatalogNameIndex, catalogIdForInstalled, packageIdAllowed, buildStorePackageIndex, catalogIdForPackage } = require('./matching');
const { runProcess, cancelledOperations, normalizeOperationId } = require('./processes');
const { getRollbackVersion } = require('./history');
const { isQbittorrentVerifiedManifest, runQbittorrentVerifiedUpdate, checkInstallerUrlReachability, QBITTORRENT_VERIFIED_SOURCEFORGE } = require('./downloads');
const { scanRegistryInstalledApps, scanStartApps, resolveRegistryUninstaller, assessRegistryEntryHealth, isBrokenIgnored, lastLaunchTargets, installedExtras, startMenuOnlyEntries, uninstallAttempts } = require('./installed-apps');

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
  for (const group of ctx.store?.historyGroups || []) {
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
  /** @type {any[]} */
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
    ctx.lastStartApps = startApps;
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
  const storeIndex = buildStorePackageIndex(catalog.apps);
  const enriched = items.map((item) => {
    const byId = catalog.apps.find((appItem) => appItem.installId && item.id && appItem.installId.toLowerCase() === item.id.toLowerCase());
    // Older or differently named copies (no WinGet ID, version in the name, publisher prefix) match by name key.
    // Microsoft Store copies carry a package name (MSIX\\SpotifyAB.SpotifyMusic_…) or a Store ID instead.
    const byNameId = !byId && !item.catalogId ? (catalogIdForPackage(item.id, storeIndex) || catalogIdForInstalled(item, catalogNameIndex)) : null;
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
  if (mode === 'installed') enriched.push(...startMenuOnlyEntries(enriched, catalogNameIndex, undefined, undefined, storeIndex));
  const message = mode === 'installed'
    ? `${enriched.length} installed application(s) found (WinGet matches and Windows uninstall registry).${compatibilityFallback ? ' Used a compatibility command because this WinGet version rejected one of the optional list switches.' : ''}${!result.ok ? ' WinGet could not provide the full package list; some registry-only entries may not have WinGet update or repair actions.' : ''}${registryMessage ? ` Registry fallback: ${registryMessage}` : ''}`
    : `${enriched.length} update(s) available according to WinGet.`;
  return { ok: true, items: enriched, output: result.output, message };
}

async function showWingetPackage(packageId, operationId = null) {
  const common = ['show', '--id', packageId, '--exact', '--source', 'winget', '--disable-interactivity', '--accept-source-agreements'];
  const x64 = await runProcess('winget.exe', [...common, '--architecture', 'x64'], { timeout: 90000, maxOutput: 250000, operationId });
  if (x64.ok || x64.cancelled || (operationId && cancelledOperations.has(operationId))) return x64;
  // Some packages (for example WinSCP) publish only x86 installers; retry the unfiltered manifest.
  return runProcess('winget.exe', common, { timeout: 90000, maxOutput: 250000, operationId });
}

// A full inventory runs several WinGet and PowerShell processes. Callers that
// ask while the same scan is already running share its result instead of
// starting a duplicate set of processes (and racing on the registry cache).
// A scan is only shared while nothing has changed on the system since it
// started; after an install, update, repair or uninstall a fresh scan runs.
const scansInFlight = new Map();
function scanWingetShared(mode) {
  const current = scansInFlight.get(mode);
  if (current && current.generation === ctx.inventoryGeneration) return current.promise;
  const previous = current ? current.promise.catch(() => {}) : Promise.resolve();
  const entry = { generation: ctx.inventoryGeneration, promise: null };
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
handleIpc('history:get', () => ctx.store.historyGroups);
handleIpc('history:rename', (_event, payload = {}) => {
  const group = ctx.store.historyGroups.find((entry) => entry.id === payload.groupId);
  if (!group) return { ok: false, message: 'Installation group was not found.' };
  const name = String(payload.name || '').trim().slice(0, 80);
  if (!name) return { ok: false, message: 'Please enter a group name.' };
  group.name = name;
  saveStore();
  return { ok: true, group };
});
handleIpc('history:delete', (_event, payload = {}) => {
  const index = ctx.store.historyGroups.findIndex((entry) => entry.id === payload.groupId);
  if (index < 0) return { ok: false, message: 'Installation group was not found.' };
  ctx.store.historyGroups.splice(index, 1);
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
        if (!Array.isArray(ctx.store.versionHistory[packageId])) ctx.store.versionHistory[packageId] = [];
        ctx.store.versionHistory[packageId].push({ fromVersion: previousVersion, toVersion: updatedVersion, updatedAt: new Date().toISOString(), action: 'update' });
        ctx.store.versionHistory[packageId] = ctx.store.versionHistory[packageId].slice(-40);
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
      if (!Array.isArray(ctx.store.versionHistory[packageId])) ctx.store.versionHistory[packageId] = [];
      ctx.store.versionHistory[packageId].push({ fromVersion: previousVersion, toVersion: updatedVersion, updatedAt: new Date().toISOString(), action: 'update' });
      ctx.store.versionHistory[packageId] = ctx.store.versionHistory[packageId].slice(-40);
      saveStore();
    }
  }
  return { ...result, previousVersion, updatedVersion };
}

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
      ctx.store.recentUninstalls = [entry, ...(ctx.store.recentUninstalls || []).filter((x) => x.packageId.toLowerCase() !== entry.packageId.toLowerCase())].slice(0, 25);
      saveStore();
    } catch { /* optional */ }
    const remaining = await getWingetPackageVersions(payload.packageId, payload.operationId || null);
    const remainingVersions = remaining.ok ? remaining.versions : null;
    const now = new Date().toISOString();
    let changed = false;
    for (const group of ctx.store.historyGroups || []) {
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

/** `winget show --versions` prints a "Version" header, a dashed line, then one version per line. */
function parseWingetVersions(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  const start = lines.findIndex((l) => /^-{3,}$/.test(l));
  return (start >= 0 ? lines.slice(start + 1) : []).filter((l) => /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/.test(l)).slice(0, 60);
}
handleIpc('package:available-versions', async (_event, payload = {}) => {
  ensureWindows();
  const packageId = String(payload?.packageId || '');
  if (!packageIdAllowed(packageId)) return { ok: false, message: 'This package ID is not in the current verified inventory or OpenCrate catalog.' };
  const r = await runProcess('winget.exe', ['show', '--id', packageId, '--exact', '--source', 'winget', '--versions', '--accept-source-agreements', '--disable-interactivity'], { timeout: 90000 });
  const versions = parseWingetVersions(r.output || r.stdout);
  return versions.length ? { ok: true, versions } : { ok: false, message: 'WinGet did not list any versions for this app.' };
});
handleIpc('package:rollback', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  ensureWindows();
  const packageId = payload.packageId;
  const operationId = payload.operationId || null;
  if (!packageIdAllowed(packageId)) return { ok: false, message: 'This package ID is not in the current verified inventory or OpenCrate catalog.' };
  // 1.6.3: any version WinGet still lists can be chosen ("Install another version…"); without one,
  // the version OpenCrate recorded before the last update is restored.
  const chosen = typeof payload.version === 'string' && payload.version ? safePackageVersion(payload.version) : null;
  if (payload.version && !chosen) return { ok: false, message: 'That version number is not valid.' };
  const targetVersion = chosen || getRollbackVersion(packageId);
  if (!targetVersion) return { ok: false, message: 'No previously recorded version is available to restore.' };
  const verification = await runProcess('winget.exe', ['show', '--id', packageId, '--exact', '--source', 'winget', '--version', targetVersion, '--accept-source-agreements', '--disable-interactivity'], { timeout: 90000, operationId });
  if (!verification.ok) return { ok: false, cancelled: verification.cancelled, message: verification.cancelled ? 'Rollback cancelled before the previous version was reinstalled.' : `WinGet could not verify that version ${targetVersion} is still available. No rollback was attempted.`, output: verification.output };
  const currentVersion = await getInstalledVersion(packageId, operationId);
  const result = await runProcess('winget.exe', ['install', '--id', packageId, '--exact', '--source', 'winget', '--version', targetVersion, '--force', '--interactive', '--accept-source-agreements', '--accept-package-agreements'], {
    timeout: 45 * 60 * 1000, downloadIdleTimeout: 8 * 60 * 1000, channel: 'package-action:log', payload: { packageId, action: 'rollback' }, operationId
  });
  const afterVersion = result.ok ? await getInstalledVersion(packageId, operationId) : null;
  if (result.ok && afterVersion) {
    if (!Array.isArray(ctx.store.versionHistory[packageId])) ctx.store.versionHistory[packageId] = [];
    ctx.store.versionHistory[packageId].push({ fromVersion: currentVersion || 'Unknown', toVersion: afterVersion, updatedAt: new Date().toISOString(), action: 'rollback' });
    ctx.store.versionHistory[packageId] = ctx.store.versionHistory[packageId].slice(-40);
    saveStore();
  }
  return { ok: result.ok, cancelled: result.cancelled, message: result.ok ? `Rollback installer finished. Detected version: ${afterVersion || 'Unknown'}.` : result.message, output: result.output, targetVersion, afterVersion };
});

handleIpc('history:group-action', async (_event, payload = {}) => {
  payload = { ...(isPlainObject(payload) ? payload : {}), operationId: normalizeOperationId(payload?.operationId) };
  const action = ['repair', 'update', 'uninstall'].includes(payload.action) ? payload.action : null;
  const operationId = payload.operationId || null;
  const group = ctx.store.historyGroups.find((entry) => entry.id === payload.groupId);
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
          for (const historyGroup of ctx.store.historyGroups || []) {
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
          for (const historyGroup of ctx.store.historyGroups || []) {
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

module.exports = { parseWingetVersions, getWingetPackageVersions, parseWingetTable, showWingetPackage, scansInFlight, scanWingetShared, runWingetPackageAction };
