'use strict';
// Disk cleanup targets, scans, runs and the automatic cleanup reminder.
const path = require('node:path');
const ctx = require('./context');
const { handleIpc, saveStore } = ctx;
const { powershellLiteral, ensureWindows } = require('./util');
const { runOpenCrateScript } = require('./scripts');
const { showMainWindow } = require('./tray');

// ---------------------------------------------------------------------------
// Clean up & free space (1.5.1)
// Safe, well-understood temp and cache locations. Concrete folder paths are
// resolved here from the real user environment and passed to PowerShell, so
// user-profile paths stay correct even when the clean runs elevated.
// ---------------------------------------------------------------------------
const CLEANUP_TARGETS = [
  { id: 'user-temp', label: 'Temporary files (%TEMP%)', description: 'Your user temporary folder, where apps and installers leave scratch files. Files touched in the last few minutes are skipped so a running installer is never disturbed.', source: 'user-temp', kind: 'files', elevated: false, minAgeMinutes: 5, risk: 'Low', benefit: 'Often frees the most space', auto: true },
  { id: 'windows-temp', label: 'Windows Temp folder', description: 'The system temporary folder (C:\\Windows\\Temp). Shared scratch space that Windows and installers can write to. Needs administrator approval.', source: 'windows-temp', kind: 'files', elevated: true, minAgeMinutes: 5, risk: 'Low', benefit: 'Frees shared scratch space', auto: false },
  { id: 'prefetch', label: 'Prefetch data', description: 'Windows Prefetch files (C:\\Windows\\Prefetch) help apps and boot start faster. Windows rebuilds them automatically, so clearing them gives little benefit and can slow the next few launches. Needs administrator approval.', source: 'prefetch', kind: 'files', elevated: true, minAgeMinutes: 0, risk: 'Medium', caution: 'Not needed: Windows rebuilds it, and the next app launches can be a little slower.', benefit: 'Low benefit — rebuilt by Windows', auto: false },
  { id: 'recycle-bin', label: 'Recycle Bin', description: 'Permanently remove everything currently in the Recycle Bin for your account.', source: 'recycle-bin', kind: 'recyclebin', elevated: false, minAgeMinutes: 0, risk: 'High', caution: 'Permanent: emptied files cannot be restored. Check the Recycle Bin first.', benefit: 'Frees deleted-file space', auto: false },
  { id: 'thumbnail-cache', label: 'Thumbnail & icon cache', description: 'Cached thumbnail and icon images (thumbcache_*.db, iconcache_*.db). Windows rebuilds them on demand. Files locked by Explorer are skipped.', source: 'thumbnail-cache', kind: 'files', elevated: false, minAgeMinutes: 0, risk: 'Low', benefit: 'Small, rebuilt on demand', auto: true },
  { id: 'windows-update-cache', label: 'Windows Update cache', description: 'Downloaded Windows Update installers that have already been applied (C:\\Windows\\SoftwareDistribution\\Download). Windows re-downloads anything it still needs. Needs administrator approval.', source: 'windows-update-cache', kind: 'files', elevated: true, minAgeMinutes: 0, risk: 'Medium', caution: 'Windows may need to download some updates again, and a pending update could be affected.', benefit: 'Frees old update downloads', auto: false },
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
  items: CLEANUP_TARGETS.map((t) => ({ id: t.id, label: t.label, description: t.description, elevated: t.elevated, risk: t.risk, caution: t.caution, benefit: t.benefit, auto: t.auto, kind: t.kind })),
  autoCleanup: ctx.store.preferences.autoCleanup || 'off', autoCleanupConfirm: ctx.store.preferences.autoCleanupConfirm || 'ask',
  lastAutoCleanupAt: ctx.store.preferences.lastAutoCleanupAt || null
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

// Clean the selected targets. Locations that do not need administrator rights are cleaned first,
// in a normal (not elevated) process. Only the admin-level locations run in a second, separate
// process behind one UAC prompt, so ordinary folders such as %TEMP% are never touched with admin
// rights, and declining the prompt still keeps the first batch's work (1.6.8).
function splitCleanupBatches(targets) {
  return { user: targets.filter((t) => !t.elevated), admin: targets.filter((t) => t.elevated) };
}
handleIpc('cleanup:run', async (_event, payload = {}) => {
  ensureWindows();
  const ids = [...new Set((Array.isArray(payload.ids) ? payload.ids : []).map(String))];
  const targets = ids.map(cleanupTargetById).filter(Boolean);
  if (!targets.length) return { ok: false, message: 'No cleanup targets were selected.' };
  const batches = splitCleanupBatches(targets);
  const rows = [];
  let adminDeclined = false; let adminFailed = '';
  let userFailed = '';
  for (const [name, group] of [['user', batches.user], ['admin', batches.admin]]) {
    if (!group.length) continue;
    const resolved = group.map(resolveCleanupFolders);
    const run = await runOpenCrateScript((file) => buildCleanupPowerShell('clean', resolved, file), name === 'admin', 300000);
    if (run.ok) { rows.push(...run.value.filter(Boolean)); continue; }
    if (name === 'admin') { if (run.declined) adminDeclined = true; else adminFailed = run.message || 'The administrator cleanup could not be completed.'; }
    else userFailed = run.message || 'The cleanup could not be completed.';
  }
  if (!rows.length) {
    if (adminDeclined) return { ok: false, declined: true, message: 'Administrator approval was declined, so nothing was cleaned.' };
    return { ok: false, message: userFailed || adminFailed || 'The cleanup could not be completed.' };
  }
  let freed = 0; let deleted = 0; let errors = 0;
  const byId = {};
  for (const row of rows) {
    const f = Number(row.freed); const d = Number(row.deleted);
    byId[row.id] = { freed: f, deleted: d, errors: Number(row.errors) || 0 };
    if (f > 0) freed += f; if (d > 0) deleted += d; errors += Number(row.errors) || 0;
  }
  const notes = [];
  if (adminDeclined) notes.push('Administrator approval was declined, so the admin-level locations were skipped.');
  else if (adminFailed) notes.push(adminFailed);
  if (userFailed) notes.push(userFailed);
  return { ok: true, freed, deleted, errors, targets: byId, adminDeclined, partial: Boolean(adminDeclined || adminFailed || userFailed), message: notes.join(' ') };
});
// Periodic cleanup: on launch, if enabled and the interval has elapsed, quietly
// sweep only the safe, non-elevated locations (no UAC prompt, never the registry).
// Automatic cleanup. In "ask" mode (the default) OpenCrate does not clean on its own: it opens
// its window (also from the background) and asks, with Clean now / Remind me tomorrow / Skip.
// In "auto" mode it quietly clears the safe, non-admin locations, as before.
function autoCleanupDue(now = Date.now()) {
  const mode = ctx.store.preferences.autoCleanup;
  if (mode !== 'weekly' && mode !== 'monthly') return false;
  const intervalMs = (mode === 'weekly' ? 7 : 30) * 24 * 60 * 60 * 1000;
  const last = Date.parse(ctx.store.preferences.lastAutoCleanupAt || '') || 0;
  const snoozed = Date.parse(ctx.store.preferences.autoCleanupSnoozeUntil || '') || 0;
  return now - last >= intervalMs && now >= snoozed;
}
function maybeRunAutoCleanup() {
  if (process.platform !== 'win32') return;
  if (ctx.gamingModeActive) return; // paused while gaming mode is on (1.6.3)
  if (!autoCleanupDue()) return;
  if (ctx.store.preferences.autoCleanupConfirm !== 'auto') {
    if (ctx.autoCleanupReminderShown) return;
    ctx.autoCleanupReminderShown = true;
    showMainWindow();
    const send = () => { if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('cleanup:due', { interval: ctx.store.preferences.autoCleanup, last: ctx.store.preferences.lastAutoCleanupAt }); };
    if (ctx.mainWindow?.webContents?.isLoading?.()) ctx.mainWindow.webContents.once('did-finish-load', () => setTimeout(send, 1500)); else send();
    return;
  }
  const targets = CLEANUP_TARGETS.filter((t) => t.auto && !t.elevated).map(resolveCleanupFolders);
  if (!targets.length) return;
  runOpenCrateScript(() => buildCleanupPowerShell('clean', targets, null), false, 240000)
    .then(() => { ctx.store.preferences.lastAutoCleanupAt = new Date().toISOString(); try { saveStore(); } catch { /* retried next launch */ } })
    .catch(() => { /* a failed automatic sweep simply retries next launch */ });
}

module.exports = { CLEANUP_TARGETS, splitCleanupBatches, cleanupTargetById, resolveCleanupFolders, buildCleanupPowerShell, autoCleanupDue, maybeRunAutoCleanup };
