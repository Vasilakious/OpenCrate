'use strict';
// Windows preferences, MPO, DNS and power plans.
const ctx = require('./context');
const { handleIpc, saveStore } = ctx;
const { powershellLiteral, ensureWindows } = require('./util');
const { runProcess } = require('./processes');
const { reg, EXPLORER_ADV, regRemove, isUserHive, registryProviderPath, PS_REGISTRY_HELPERS, runOpenCrateScript, isProcessElevated } = require('./scripts');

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
  const known = new Set((ctx.store.preferences.ultimatePlanGuids || []).map((g) => String(g).toLowerCase()));
  return schemes.filter((s) => known.has(s.guid) || /ultimate performance/i.test(s.name));
}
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
      ctx.store.preferences.ultimatePlanGuids = [...new Set([...(ctx.store.preferences.ultimatePlanGuids || []), guid])];
      saveStore();
    }
    const set = await runProcess('powercfg.exe', ['-setactive', guid], { timeout: 20000, maxOutput: 20000 });
    if (!set.ok) return { ok: false, message: `The plan exists but could not be activated. ${set.message || ''}` };
    return { ok: true, installed: true, active: true, message: 'Ultimate Performance power plan added and activated.' };
  }
  if (!existing.length) return { ok: true, installed: false, active: false, message: 'The Ultimate Performance plan is not installed.' };
  await runProcess('powercfg.exe', ['-setactive', BALANCED_SCHEME], { timeout: 20000, maxOutput: 20000 });
  for (const s of existing) await runProcess('powercfg.exe', ['-delete', s.guid], { timeout: 20000, maxOutput: 20000 });
  ctx.store.preferences.ultimatePlanGuids = [];
  saveStore();
  return { ok: true, installed: false, active: false, message: 'Ultimate Performance plan removed. Windows is back on the Balanced plan.' };
});

module.exports = { PREFERENCE_TOGGLES, evaluatePreferenceState, buildReadValuesScript, buildWriteEntriesScript, DNS_PROVIDERS, parsePowerSchemes };
