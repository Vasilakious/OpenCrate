'use strict';
// Debloat and system tweaks: registry/AppX definitions, apply, undo and the tweak script builder.
const { shell } = require('electron');
const ctx = require('./context');
const { handleIpc, catalog, saveStore } = ctx;
const { ensureWindows, powershellLiteral, cleanPowerShellDiagnostics, extractPowerShellJson } = require('./util');
const { runPowerShell } = require('./processes');
const { reg, EXPLORER_ADV, TCPIP6, EDGE_POL, BRAVE_POL, registryProviderPath, isUserHive, PS_REGISTRY_HELPERS, runOpenCrateScript } = require('./scripts');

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

handleIpc('debloat:get', () => ({
  items: catalog.debloat.map((item) => ({
    ...item,
    applied: Boolean(ctx.store.debloatState[item.id]?.applied),
    removed: Boolean(ctx.store.debloatState[item.id]?.removed),
    manualAction: Boolean(ctx.store.debloatState[item.id]?.manualAction),
    backupAvailable: Boolean(ctx.store.debloatState[item.id]?.backup || ctx.store.debloatState[item.id]?.sysBackup),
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
    const wasAlreadyApplied = Boolean(ctx.store.debloatState[id]?.applied);

    // First capture and persist the original values. No registry write is made
    // until OpenCrate has parsed and saved the recovery record successfully.
    let saved = ctx.store.debloatState[id] || {};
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
      ctx.store.debloatState[id] = saved;
      try { saveStore(); }
      catch (error) { delete ctx.store.debloatState[id]; return { ok: false, message: `Could not save the registry backup to OpenCrate data; no Windows change was attempted. ${error.message}` }; }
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
          ctx.store.debloatState[id] = saved;
          saveStore();
        }
        return { ok: false, manualAction: true, backupAvailable: Boolean(saved.backup), message: 'Windows protected the Widgets taskbar setting, so no registry change was applied. Taskbar Settings has been opened; turn Widgets off under Personalization → Taskbar. OpenCrate will not bypass Windows protection.', output: '' };
      }
      return { ok: false, backupAvailable: true, message: `Windows did not confirm all registry writes (${appliedCount}/${changes.length}). The original registry backup was saved, so you can use Undo to restore it if any part changed. ${result.message || ''}`, output: cleanPowerShellDiagnostics(result.stderr || result.output) };
    }
    saved.applied = true;
    saved.manualAction = false;
    saved.appliedAt = new Date().toISOString();
    ctx.store.debloatState[id] = saved;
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
    ctx.store.debloatState[id] = { removed: true, applied: true, appliedAt: new Date().toISOString(), note: 'App removal is not automatically reversible.' };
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
  const saved = ctx.store.debloatState[id];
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
  ctx.store.debloatState[id].applied = false;
  ctx.store.debloatState[id].manualAction = false;
  ctx.store.debloatState[id].backup = null;
  ctx.store.debloatState[id].undoneAt = new Date().toISOString();
  saveStore();
  return { ok: true, message: `${definition.title} reverted to its previous registry values.`, output: '' };
});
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
      const appliedSibling = Object.keys(SYSTEM_TWEAKS).find((other) => other !== id && SYSTEM_TWEAKS[other].group === group && ctx.store.debloatState[other]?.applied);
      if (appliedSibling || groupsTaken.has(group)) { results[id] = { ok: false, message: `This conflicts with "${catalog.debloat.find((d) => d.id === (appliedSibling || groupsTaken.get(group)))?.title}". Undo that one first, or apply only one of them.` }; continue; }
      groupsTaken.set(group, id);
    }
    ids.push(id);
  }
  const split = ids.map(splitSystemTweak);
  const machineParts = split.filter((s) => s.machine).map((s) => ({ ...s.machine, capture: !ctx.store.debloatState[s.id]?.sysBackup?.machine }));
  const machineResults = new Map();
  if (machineParts.length) {
    const run = await runOpenCrateScript((file) => buildSystemTweakScript('apply', machineParts, file), true);
    if (!run.ok) {
      for (const s of split) if (s.machine) results[s.id] = { ok: false, declined: Boolean(run.declined), message: run.message, output: run.output };
    } else for (const row of run.value) machineResults.set(row.id, row);
  }
  const userCandidates = split.filter((s) => s.user && !results[s.id] && (!s.machine || machineResults.get(s.id)?.ok));
  const userParts = userCandidates.map((s) => ({ ...s.user, capture: !ctx.store.debloatState[s.id]?.sysBackup?.user }));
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
    const previous = ctx.store.debloatState[s.id]?.sysBackup || {};
    const sysBackup = { user: previous.user || (u?.backup ?? null), machine: previous.machine || (m?.backup ?? null) };
    const ok = okMachine && okUser;
    if (!s.def.action) ctx.store.debloatState[s.id] = { applied: ok, sysBackup, appliedAt: ok ? new Date().toISOString() : ctx.store.debloatState[s.id]?.appliedAt, manualAction: false };
    else if (ok) ctx.store.debloatState[s.id] = { applied: true, appliedAt: new Date().toISOString(), action: true };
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
  const saved = ctx.store.debloatState[id];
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
  delete ctx.store.debloatState[id];
  saveStore();
  return { ok: true, message: `${title} undone. The original Windows values were restored.` };
}

