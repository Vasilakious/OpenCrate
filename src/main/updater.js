'use strict';
// OpenCrate self-update: GitHub release checks, verified downloads, signature checks and installer hand-off.
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const https = require('node:https');
const { createHash } = require('node:crypto');
const ctx = require('./context');
const { OPENCRATE_GITHUB, IS_LINUX, linuxBackend, saveStore, OPENCRATE_REPOSITORY_URL, handleIpc } = ctx;
const { parseSemver, compareVersions, isPlainObject, powershellLiteral, extractPowerShellJson, releaseNotesText } = require('./util');
const { runPowerShell, runProcess, activeProcesses, activeDownloads } = require('./processes');
const { isStorePackage, storeProductUrl } = require('./store-package');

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
  // Microsoft Store version: the Store installs updates, so OpenCrate never downloads one itself.
  if (isStorePackage()) return 'store';
  if (IS_LINUX) { const kind = linuxBackend().installKind(); return ['appimage', 'deb', 'rpm'].includes(kind) ? kind : 'unsupported'; }
  if (process.platform !== 'win32') return 'unsupported';
  const dir = path.dirname(process.execPath);
  if (fs.existsSync(path.join(dir, `Uninstall ${app.getName()}.exe`)) || fs.existsSync(path.join(dir, 'Uninstall OpenCrate.exe'))) return 'nsis';
  return 'msi';
}
function pickUpdateAsset(release, kind) {
  // ARM builds (Windows on Snapdragon, Linux aarch64) have their own files since 1.6.3.
  const arm = process.arch === 'arm64';
  const suffix = (arm
    ? { msi: 'arm64\\.msi', nsis: 'arm64\\.exe', appimage: 'aarch64\\.AppImage', deb: 'arm64\\.deb', rpm: 'aarch64\\.rpm' }
    : { msi: 'x64\\.msi', nsis: 'x64\\.exe', appimage: 'x86_64\\.AppImage', deb: 'amd64\\.deb', rpm: 'x86_64\\.rpm' })[kind] || (arm ? 'arm64\\.exe' : 'x64\\.exe');
  const pattern = new RegExp(`^OpenCrate-[0-9][0-9A-Za-z.+-]*-${suffix}$`, 'i');
  return (release.assets || []).find((asset) => pattern.test(asset.name)) || null;
}
function includePrereleaseUpdates() {
  return ctx.store.preferences.includeBetaUpdates === true || Boolean(parseSemver(app.getVersion())?.prerelease.length);
}
function sendUpdateState(patch = {}) {
  appUpdateState = { ...appUpdateState, ...patch };
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('app-update-state', publicUpdateState());
}
function publicUpdateState() {
  const pending = ctx.store.pendingAppUpdate;
  return {
    phase: appUpdateState.phase, message: appUpdateState.message,
    received: appUpdateState.received, total: appUpdateState.total,
    latestVersion: appUpdateState.release?.version || pending?.version || null,
    ready: Boolean(pending && pending.verified && fs.existsSync(pending.file || '')),
    readyVersion: pending?.version || null,
    mode: ctx.store.preferences.appUpdates, installKind: appInstallKind(),
    lastIssue: isPlainObject(ctx.store.lastUpdateIssue) ? ctx.store.lastUpdateIssue : null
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
  for (const sums of (release.assets || []).filter((a) => /^SHA256SUMS(-linux(-arm64)?)?(\.txt)?$/i.test(a.name))) {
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
  ctx.store.preferences.lastAppUpdateCheckAt = new Date().toISOString(); saveStore();
  if (!result.ok) return { ok: false, configured: true, currentVersion, repositoryUrl: OPENCRATE_REPOSITORY_URL, message: result.message };
  const latest = result.release;
  const updateAvailable = compareVersions(latest.version, currentVersion) > 0;
  const kind = appInstallKind();
  const asset = updateAvailable ? pickUpdateAsset(latest, kind) : null;
  appUpdateState.release = updateAvailable ? latest : null;
  const channel = latest.prerelease ? 'beta prerelease' : 'stable release';
  const canSelfUpdate = Boolean(asset) && SELF_UPDATE_KINDS.has(kind);
  const pending = ctx.store.pendingAppUpdate;
  sendUpdateState({ phase: updateAvailable ? (pending?.version === latest.version && pending.verified ? 'ready' : 'available') : 'current', message: '' });
  return {
    ok: true, configured: true, currentVersion, repositoryUrl: OPENCRATE_REPOSITORY_URL,
    latestVersion: latest.version, releaseName: latest.name, releaseUrl: latest.url, publishedAt: latest.publishedAt,
    releaseNotes: latest.body, releaseNotesText: releaseNotesText(latest.body), prerelease: latest.prerelease, updateAvailable,
    canSelfUpdate, installKind: kind, storeUrl: kind === 'store' ? storeProductUrl() : '', assetName: asset?.name || null, assetSize: asset?.size || 0,
    ready: Boolean(pending && pending.verified && pending.version === latest.version && fs.existsSync(pending.file || '')),
    message: updateAvailable
      ? `OpenCrate ${latest.version} (${channel}) is available.${kind === 'store' ? ' Microsoft Store installs it for you; a new version usually reaches the Store a day or two after it is published on GitHub.' : kind === 'source' ? ' You are running OpenCrate from source, so update it with git or download the new release.' : (!asset ? ' This release has no installer for your installation type yet.' : '')}`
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
    const pending = ctx.store.pendingAppUpdate;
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
    ctx.store.pendingAppUpdate = { version: release.version, file: finalPath, sha256: digest, kind, verified: true, source: expected.source, signer: signatureCheck.update?.subject || null, downloadedAt: new Date().toISOString() };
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
/**
 * Compares the code signature of this copy with the downloaded update.
 * @returns {{ ok: boolean, note?: string, message?: string }}
 */
function evaluateUpdateSignature(current, update) {
  const currentSigned = current?.status === 'Valid' && Boolean(signerCommonName(current.subject));
  if (!currentSigned) return { ok: true, note: update?.status === 'Valid' ? `Update signed by ${signerCommonName(update.subject)}.` : 'This copy and the update are not code-signed; the SHA-256 fingerprint check protects it.' };
  if (update?.status !== 'Valid') return { ok: false, message: `This copy of OpenCrate is signed by ${signerCommonName(current.subject)}, but the downloaded update is not validly signed (${update?.status || 'Unknown'}). It was deleted and nothing was installed.` };
  if (signerCommonName(update.subject).toLowerCase() !== signerCommonName(current.subject).toLowerCase()) return { ok: false, message: `The downloaded update is signed by "${signerCommonName(update.subject)}", not by "${signerCommonName(current.subject)}" like this copy. It was deleted and nothing was installed.` };
  return { ok: true, note: `Signed by ${signerCommonName(update.subject)}.` };
}
/** @returns {Promise<{ ok: boolean, note?: string, message?: string, current?: any, update?: any }>} */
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
  const pending = ctx.store.pendingAppUpdate;
  if (!pending || !pending.verified || !fs.existsSync(pending.file || '')) return { ok: false, message: 'No verified update is ready to install.' };
  const dir = updatesDirectory();
  if (path.dirname(path.resolve(pending.file)) !== path.resolve(dir)) return { ok: false, message: 'The downloaded installer is not in OpenCrate’s update folder.' };
  // Re-check the fingerprint immediately before handing over.
  let actual = '';
  try { actual = sha256FileSync(pending.file); } catch (error) { return { ok: false, message: `The downloaded installer could not be read: ${error.message}` }; }
  if (actual !== pending.sha256) {
    try { fs.rmSync(pending.file, { force: true }); } catch { /* ignore */ }
    ctx.store.pendingAppUpdate = null; saveStore();
    return { ok: false, message: 'The downloaded installer changed after it was verified, so it was deleted. Download the update again.' };
  }
  pendingInstallerLaunch = installerCommand(pending, relaunch);
  appendUpdateLog(`Verified ${path.basename(pending.file)} (SHA-256 ${actual.slice(0, 16)}…); it starts as OpenCrate ${app.getVersion()} closes, to update to ${pending.version}.`);
  ctx.store.pendingAppUpdate = { ...pending, launchedAt: new Date().toISOString() };
  ctx.store.lastUpdateIssue = null;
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
    appendUpdateLog(`Started ${path.basename(command.file)} ${command.args.filter((a) => a !== ctx.store.pendingAppUpdate?.file).join(' ')}`);
    return true;
  } catch (error) { appendUpdateLog(`Windows could not start the installer: ${error.message}`); return false; }
}
app.on('quit', () => { startPendingInstallerNow(); });
let installingUpdateOnQuit = false;
// Linux: AppImages are replaced in place; .deb/.rpm installs go through the package manager
// (one password prompt). OpenCrate then restarts itself.
async function installLinuxUpdate({ relaunch }) {
  const pending = ctx.store.pendingAppUpdate;
  if (!pending || !pending.verified || !fs.existsSync(pending.file || '')) return { ok: false, message: 'No verified update is ready to install.' };
  if (path.dirname(path.resolve(pending.file)) !== path.resolve(updatesDirectory())) return { ok: false, message: 'The downloaded update is not in OpenCrate’s update folder.' };
  if (sha256FileSync(pending.file) !== pending.sha256) { try { fs.rmSync(pending.file, { force: true }); } catch { /* ignore */ } ctx.store.pendingAppUpdate = null; saveStore(); return { ok: false, message: 'The downloaded update changed after it was verified, so it was deleted. Download it again.' }; }
  const kind = appInstallKind();
  if (kind === 'appimage') {
    const target = process.env.APPIMAGE; const temp = `${target}.opencrate-new`;
    try { fs.copyFileSync(pending.file, temp); fs.chmodSync(temp, 0o755); fs.renameSync(temp, target); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ } return { ok: false, message: `The AppImage could not be replaced: ${error.message}. Check that you can write to ${path.dirname(target)}.` }; }
    appendUpdateLog(`Replaced ${target} with ${path.basename(pending.file)} (${pending.version}).`);
    if (relaunch) app.relaunch({ execPath: target, args: [] });
  } else {
    const backend = linuxBackend(); const family = backend.detect().family; const file = pending.file;
    const q = require('./platform/linux-backend').sq;
    const script = kind === 'deb' ? `apt-get install -y ${q(file)}` : family === 'suse' ? `zypper --non-interactive install --allow-unsigned-rpm ${q(file)}` : `if command -v dnf >/dev/null; then dnf install -y ${q(file)}; else rpm -U ${q(file)}; fi`;
    const result = await runProcess('pkexec', ['/bin/sh', '-c', `export DEBIAN_FRONTEND=noninteractive PATH=/usr/sbin:/usr/bin:/sbin:/bin\n${script}`], { timeout: 20 * 60 * 1000, maxOutput: 100000 });
    if (!result.ok) { appendUpdateLog(`Package update failed: ${String(result.output || '').slice(-400)}`); return { ok: false, message: result.code === 126 ? 'The password prompt was cancelled, so OpenCrate was not updated.' : `The package manager could not install the update. ${String(result.output || '').trim().split('\n').slice(-1)[0] || ''}` }; }
    appendUpdateLog(`Installed ${path.basename(file)} with the package manager.`);
    if (relaunch) app.relaunch();
  }
  ctx.store.pendingAppUpdate = { ...pending, launchedAt: new Date().toISOString() }; ctx.store.lastUpdateIssue = null; saveStore();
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
  if (UPDATE_MODES.includes(options.mode)) ctx.store.preferences.appUpdates = options.mode;
  if (typeof options.includeBeta === 'boolean') ctx.store.preferences.includeBetaUpdates = options.includeBeta;
  saveStore();
  return { ok: true, mode: ctx.store.preferences.appUpdates, includeBeta: ctx.store.preferences.includeBetaUpdates === true, state: publicUpdateState() };
});
handleIpc('app:update-state', () => publicUpdateState());
// In "download and install automatically" mode, a verified update that was not installed
// with "Restart to update" is installed silently when OpenCrate is closed.
app.on('will-quit', () => {
  try { ctx.windowsToolsInstance?.stopSampler(); } catch { /* best effort */ }
  if (installingUpdateOnQuit) return;
  if (ctx.store.preferences.appUpdates !== 'auto') return;
  const pending = ctx.store.pendingAppUpdate;
  if (!pending || !pending.verified || pending.launchedAt || compareVersions(pending.version, app.getVersion()) <= 0) return;
  if (!SELF_UPDATE_KINDS.has(appInstallKind())) return;
  // Linux: only AppImages can be swapped silently on quit; packages need a password prompt.
  if (IS_LINUX) { if (appInstallKind() === 'appimage') { installingUpdateOnQuit = true; installLinuxUpdate({ relaunch: false }).catch(() => {}); } return; }
  installingUpdateOnQuit = true;
  try { launchPendingInstaller({ relaunch: false }); } catch { /* best effort */ }
});
// After an update (or when a downloaded update is no longer newer), remove the old installer.
function cleanupInstalledUpdate() {
  const pending = ctx.store.pendingAppUpdate;
  if (!pending) return;
  if (compareVersions(pending.version, app.getVersion()) <= 0 || !fs.existsSync(pending.file || '')) {
    try { fs.rmSync(updatesDirectory(), { recursive: true, force: true }); } catch { /* ignore */ }
    ctx.store.pendingAppUpdate = null; ctx.store.lastUpdateIssue = null; saveStore();
  } else if (pending.launchedAt) {
    // The installer was started but this is still the old version: keep the log so the
    // reason can be shown, and allow another attempt.
    let log = '';
    try { log = fs.readFileSync(path.join(updatesDirectory(), UPDATE_LOG_FILE), 'utf8').split(/\r?\n/).filter(Boolean).slice(-8).join('\n'); } catch { /* no log written */ }
    ctx.store.lastUpdateIssue = { version: pending.version, at: pending.launchedAt, log: `${log ? `${log}\n` : ''}OpenCrate ${app.getVersion()} is still installed, so the installer did not finish — it may have been cancelled, blocked by security software, or could not replace files in use.` };
    ctx.store.pendingAppUpdate = { ...pending, launchedAt: null }; saveStore();
  }
}

module.exports = { fetchLatestGitHubRelease, appInstallKind, pickUpdateAsset, publicUpdateState, expectedUpdateDigest, readAuthenticode, signerCommonName, evaluateUpdateSignature, sha256FileSync, appendUpdateLog, installerCommand, launchPendingInstaller, startPendingInstallerNow, cleanupInstalledUpdate };
