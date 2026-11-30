'use strict';
// Browser extensions, store links, Stremio add-ons and external links.
const { shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const ctx = require('./context');
const { catalog, handleIpc, saveStore } = ctx;
const { ensureWindows } = require('./util');
const { runProcess } = require('./processes');
const { openAppLink } = require('./maintenance');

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
  if (process.platform !== 'win32') return { ok: true, supported: false, browsers: {}, added: ctx.store.browserExtensionAdds || {} };
  return { ok: true, supported: true, browsers: detectChromiumBrowsers(), added: ctx.store.browserExtensionAdds || {} };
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
    ctx.store.browserExtensionAdds = ctx.store.browserExtensionAdds || {};
    ctx.store.browserExtensionAdds[item.id] = [...new Set([...(ctx.store.browserExtensionAdds[item.id] || []), ...done])];
    saveStore();
  }
  return { ok: done.length > 0, results, added: ctx.store.browserExtensionAdds?.[item.id] || [], message: done.length ? `${item.name} is queued. Restart the browser and confirm the “New extension added” prompt to turn it on.` : 'The browser could not be prepared.' };
});
handleIpc('extensions:remove-from-browser', async (_event, payload = {}) => {
  ensureWindows();
  const item = browserExtensionEntry(String(payload?.id || ''));
  if (!item) return { ok: false, message: 'Unknown plugin.' };
  const targets = sanitizeBrowserTargets(payload?.targets?.length ? payload.targets : ctx.store.browserExtensionAdds?.[item.id]);
  const results = [];
  for (const target of targets) {
    const key = `${BROWSER_EXTENSION_TARGETS[target].key}\\${item.chromeWebStoreId}`;
    const r = await runProcess('reg.exe', ['delete', key, '/f'], { timeout: 20000 });
    // A missing key already means "not queued".
    results.push({ target, ok: r.ok || /unable to find|not find/i.test(r.output || r.message || '') });
  }
  const left = (ctx.store.browserExtensionAdds?.[item.id] || []).filter((t) => !results.some((r) => r.ok && r.target === t));
  ctx.store.browserExtensionAdds = ctx.store.browserExtensionAdds || {};
  if (left.length) ctx.store.browserExtensionAdds[item.id] = left; else delete ctx.store.browserExtensionAdds[item.id];
  saveStore();
  return { ok: results.every((r) => r.ok), results, added: left, message: `${item.name} will no longer be offered to the browser. If it is already enabled, remove it from the browser's extensions page.` };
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

module.exports = { detectChromiumBrowsers, browserExtensionEntry, EXTENSION_STORE_HOSTS };