// ---------------------------------------------------------------------------
// 1.6.7: read what Windows already has, so a tweak someone made themselves (or with another
// tool) shows as done, and a change undone outside OpenCrate shows that too. Only reads: nothing
// is written, and no backup is invented, so Undo still only restores what OpenCrate changed.
// ---------------------------------------------------------------------------
function tweakDetectionPlan(items = catalog.debloat) {
  const plan = {};
  for (const item of items || []) {
    const id = item.id;
    if (DEBLOAT_REGISTRY[id]) { plan[id] = { reg: DEBLOAT_REGISTRY[id].map((e) => ({ path: e.path, name: e.name, value: e.value })) }; continue; }
    if (DEBLOAT_APPX[id]) { plan[id] = { appx: DEBLOAT_APPX[id] }; continue; }
    const def = SYSTEM_TWEAKS[id];
    if (!def || def.action) continue;
    const reg = (def.reg || []).map((e) => (e.remove ? { path: registryProviderPath(e.path), name: e.name, remove: true } : { path: registryProviderPath(e.path), name: e.name, value: e.value }));
    const keys = (def.keys || []).map((k) => registryProviderPath(k.path));
    const services = (def.services || []).map((x) => ({ name: x.name, startType: x.startType }));
    // Tweaks made only of commands (Teredo, reserved storage) leave nothing simple to read.
    if (reg.length || keys.length || services.length) plan[id] = { reg, keys, services };
  }
  return plan;
}
function buildTweakDetectionScript(plan) {
  const reads = []; const keys = new Set(); const services = new Set(); const seen = new Set();
  for (const entry of Object.values(plan)) {
    for (const e of entry.reg || []) { const k = `${e.path}|${e.name}`; if (!seen.has(k)) { seen.add(k); reads.push({ path: e.path, name: e.name }); } }
    for (const k of entry.keys || []) keys.add(k);
    for (const x of entry.services || []) services.add(x.name);
  }
  const wantsAppx = Object.values(plan).some((entry) => entry.appx);
  const json = JSON.stringify({ reads, keys: [...keys], services: [...services] });
  return `
    $ErrorActionPreference = 'SilentlyContinue'
    ${PS_REGISTRY_HELPERS}
    $want = ConvertFrom-Json -InputObject ${powershellLiteral(json)}
    $values = @(); foreach ($i in @($want.reads)) { $values += OCRead $i.path $i.name }
    $keys = @(); foreach ($k in @($want.keys)) { $keys += [pscustomobject]@{ path=$k; exists=[bool](Test-Path -LiteralPath $k) } }
    $services = @(); foreach ($n in @($want.services)) { $svc = Get-Service -Name $n -ErrorAction SilentlyContinue; $services += [pscustomobject]@{ name=$n; exists=[bool]$svc; startType=$(if ($svc) { [string]$svc.StartType } else { $null }) } }
    $appx = @(); ${wantsAppx ? '$appx = @(Get-AppxPackage -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.Name } | Sort-Object -Unique)' : ''}
    OCEmit ([pscustomobject]@{ values=$values; keys=$keys; services=$services; appx=$appx }) $null
  `;
}
const sameRegistryValue = (actual, wanted) => String(Array.isArray(actual) ? actual.join(',') : actual) === String(Array.isArray(wanted) ? wanted.join(',') : wanted);
// 'set': Windows already matches the tweak · 'not-set': it does not · 'not-installed' / 'installed': app removals.
function evaluateTweakDetection(plan, data) {
  data = data && typeof data === 'object' ? data : {};
  const values = Array.isArray(data.values) ? data.values : [];
  const keys = Array.isArray(data.keys) ? data.keys : [];
  const services = Array.isArray(data.services) ? data.services : [];
  const appx = new Set((Array.isArray(data.appx) ? data.appx : []).map((n) => String(n).toLowerCase()));
  const states = {};
  for (const [id, entry] of Object.entries(plan)) {
    if (entry.appx) { states[id] = appx.has(entry.appx.toLowerCase()) ? 'installed' : 'not-installed'; continue; }
    const regOk = (entry.reg || []).every((e) => {
      const v = values.find((x) => x && x.path === e.path && x.name === e.name);
      return e.remove ? !v?.exists : Boolean(v?.exists) && sameRegistryValue(v.value, e.value);
    });
    const keysOk = (entry.keys || []).every((k) => keys.find((x) => x && x.path === k)?.exists === true);
    // A service that is not on this PC cannot run, so it counts as already off.
    const servicesOk = (entry.services || []).every((x) => { const found = services.find((y) => y && y.name === x.name); return !found?.exists || found.startType === x.startType; });
    states[id] = regOk && keysOk && servicesOk ? 'set' : 'not-set';
  }
  return states;
}
handleIpc('debloat:detect', async () => {
  try { ensureWindows(); } catch { return { ok: true, states: {} }; }
  const plan = tweakDetectionPlan();
  if (!Object.keys(plan).length) return { ok: true, states: {} };
  const run = await runOpenCrateScript(() => buildTweakDetectionScript(plan), false, 90000);
  if (!run.ok || !run.value?.[0]) return { ok: false, states: {}, message: run.message || 'Could not read the current Windows settings.' };
  return { ok: true, states: evaluateTweakDetection(plan, run.value[0]) };
});

module.exports = { SYSTEM_TWEAKS, splitSystemTweak, systemTweakNeedsAdmin, buildSystemTweakScript, tweakDetectionPlan, buildTweakDetectionScript, evaluateTweakDetection };
