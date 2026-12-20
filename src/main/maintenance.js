'use strict';
// OpenCrate self-care: integrity repair, dependency repair, uninstalling OpenCrate, moving its data folder, restart and community links.
const { app, shell, dialog, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const vm = require('node:vm');
const SRC_DIR = path.resolve(__dirname, '..');
const ctx = require('./context');
const { isStorePackage, loginItemPath } = require('./store-package');
const { handleIpc, IS_LINUX, defaultStore, saveStore, linuxBackend, DATA_LOCATION_CONFIG, OPENCRATE_DISCORD_INVITE, OPENCRATE_DISCORD_CODE } = ctx;
const { powershellLiteral, ensureWindows } = require('./util');
const { runProcess, activeProcesses, activeDownloads, killProcessTree } = require('./processes');
const { readAuthenticode, signerCommonName, appendUpdateLog } = require('./updater');

// Every file shipped in src/ (except the manifest itself) must be covered by integrity.json,
// so new modules are checked without having to be listed here by hand.
function listRuntimeFiles(root = SRC_DIR) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), relative);
      else if (entry.isFile() && relative !== 'integrity.json') out.push(relative);
    }
  };
  try { walk(root, ''); } catch { /* reported by the coverage check */ }
  return [...out.sort(), '../package.json'];
}
function projectRootForRepair() { return path.resolve(path.dirname(SRC_DIR)); }
function repairCheck(name, ok, detail, severity = 'error') { return { name, ok: Boolean(ok), detail, severity: ok ? 'ok' : severity }; }
handleIpc('app:repair', async () => {
  const checks = [];
  const manifestPath = path.join(SRC_DIR, 'integrity.json');
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); checks.push(repairCheck('Integrity manifest', true, 'SHA-256 manifest is present and readable.')); }
  catch (error) { checks.push(repairCheck('Integrity manifest', false, `Missing or unreadable: ${error.message}`)); }
  const expectedRuntimeFiles = listRuntimeFiles();
  const manifestFormatOk = Boolean(manifest && manifest.algorithm === 'sha256' && manifest.version === app.getVersion() && manifest.files && typeof manifest.files === 'object');
  checks.push(repairCheck('Integrity manifest format', manifestFormatOk, manifestFormatOk ? `SHA-256 manifest for OpenCrate ${manifest.version}.` : 'Manifest version, algorithm or file map is invalid. Extract a fresh release ZIP.'));
  const checkedFiles = { ...(manifest?.files || {}) };
  if (!app.isPackaged) Object.assign(checkedFiles, manifest?.sourceFiles || {});
  const expectedSourceFiles = ['../start-opencrate.sh', '../START-OPENCRATE.bat', '../INSTALL-DEPENDENCIES.bat', '../INSTALL-DEPENDENCIES.ps1', '../REPAIR-OPENCRATE.bat', '../REPAIR-OPENCRATE.ps1', '../CHECK-OPENCRATE.bat', '../BUILD-WINDOWS-INSTALLERS.bat', '../.github/workflows/windows-release.yml', '../build/installer.nsh', '../assets/opencrate.ico', '../assets/opencrate.png', '../README.md', '../QUICKSTART.md', '../CHANGELOG.md', '../WINDOWS-RELIABILITY-TESTS.md', '../LICENSE', '../scripts/ci-build.ps1', '../scripts/verify-signatures.ps1', '../scripts/build-signed.ps1', '../scripts/make-winget-manifest.js', '../docs/WINDOWS-TRUST.md', '../docs/RELEASE-NOTES-TEMPLATE.md'];
  const missingManifestEntries = expectedRuntimeFiles.filter((relative) => !Object.prototype.hasOwnProperty.call(checkedFiles, relative));
  const missingSourceManifestEntries = !app.isPackaged ? expectedSourceFiles.filter((relative) => !Object.prototype.hasOwnProperty.call(manifest?.sourceFiles || {}, relative)) : [];
  checks.push(repairCheck('Integrity coverage', missingManifestEntries.length === 0 && missingSourceManifestEntries.length === 0, [...missingManifestEntries, ...missingSourceManifestEntries].length ? `Files are not covered by the manifest: ${[...missingManifestEntries, ...missingSourceManifestEntries].join(', ')}.` : `${expectedRuntimeFiles.length} runtime files${app.isPackaged ? '' : ` and ${expectedSourceFiles.length} source support files`} are covered by SHA-256 checks.`));
  const projectRoot = projectRootForRepair();
  for (const [relative, expected] of Object.entries(checkedFiles)) {
    const absolute = path.resolve(SRC_DIR, relative);
    const insideProject = absolute === projectRoot || absolute.startsWith(`${projectRoot}${path.sep}`);
    let ok = false; let detail = 'File is missing.';
    if (!insideProject) detail = 'Manifest path escapes the OpenCrate project directory and was refused.';
    else {
      try { const data = fs.readFileSync(absolute); const actual = createHash('sha256').update(data).digest('hex'); ok = actual === expected; detail = ok ? 'File checksum matches the release manifest.' : 'File checksum differs from the release manifest; extract a fresh release ZIP.'; }
      catch (error) { detail = `Could not read file: ${error.message}`; }
    }
    checks.push(repairCheck(`File · ${relative}`, ok, detail));
  }
  for (const relative of expectedRuntimeFiles.filter((file) => file.endsWith('.js'))) {
    try { new vm.Script(fs.readFileSync(path.join(SRC_DIR, relative), 'utf8'), { filename: relative }); checks.push(repairCheck(`JavaScript syntax · ${relative}`, true, 'Parsed successfully.')); }
    catch (error) { checks.push(repairCheck(`JavaScript syntax · ${relative}`, false, error.message)); }
  }
  let localCatalog = null;
  try {
    localCatalog = JSON.parse(fs.readFileSync(path.join(SRC_DIR, IS_LINUX ? 'catalog-linux.json' : 'catalog.json'), 'utf8'));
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
    const html = fs.readFileSync(path.join(SRC_DIR, 'index.html'), 'utf8');
    const foundIds = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
    const duplicates = foundIds.filter((id, index) => foundIds.indexOf(id) !== index);
    const required = ['repair-opencrate', 'repair-dependencies', 'uninstall-opencrate', 'uninstall-backdrop', 'uninstall-keep-settings', 'uninstall-remove-program', 'uninstall-confirm', 'uninstall-close', 'uninstall-cancel', 'community-discord', 'community-open-invite', 'community-copy-invite', 'app-update-check', 'save-appearance', 'discard-appearance', 'settings-unsaved-backdrop', 'settings-save-leave', 'settings-leave-discard', 'settings-stay', 'watch-welcome-guide', 'welcome-tour-backdrop', 'welcome-tour-spotlight', 'welcome-tour-dialog', 'welcome-tour-count', 'welcome-tour-progress-fill', 'welcome-tour-icon', 'welcome-tour-kicker', 'welcome-tour-title', 'welcome-tour-body', 'welcome-tour-next', 'welcome-tour-back', 'welcome-tour-skip', 'welcome-tour-close', 'move-local-data', 'local-data-path', 'local-data-status', 'path-mode-grouped', 'grouped-assignments', 'grouped-unassigned-summary', 'install-folder-groups', 'add-install-folder', 'installed-toolbar', 'installed-history', 'scan-banner', 'installed-subtabs', 'installed-updates', 'updates-list', 'update-selected', 'installed-companions', 'modal-choice-row', 'modal-choice-select', 'console-enabled-toggle', 'sidebar-categories', 'profiles-toggle', 'plan-basket-toggle', 'notify-complete-toggle', 'chime-complete-toggle', 'drawer-minimize', 'drawer-drag-handle', 'drawer-kicker', 'cleanup-panel', 'cleanup-list', 'cleanup-scan', 'cleanup-run', 'prefs-panel', 'prefs-grid', 'dns-select', 'mpo-select', 'power-plan-add', 'toasts-toggle', 'shortcut-list', 'shortcuts-reset', 'about-guide', 'experience-select', 'download-counts-toggle', 'app-update-mode', 'app-update-install', 'experience-backdrop', 'leftovers-dialog', 'extension-dialog', 'focus-overlay', 'reinstall-dialog', 'fix-broken', 'broken-dialog', 'monkey-toggle', 'auto-clean-trigger', 'cleanup-due', 'close-action-select', 'auto-groups', 'auto-group-new', 'repair-toggle', 'repair-panel', 'plan-clear-all', 'tuneup-tabs', 'tuneup-panel-cleanup', 'tuneup-panel-tweaks', 'tuneup-panel-prefs', 'sort-select', 'sort-direction', 'filters-toggle', 'filters-pop', 'filters-reset'];
    const missing = required.filter((id) => !foundIds.includes(id));
    checks.push(repairCheck('Interface wiring', duplicates.length === 0 && missing.length === 0, `${duplicates.length} duplicate HTML ID(s) · ${missing.length} required control(s) missing${missing.length ? `: ${missing.join(', ')}` : ''}.`));
  } catch (error) { checks.push(repairCheck('Interface wiring', false, error.message)); }
  const pkgPath = path.join(projectRootForRepair(), 'package.json');
  try { const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); checks.push(repairCheck('Package metadata', pkg.name === 'opencrate' && pkg.version === app.getVersion(), `Project ${pkg.name || 'unknown'} v${pkg.version || 'unknown'} · running Electron app v${app.getVersion()}.`)); }
  catch (error) { checks.push(repairCheck('Package metadata', false, error.message)); }
  const activeDataRoot = path.dirname(ctx.storePath || path.join(app.getPath('userData'), 'opencrate-data.json'));
  const writeProbe = path.join(activeDataRoot, `.repair-probe-${randomUUID()}`);
  try { fs.mkdirSync(activeDataRoot, { recursive: true }); fs.writeFileSync(writeProbe, 'ok'); fs.unlinkSync(writeProbe); checks.push(repairCheck('Local data folder', true, 'OpenCrate can read and write its per-user data folder.')); }
  catch (error) { checks.push(repairCheck('Local data folder', false, error.message)); }
  if (ctx.storeLoadIssue) {
    try {
      if (fs.existsSync(ctx.storePath)) fs.copyFileSync(ctx.storePath, `${ctx.storePath}.corrupt-${Date.now()}.bak`);
      ctx.store = defaultStore(); saveStore(); ctx.storeLoadIssue = null;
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
    const root = path.resolve(path.dirname(ctx.storePath || path.join(app.getPath('userData'), 'opencrate-data.json')));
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
  // Microsoft Store version: Windows owns the program folder and removes it from Settings > Apps.
  if (removeProgramFiles && isStorePackage()) return { ok: false, offerWindowsSettings: true, message: 'This is the Microsoft Store version of OpenCrate, so Windows removes it: open Windows Settings > Apps > Installed apps and uninstall OpenCrate there. To remove your OpenCrate settings and history too, first run this with “Remove OpenCrate program files too” unticked.' };
  const programRoot = removeProgramFiles ? getVerifiedProgramRoot() : null;
  if (removeProgramFiles && !programRoot) return { ok: false, offerWindowsSettings: app.isPackaged, message: 'OpenCrate could not safely identify its own program folder. No files were removed. Use Windows Settings > Apps to uninstall it, or choose data-only cleanup.' };
  // The right-click entry must not outlive the program it starts.
  try { await ctx.setShellUninstall?.(false); } catch { /* best effort */ }
  const preservedPreferences = {
    ...(ctx.store.preferences || defaultStore().preferences),
    // The old Windows startup registration points to the old executable path.
    startupUpdateCheckEnabled: false,
    launchAtLogin: false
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
    try { app.setLoginItemSettings({ openAtLogin: false, path: loginItemPath(), name: 'OpenCrate' }); ctx.store.preferences.startupUpdateCheckEnabled = false; ctx.store.preferences.launchAtLogin = false; saveStore(); } catch { /* best effort */ }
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
    backupDataPaths: ctx.dataLocationBackupPaths,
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
          app.setLoginItemSettings({ openAtLogin: false, path: loginItemPath(), name: 'OpenCrate' });
          ctx.store.preferences.startupUpdateCheckEnabled = false;
          ctx.store.preferences.launchAtLogin = false;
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
  const picked = await dialog.showOpenDialog(ctx.mainWindow, { title: 'Choose a parent folder for OpenCrate data', defaultPath: app.getPath('home'), properties: ['openDirectory', 'createDirectory'] });
  if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true, message: 'Data move cancelled.' };
  let source;
  let selectedParent;
  try {
    source = fs.realpathSync(path.dirname(ctx.storePath || path.join(app.getPath('userData'), 'opencrate-data.json')));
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
    const previousStorePath = ctx.storePath;
    try {
      ctx.storePath = path.join(target, 'opencrate-data.json');
      saveStore();
      let previousBackups = [];
      try { const oldConfig = JSON.parse(fs.readFileSync(DATA_LOCATION_CONFIG, 'utf8')); if (Array.isArray(oldConfig.backupPaths)) previousBackups = oldConfig.backupPaths.filter((value) => typeof value === 'string' && path.isAbsolute(value)); } catch { /* first move or unreadable old pointer */ }
      const backupPaths = [...new Set([...previousBackups.map((value) => path.resolve(value)), source].filter((value) => value.toLowerCase() !== target.toLowerCase()))];
      const configTemp = `${DATA_LOCATION_CONFIG}.tmp`;
      fs.writeFileSync(configTemp, JSON.stringify({ path: target, backupPaths, movedAt: new Date().toISOString(), schemaVersion: 1 }, null, 2), 'utf8');
      fs.renameSync(configTemp, DATA_LOCATION_CONFIG);
      ctx.dataLocationBackupPaths = backupPaths;
      try { app.setPath('userData', target); } catch { /* the new location is activated on restart via pointer file */ }
    } catch (switchError) {
      ctx.storePath = previousStorePath;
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
  await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [url.toString()], { detached: true, windowsHide: true, stdio: 'ignore' });
    child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
  }));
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

module.exports = { UNINSTALL_SCRIPT, openAppLink };
