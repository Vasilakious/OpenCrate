'use strict';
// Verified downloads: installer reachability checks, SourceForge downloads pinned by SHA-256, qBittorrent signature checks and stale temp cleanup.
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');
const { createHash, randomUUID } = require('node:crypto');
const openpgp = require('openpgp');
const ctx = require('./context');
const { notifyRenderer } = ctx;
const { validGroupId } = require('./util');
const { activeDownloads, cancelledOperations, runProcess } = require('./processes');
const { recordInstallation } = require('./history');

const QBITTORRENT_VERIFIED_SOURCEFORGE = Object.freeze({
  version: '5.3.1',
  url: 'https://sourceforge.net/projects/qbittorrent/files/qbittorrent-win32/qbittorrent-5.3.1/qbittorrent_5.3.1_x64_setup.exe/download',
  sha256: '836D0F415FDF195CB861A3BC88AC603D2BF4480F78A334D512AD0E458E7C8DB5',
  signatureUrl: 'https://sourceforge.net/projects/qbittorrent/files/qbittorrent-win32/qbittorrent-5.3.1/qbittorrent_5.3.1_x64_setup.exe.asc/download',
  signatureSha256: 'E745B7BF65EEBE8BA9F981CB07B654B19BFFE6C18C3DCBC7113590C0B6E12DA0',
  publicKeyUrl: 'https://raw.githubusercontent.com/qbittorrent/qBittorrent/master/5B7CC9A2.asc',
  signingFingerprint: 'D8F3DA77AAC6741053599C136E4A2D025B7CC9A2'
});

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
          'User-Agent': 'OpenCrate/1.6.4 (verified qBittorrent package download)',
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
      request = https.get(target, { headers: { 'User-Agent': 'OpenCrate/1.6.4 (qBittorrent signing-key verification)', 'Accept': 'text/plain,*/*' } }, (response) => {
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

module.exports = { QBITTORRENT_VERIFIED_SOURCEFORGE, checkInstallerUrlReachability, isQbittorrentVerifiedManifest, runQbittorrentVerifiedUpdate, installQbittorrentVerified, checkHttpsUrl, removeStaleTemporaryDownloads };
