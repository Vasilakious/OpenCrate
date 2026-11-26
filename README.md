# OpenCrate 1.5.4

## v1.5.4 — Scrollable dock plan, keyboard shortcuts, pop-up toggle, refreshed guide

- The Dock layout's plan scrolls sideways with a themed scrollbar and the mouse wheel. Remove all has its own space.
- Rebindable keyboard shortcuts (Ctrl+F search by default) and a toggle for pop-up messages.
- A 9-step welcome guide, now launched from About OpenCrate. Also fixed: icon flicker and the taskbar icon.

## v1.5.3 — Tidier Settings, installation plan "Remove all", quieter app launches

- Health check results can be collapsed and expanded, and Settings buttons are centred with labels on one line.
- The installation plan (renamed from "install plan") has **Remove all**, with Undo, in every layout.
- Discord and Stremio links launch detached, so Discord's startup messages no longer appear in OpenCrate's console.

## v1.5.2 — Admin changes fixed, tune-up tabs, light-mode polish

- Admin-level tweaks, preference switches and admin cleanup now work. There's one Windows approval prompt per batch, or none when OpenCrate already runs as administrator.
- Windows tune-up is split into three tabs: Clean up & free space, Optional settings & apps, Customize preferences.
- Light mode: icons drawn on black squares are repainted light, and the logo's O is white.

## v1.5.1 — WinUtil-style tweaks, live preferences, DNS & power plans

- **WinUtil-style Windows tweaks.** Modelled on the open-source (MIT) WinUtil project, Windows tune-up now has an engine for system-level changes: machine policies, service start types and Windows commands. Before the first change, every value, registry key and service setting is saved, and **Undo** restores them exactly. All admin-level changes in a batch share **one** administrator prompt, and current-user parts run without elevation.
  - **Essential:**
    - Create a restore point (always runs first)
    - Activity History off, Consumer features off, Telemetry reduced to minimum (DiagTrack and Error Reporting services disabled, Defender untouched)
    - Location tracking off, Delivery Optimization peer sharing off, Prevent device companion apps, WPBT off
    - End Task on right-click, Hibernation off, WinSxS component cleanup
  - **Advanced (caution):**
    - Background apps off, Storage Sense off, Reserved storage off, Visual effects for best performance, Hardware clock as UTC
    - Classic right-click menu, Hide Home and Gallery, Notification center off
    - Teredo off, Prefer IPv4 / Disable IPv6 (mutually exclusive), Edge and Brave debloat via policies
    - Windows AI (Copilot, Recall, Notepad AI) off
  - **Recommended selections: Minimal / Standard** presets. Tweaks are split into Essential and Advanced sections with admin, risk and "restart needed" labels.
- **Customize preferences.** 24 live switches that show how Windows is set right now and change it immediately:
  - Display & theme: dark theme, BSoD details, sign-in blur, detailed sign-in messages, lock screen, scrollbars
  - Files & system: file extensions, hidden files, long paths, Game Mode, Num Lock at startup, S3 sleep / Modern Standby network
  - Start & taskbar: Bing in Start, Start recommendations, Settings home, centred taskbar, search icon, Task View, battery percentage
  - Input & apps: mouse acceleration, Sticky Keys shortcut, window snapping, new Outlook
  - Also: **DNS provider** picker (Cloudflare, Google, Quad9, OpenDNS, AdGuard, filtering variants, or automatic), **multiplane overlay** (enabled / compatibility / off), and the **Ultimate Performance** power plan (add or remove).
- **O&O ShutUp10++** added to the catalog (privacy).
- Light theme: off switches now use a light track, and checkboxes are white when off and green when on (instead of the system's grey/black box).
- Fixed: the tune-up summary line and two other texts with quotation marks were not translated in Greek and Spanish.
- **Not included from WinUtil, on purpose:**
  - BitLocker disable: decrypts the drive and removes protection.
  - Adobe URL block list: blocks Adobe's licensing servers.
  - Microsoft Edge removal: breaks WebView2-based parts of Windows.
  - "Set services to manual": a blanket change to about 100 services, too broad to undo safely.
  - Previous Start menu layout: no longer works on current Windows.
  - RDP unsigned-file warning removal: removes a security warning.
  - Razer and Logitech folder-permission blocks.
  - Defender sample-submission change.
  - OneDrive can be removed from Explore → Installed, and temp files from Clean up & free space.

## v1.5.0 — multi-select categories, cleanup tools, driver & registry guidance

- **Multi-select categories.** Category chips in Explore now toggle, so you can filter the catalog by several categories at once (a check mark shows which are active). "All tools" and "Installed" stay exclusive, and the search box filters within whatever you have selected.
- **Clean up & free space** (new, at the top of Windows tune-up). Scan to see how much is reclaimable in each safe, well-understood location, then clean only the ones you tick:
  - %TEMP%, the Windows Temp folder, Prefetch, Recycle Bin, the thumbnail/icon cache, the Windows Update cache and Delivery Optimization files.
  - Files in use and temporary files touched in the last few minutes are skipped; symbolic links and junctions are never followed; nothing outside the named folders is touched.
  - Locations that need administrator rights are marked and ask for a single Windows approval; the rest run with no prompt.
- **Automatic cleanup** (Settings → Automatic cleanup: Off / Weekly / Monthly, default Off). On the chosen schedule, OpenCrate quietly clears only the safe locations that need no admin approval (your %TEMP% folder and the thumbnail cache) when you open the app and the interval has passed. It never clears the registry or admin-level locations automatically.
- **Registry cleaning.** After researching the real risks, OpenCrate does not ship its own registry deleter — an untested cleaner can break Windows for little benefit. Instead it adds **BleachBit** (open-source, cleans only well-understood entries and writes a restore file first) to the catalog, and a new guide, *Clean your registry safely*, that walks through backing up and using a vetted tool.
- **Driver updates.** Added **Snappy Driver Installer Origin** (open-source, adware-free) to the Drivers & components category alongside the existing NVIDIA, AMD and Intel tools, plus a guide, *Update your drivers without the junk*, that puts Windows Update and the manufacturer tools first.
- **Windows 11 on unsupported hardware.** A new guide covers the TPM 2.0 / Secure Boot / CPU bypass (the MoSetup upgrade key, Rufus media, and the Setup-time LabConfig keys) with Microsoft's caveats. It is a guide, not an automation, because it needs system-level changes OpenCrate will not make for you.
- Greek and Spanish translations cover all of the above.

## v1.4.1 — light theme buttons, dock remove button, centred arrows

- **Light theme:** green buttons (Choose install options, Scan again, Save changes, Start installation and every other primary button) now use white text, with a darker green on hover. The ✦ icon on the companion picks bar is white on its green tile as well.
- **Dock layout:** the red × that removes an app from the dock now sits fully on top of the icons instead of being cut off by the edge of the dock. Same fix for the collapsed basket in Gallery.
- **Companion picks:** the arrow that flips when you open or close the menu is now drawn as a shape instead of a text character, so it spins in place around its own centre. Same for the Quick profiles arrow.

## v1.4.0 — layouts, completion alerts, light theme fixes

- **Four layouts to choose from** (Settings → Appearance → Layout, saved like the other appearance options). Everything works the same in every layout; only the arrangement changes.
  - **Classic** (default): the existing sidebar, card grid and install plan column.
  - **Dock:** navigation runs across the top and the catalog uses the full width. The install plan becomes a floating dock along the bottom, where picks bundle up as app icons (hover to spread them out, × to remove). The top bar switches to icons when the labels don't fit.
  - **Rail:** a slim icon rail (hover for names), apps in a dense one-row-per-app list that adapts to narrow space, and a compact install plan column.
  - **Gallery:** categories listed down the left, large showcase tiles, and a floating install basket bottom-right that shows your picks as icons and expands into the full list.
  - In Dock, Rail and Gallery, quick profiles open from a Quick profiles button.
- **Completion alerts:** when a queue of installs or updates finishes, OpenCrate plays a short chime and shows a Windows notification with the results (click it to return to OpenCrate; the taskbar button flashes if the app is in the background). Both can be turned off in Settings → When tasks finish. Both are on by default. Turning the chime on plays a preview. Nothing plays when you cancel a queue yourself.
- **Light theme fixes:**
  - Search bars are no longer dark.
  - Category count pills, tune-up pills and checkboxes now use the light palette.
  - Outline buttons (How it works, Check for updates, Select all, Cancel, Skip guide and others) no longer look disabled.
  - Faint text is readable again: tune-up and install-location warnings, the About version details, the guide placeholder, "Strength" notes, tags and library badges.
  - Notifications inside the app are light in light mode.
- Clicking the Installed category again when it is already selected returns to All tools.

## v1.3.2 — Installed tabs: updates you choose, companion picks and history

- **Installed now has four tabs:** Apps, Updates, Companion picks and Installation history. All four stay inside the Installed category in Explore, and each tab shows a count.
- **Companion picks are back** for the apps detected on this PC, with the same add-to-plan and open-links actions as before.
- **Installation history is back** in its own tab, with group rename, update, repair, uninstall and delete.
- **Review updates before installing anything.** The Updates tab lists every app with a newer version, showing the installed and available versions side by side. Nothing is updated until you choose. Tick the apps you want (or click a row), then use **Update selected**, or update a single app with its own Update button. Select all and Clear selection are there for convenience. The confirmation lists exactly which apps and versions will change. The old "Update all available" button is replaced by **Review updates**, which opens this tab. The Updates tab is marked with a dot when updates are waiting.
- The search box under the categories filters whichever Installed tab is open: apps, updates, companion picks or history.
- Fixed: the companion picks and updates lists now use each app's catalog name and icon.

## v1.3.1 — full translation, one Installed section, one search

- **Full Greek and Spanish translation.** Every part of the interface is translated: navigation, Explore and the catalog (descriptions, notices, tags, companion picks), Windows tune-up, guides, the free library, Settings, About, dialogs, the welcome tour, status and error messages. Product, publisher and brand names stay in their original form. Translations ship with the app (`src/locales/`), so they work offline, apply instantly and send nothing to an online translation service. Switching language takes effect immediately and switching back restores the original English exactly. The raw activity-console log stays in English, because it shows WinGet and PowerShell output verbatim.
- **One Installed section.** "Installed apps" is gone from the sidebar. Installed is a highlighted category in Explore that shows installed apps as cards (catalog apps and other detected programs), with Scan again, Check for updates and Update all, plus installation history below the cards.
- **One search box** under the categories searches apps, publishers, tags, companion picks and installation history in every category, including Installed.
- **Scan in progress:** a highlighted banner under the search box and a pulsing pill in the top bar show while OpenCrate is scanning, so installed states are not mistaken for final.
- **Console:** minimizing moves the console straight down to the bottom of the window, keeping its horizontal position; restoring opens it upward from there.
- "Cancel process" is now "Cancel". "Not managed by WinGet" is centred beside its Remove button. The About page's "Stay connected" button labels are centred.
- Developer note: `tools/i18n/` holds the scripts that extract interface strings and build the locale files. See `tools/i18n/README.md` to update a translation or add a language.

## v1.3.0 — unified Explore and Installed apps

- Installed apps are now part of Explore. A highlighted **Installed** category, placed first in the category row, lists everything detected on this PC with the same scan, update, repair, uninstall, companion-pick and history tools. The sidebar's Installed apps entry opens this category.
- OpenCrate scans the PC when it starts. Catalog apps that are already installed show their version and **Repair**, **Update** and **Remove** buttons on the card instead of being added to the install plan. Installed apps are left out when a profile or companion picks are added, and are removed from the plan if a scan finds them.
- The whole card adds or removes an app from the plan; the separate Add to plan button is gone. Cards in the plan are highlighted.
- The X on the install plan now hides the panel completely so the workspace uses the full width; an Install plan button in the top bar brings it back.
- The card grid fits as many columns as the window allows (two on narrow windows, four or more on wide ones). Card footers line up, long text wraps instead of overflowing, and companion lists scroll inside the card.
- Simpler layout: a compact Explore header replaces the large banner, page titles are plain one-line headings, and the editor's starter strip, the "Curated, not crowded" sidebar note and category icons were removed.
- Settings: the Save changes bar is now at the top of the page and stays visible while scrolling.

## v1.2.6 maintenance (included in 1.3.0)

- Uninstalling OpenCrate now uses Windows Installer for MSI installs and the bundled uninstaller for EXE installs, confirms the cleanup has started before closing, shows its result on top of other windows and writes `%TEMP%\OpenCrate-uninstall.log`.
- Activity console: can be turned off in Settings (a compact progress bar is shown instead), minimized, and dragged anywhere on screen. Windows tune-up uses the same console.
- Fixed the layout drifting off-screen at interface scales below 100%.
- The installed-app list, updates and history refresh automatically after uninstall, repair, update or revert.
- uBlock Origin links to its official project page.
- Security, stability and performance fixes: IPC sender checks, navigation locked to OpenCrate's own page, single-instance lock, corrupt-data backup, bounded install log, crash-safe process handling and cleanup of stale temporary downloads.


## v1.2.5 — version-aware uninstall and resilient repair

- Inspect installed versions before Repair and Uninstall. Select one exact version for a single uninstall, or explicitly choose **Uninstall all versions**. The all-versions path verifies the result and attempts targeted cleanup if WinGet leaves side-by-side entries behind; it stops immediately if an uninstaller reports user cancellation.
- Repair first invokes the publisher repair action for the selected exact version. If it fails, OpenCrate verifies the same version is still available, then uses a forced reinstall of that version to reacquire its installer and restore missing program files and uninstall registration.
- Missing recorded app folders can be recreated during recovery when there is exactly one unambiguous installed version. For side-by-side versions, OpenCrate avoids guessing the correct folder. History is updated only after package-version checks verify the removal.
- qBittorrent 5.3.1 recovery continues to require SHA-256 and detached PGP signature verification.


## v1.2.4 — emulation, Android, VR and card interaction

- Added dedicated Emulators & Android and VR & Mixed Reality categories, including original Xbox and Xbox 360 emulation, PS1/PS3/Vita, Wii U, 3DS, DS and Nintendo Switch 1 emulators, seven Android gaming options, Google’s developer-focused Android Emulator, and a broad set of PCVR/headset tools.
- Added publisher-first guidance for required console firmware, BIOS and game dumps; OpenCrate does not supply copyrighted games or proprietary system files. Paid Steam/Quest apps and headset-side installation requirements are identified.
- Whole app cards add/remove a tool from the installation plan, browser extension cards and open-library cards open their project/source pages, and settings switch cards respond across their descriptions. Text selection and nested controls remain usable.
- Updated the Windows Tune-up symbol to a tools icon.

## v1.2.1 — install folder groups, WinRAR and Windows tune-up polish

- Fixed the Widgets taskbar fallback so a protected registry write is reported as a manual Windows Settings step without exposing a PowerShell exception or attempting to bypass OS protection.
- Rebuilt grouped installs around real, named directories: create a folder at a chosen parent path, assign only currently unassigned apps, add another folder as needed, and require every WinGet app to have exactly one destination before starting.
- Added WinRAR as an official publisher-download option, with companion links to RARLAB themes, theme authoring guidance, localizations and official utilities.
- Kept the destructive Uninstall group button text red on hover and adjusted the welcome walkthrough popup to fit each step without a horizontal scrollbar.

## v1.2.0 — verified qBittorrent, browser plugins and installed companion picks

- Expanded the desktop catalogue to 168 apps and added a separate Browser plugins category with 30 curated extensions. Browser plugins open their publisher/project pages for manual review; they are never sent to the Windows install queue.
- Added 12 practical daily-use apps, including Flow Launcher, EarTrumpet, Ditto, LocalSend, QuickLook, Files, Joplin, Obsidian, PDF24 Creator, ScreenToGif, FreeFileSync and KDE Connect. Flow Launcher, EarTrumpet, Ditto, LocalSend and Obsidian use checked WinGet package IDs; additions without a verified package ID open publisher pages.
- Added an Installed apps → Companion picks tab. It shows curated picks only for applications matched in the detected installed-software inventory.
- qBittorrent 5.3.1 downloads now require the pinned SHA-256, a pinned detached-signature SHA-256 and a valid OpenPGP signature from the exact official signing-key fingerprint before the installer can launch.
- Completed install queues clear automatically. If the user cancels a batch, already processed items are removed and only the unprocessed remainder stays queued.
- Kept Chromium compatibility clear: full uBlock Origin is listed for Firefox; the existing companion suggestions continue to direct Chromium browsers to uBlock Origin Lite.

## v1.1.5 — Windows tune-up and inventory reliability

- PowerShell automation suppresses progress output, enforces UTF-8 output and separates stdout/stderr; structured inventory and registry backups use explicit JSON markers.
- Windows Tune-up saves registry backups before any write, preserves original registry value types and offers Undo whenever a backup exists.
- Widgets taskbar changes blocked by Windows security are redirected to Windows Taskbar Settings; OpenCrate does not bypass the OS protection.
- Installed Apps scan progressively retries with legacy-compatible WinGet arguments when an older client rejects optional switches, and reports HRESULTs in readable form.

## v1.1.4 — Windows tune-up and guided-tour refinements

- Expanded Windows Tune-up with reversible current-user privacy, Explorer and taskbar preferences plus optional current-user removal of additional inbox apps.
- Added Copilot, new Outlook for Windows and legacy 3D Viewer as optional app removals. They are not removed automatically; each action runs only after the user selects it.
- Reworked the welcome-tour spotlight and dialog placement for different interface scales and window sizes. The first step now spotlights a single category chip rather than the full-width filter row.
- Spaced and styled the Local Data path as a distinct block so it does not run into its explanatory status text.
- Added legal open-access book and learning sources: DOAB, OpenStax and Europeana. Z-Library is not linked because U.S. authorities have described it as an e-book piracy site in criminal charges; see CATALOG-SOURCES.md for the source and legal alternatives.
- Retained the v1.1.3 Installed Apps scan fix, confirmed WinGet history-group uninstall, and Bitdefender/ESET publisher-download antivirus entries.

## v1.1.2 — maintenance and guided tour refinements

- First-run six-step welcome tour covering categories, companion picks, installed apps, Windows tune-up, Settings and the Discord community. Skip/close/Escape at any point; completion persists across launches. Settings offers a one-time replay action.
- More visible companion-pick action on every catalog card with curated recommendations.
- Fixed-height desktop layout with a single scrollable active workspace. Sidebar and install-plan panel remain fixed without their own visible scrollbars.

OpenCrate is a Windows-first desktop setup and maintenance companion. It combines a curated software catalog, WinGet-based installation and inventory, user-controlled Windows preferences, appearance customization, update prompts and version-history groundwork.

## v1.2.5 package recovery

- If WinGet detects multiple installed versions, Uninstall asks which exact version to remove or offers a separate explicit **Uninstall all versions** choice. The all-versions action is verified with a fresh inventory; when WinGet leaves side-by-side entries, OpenCrate attempts exact-version cleanup and reports any residual records rather than claiming full success. It also stops rather than launching further uninstallers if a publisher installer reports user cancellation.
- Repair first runs the publisher's WinGet repair action for the selected version. If it fails, OpenCrate verifies that the exact same version is still available and attempts a forced reinstall to reacquire the installer and restore missing program files and uninstall registration. If the version cannot be verified, no automatic reinstall is attempted.
- A missing install directory recorded by OpenCrate is flagged in Installed Apps. The saved destination is recreated only when there is one unambiguous version-to-folder mapping; side-by-side versions are not assigned a guessed shared path. Vendor installers can still ignore requested custom locations.

## Features

- Browse 197 desktop apps across 15 software categories plus a separate category of 30 browser plugins, with descriptions, tags, publisher links and expandable companion picks.
- Build multi-app install plans and choose default locations, create named folder groups for selected apps, or pick individual install locations where the package installer supports them.
- Inspect WinGet and registry-detected installed applications, check for updates, repair supported packages, uninstall individual apps and uninstall a recorded WinGet-backed history group through interactive publisher uninstallers.
- Keep local install history in editable groups; Installed Apps, Companion picks and installation history share one workspace with internal tabs.
- Scan installed programs using WinGet plus the Windows uninstall registry, so apps without a WinGet match still appear. Registry-only apps can be uninstalled through a verified registered MSI/EXE command or opened in Windows Settings when the command cannot be safely identified.
- Use a SHA-256- and OpenPGP-verified direct SourceForge download for the exact qBittorrent 5.3.1 manifest, plus installer-URL preflight and a download-phase inactivity watchdog for other WinGet installs/updates. Stale links offer a publisher-page recovery path.
- Move OpenCrate's own persistent data to another folder/drive with SHA-256 copy verification, a retained backup and a restart to activate the new path.
- Warn before opening browser-extension or app-specific companion links when the required host application is not detected.
- By default, review a restart-risk warning before each WinGet update and choose to continue, skip that application or cancel the queue. An optional saved consent setting skips per-app prompts after you approve an update batch.
- Cancel active WinGet install/update/repair/rollback commands. This stops the WinGet process tree on a best-effort basis; cancelling during an installer can leave partial changes and does not guarantee rollback.
- Store the previous detected version on successful updates and attempt to restore the most recently recorded prior version if that manifest version remains in the configured WinGet source.
- Select Dark, Light or Midnight/OLED themes; scale the whole interface; change text size and navigation density; choose English, Greek or Spanish core-interface labels. Appearance changes are staged until Save changes is selected; leaving Settings with pending changes prompts to save, discard or stay.
- Check the fixed official GitHub repository for published beta and stable releases, including prereleases; no editable repository URL is exposed.
- Explore per-app companion recommendations with checkboxes on every catalog card; add selected desktop apps to the plan or open selected integrations and extension-store pages.
- Explore gaming/modding utilities, ebook readers, music tools, streaming/media-server apps, codecs, filters and optional Windows runtimes.
- Run an OpenCrate Health Check, repair source dependencies or uninstall OpenCrate with an optional preferences-only keep setting.
- Load app icons from HTTPS publisher favicons where available, with multiple icon-path fallbacks and a letter fallback.

## Windows Tune-up safety notes

Tune-up options are opt-in and are not applied during installation. Registry preferences are scoped to the current Windows user and store the previous values so they can be undone from OpenCrate. Some Windows policy preferences vary by edition/build and may be ignored by unsupported editions. Optional inbox-app removals use `Remove-AppxPackage` for the current user only; OpenCrate cannot automatically restore removed Store apps, so use Microsoft Store to reinstall one if needed. Core components such as Microsoft Store, Windows Security, Edge, Calculator, Photos and system services are intentionally not offered as removal targets.

## Important update and reboot limitations

OpenCrate runs WinGet installers in interactive mode and does **not** pass WinGet's `--allow-reboot` option. WinGet documents that option as permitting a reboot when applicable. This reduces the chance of an unattended restart, but it is not a universal reboot blocker: individual vendor installers can have their own behavior. OpenCrate cannot reliably detect or intercept every installer-triggered restart in advance. Save work before applying updates. In Settings, you may save restart-risk consent to skip per-app prompts; after enabling it, approving an update batch starts the selected updates without another Yes/No prompt for each app.

Version rollback is best-effort, not a guaranteed system restore. OpenCrate records the previous version it can read from WinGet. It verifies that WinGet still exposes the old version, then attempts a forced version-specific install. Some apps do not publish old installers, do not support downgrade, or migrate their user data irreversibly. Keep independent backups for important data.

## OpenCrate self-update status

The Settings page checks the fixed public repository `https://github.com/Vasilakious/OpenCrate` using GitHub's published releases API. The checker includes prereleases and compares semantic versions, so beta releases can be detected. When an update exists, OpenCrate opens the release page for review and manual installer download; it does not silently replace its own binaries. GitHub currently shows the repository as empty, so the source must be committed and a release published before the checker can find updates.

## Requirements

**End users:** Windows 10 or Windows 11 (64-bit). The published EXE/MSI installers include the Electron runtime; Node.js and npm are not required. Microsoft App Installer / WinGet is required for catalog installations and supported package updates, but the OpenCrate interface can still open without WinGet. Network access is required for online package sources and update checks.

**Developers building from source:** Windows 10/11, Node.js 22 or newer, npm, and network access to the npm registry and official Electron runtime distribution.

## Install as an end user

Use a published Windows installer from the GitHub Releases page. The `.exe` is a one-click, per-user NSIS installer that creates desktop and Start Menu shortcuts. The `.msi` is an alternative Windows Installer package for users or organizations that specifically need MSI. End users do not need Node.js, npm, or the source ZIP when using these installers.

## Run from source / build installers

Maintainers can use Windows with Node.js 22 or newer:

1. Extract the source ZIP to a writable folder.
2. Run `INSTALL-DEPENDENCIES.bat` to install the development dependencies and official Electron runtime.
3. Run `START-OPENCRATE.bat` to launch from source.
4. Run `BUILD-WINDOWS-INSTALLERS.bat` or `npm run dist:win` to create both EXE and MSI installers in `dist`.

A GitHub Actions workflow in `.github/workflows/windows-release.yml` builds both installer formats on a Windows runner and attaches them to a pushed `v*` tag. Tags containing a hyphen are published as prereleases; a version-specific tag such as `v1.2.5` is published as a stable release. See `RELEASE-GUIDE.md` for the initial GitHub publishing steps and Windows release test checklist.

## Local data

User preferences, install groups, Windows tune-up backups and update version history are stored in Electron's per-user `userData` directory (`opencrate-data.json`). The schema upgrades automatically and preserves prior history when it can read the existing file.

## Security notes

- The renderer uses context isolation and no Node integration.
- Install package IDs must be present in the local catalog or a WinGet inventory seen during the current run / installation history.
- External links are restricted to HTTPS.
- Windows tune-up actions are explicit, and reversible registry settings save their prior values.
- Do not use third-party package managers or installer scripts without reviewing their sources.

## Validation

This source release receives JavaScript syntax, catalog, HTML ID-reference, package JSON, and archive-integrity checks. Actual WinGet installs, repairs, rollbacks, registry operations and Windows startup integration must still be verified on a Windows machine before public distribution.


### Install progress (0.3.1)
The installation drawer shows how many selected applications have been processed. Pause is cooperative: the current package installer is allowed to finish, then the queue waits for Continue. Cancel remains available immediately.

### Update confirmation preference (0.3.2)
Settings includes an optional **Accept update restart risk and skip per-app prompts** switch. It is off by default. When enabled, OpenCrate still asks you to approve an update batch, but does not pause for a separate Yes/No decision for each app. Directly requested single-app updates also proceed without an extra confirmation. Repairs and other non-update actions keep their own confirmations. A publisher installer can still request or trigger a restart; OpenCrate cannot reliably intercept every vendor-specific restart.


### Update queue progress and telemetry (0.3.3)
The output drawer counts processed apps for Update all and update-history queues as well as install queues. Skipped, successful and failed updates each advance the app-count bar; an item not reached after cancellation does not. Network and disk throughput metrics were removed because they were unreliable across Windows configurations.


## Companion discovery (0.4.0)

Every catalog card includes an expandable **Explore companion picks** panel. Select companion desktop apps to add them to the installation plan, or select browser extensions, Stremio add-ons and official service links to open the relevant store/app page. Browser extension pages are opened in the browser represented by the card where that browser can be found on the PC. The browser itself still asks you to approve installation and permissions. Stremio add-ons use a restricted allow-list of official manifests and open Stremio's own confirmation prompt.

Companion suggestions are curated workflow ideas, not usage analytics or measured popularity claims. Manual publisher links are not silently downloaded by OpenCrate.

OpenCrate does not bundle cracks, repacks, unauthorized content indexes, stream-source add-ons for paid anime/sports/TV, modified Spotify clients, ad-removal patches or DRM/payment bypasses. Stremio and neutral download clients should be used only with sources and files you are authorized to access.


### Expanded gaming and modding catalog

The gaming category covers storefronts and unified libraries, Minecraft instance/modpack launchers, game-specific mod managers, mod loaders, curated modlist installers, emulator front ends, overlays, RGB/device utilities and FPS/frametime analysis. New entries include Wabbajack, ATLauncher, Stardrop, CapFrameX, OpenRGB and RivaTuner Statistics Server. Game compatibility and mod-loader versions differ; use each project’s own documentation.


## Prior maintenance and compatibility notes

- Installation options now close while the final confirmation prompt is shown; cancelling returns the user to their prior selections.
- Installed Apps supports confirmed WinGet uninstall for package IDs and safely identified registry uninstallers for other apps; unsupported registry commands open Windows Settings. Matching OpenCrate history entries are updated after WinGet uninstall.
- Network and disk throughput metrics were removed; app-count progress remains.
- The welcome guide now positions itself beside or above/below its target and uses a green spotlight highlight.

Settings includes a Health Check, Dependency Repair and Uninstall workflow. The uninstall routine removes only OpenCrate's dedicated per-user data folder and can remove an identified OpenCrate program folder after shutdown. The folder is only removed when the path passes an ownership/name check; if it was renamed or cannot be verified, use data-only cleanup and remove the source/program folder manually. Only remove a folder dedicated to OpenCrate—your own files placed inside it will also be deleted. It does not uninstall third-party apps or remove custom app install destinations. Windows tune-up changes are not automatically rolled back during uninstall; use their Undo controls first to restore saved registry values. Inbox apps removed through Windows tune-up must be reinstalled separately. The optional keep-settings choice preserves only saved preferences and links for the next extraction; Windows auto-start is disabled because the old executable path is removed. A final Windows message box reports whether cleanup completed or a locked folder needs manual attention.

The health check verifies runtime files and package metadata against `src/integrity.json`; in source mode it also hashes the launchers, dependency-repair scripts and app icon assets. It parses source JavaScript, validates catalog URLs/categories/recommendations and required interface IDs, checks the local data path, and checks WinGet/Electron availability. It can back up and recreate a corrupted OpenCrate settings store. A checksum mismatch is reported rather than overwritten; download and extract a fresh ZIP. Use `REPAIR-OPENCRATE.bat` for dependency/runtime repair. The local SHA-256 manifest detects accidental file corruption; it is not a signed security attestation.

OpenCrate checks catalog package visibility in WinGet before installing and checks publisher pages when opening them. It retries selected HEAD-blocked responses with a minimal GET request. Some sites block automated probes or rate-limit requests, so an unreachable warning is not proof that a publisher has permanently shut down; the user can still choose to open the page. If a package is unavailable or an install/update fails, OpenCrate offers the publisher page as a manual fallback.

Application icons are loaded from HTTPS publisher-hosted favicon/logo conventions (`/favicon.ico`, `/favicon.png`, `/favicon.svg` and `/apple-touch-icon.png`) where available. Some sites do not expose a usable icon, in which case the original letter fallback remains; GitHub-hosted projects may show GitHub's favicon rather than a distinct project logo.

Important media note: MKV is a container, not an audio codec. VLC bundles its own media decoders, so AC3Filter is not a VLC prerequisite. LAV Filters are offered as an optional DirectShow dependency for compatible players.


### Books, codecs and advanced customization

The Books category includes desktop readers and legal/public-domain/library discovery services. Z-Library is intentionally not linked because it is identified by U.S. authorities as an ebook piracy site. The media guide explains that MKV is a container, VLC normally needs no extra codec filter, and AC3Filter is legacy software. LAV Filters are optional for compatible DirectShow players. Vencord is listed only as an advanced community modification; Discord client modifications conflict with Discord's Terms of Service and may cause account or compatibility issues.


## Windows beta installer

The release pipeline builds two Windows x64 installers: an interactive NSIS `.exe` installer for typical home users and a Windows Installer `.msi` package. Both create Start Menu and desktop shortcuts and install per-user by default. The installer artifacts are created by GitHub Actions when a `v*` tag is pushed to the configured repository.

For maintainers, run `BUILD-WINDOWS-INSTALLERS.bat` on Windows with Node.js 22 or newer to build the installers locally. The generated files are written to `dist`. End users should use the published EXE or MSI and do not need Node.js or npm.

The in-app release checker is fixed to `https://github.com/Vasilakious/OpenCrate` and checks published releases, including prereleases. It opens the GitHub release page for download; it does not silently replace the running application. The Community Discord invite is fixed to `https://discord.gg/N3aQmxWYVr`.


## Release build status and signing

The v1.2.5 source includes a Windows GitHub Actions release workflow. Pushing a version tag such as `v1.2.5` after the source has been committed to the configured public repository triggers a Windows runner to produce and publish the NSIS EXE and MSI installers. The GitHub repository currently needs the project files and a published release before the in-app checker can report updates.

The initial beta installers are not code-signed because no publisher signing certificate is configured in this project. Windows SmartScreen or endpoint security may show an unknown-publisher warning. For a public production release, configure an Authenticode signing certificate in the build environment and sign the installer artifacts before distribution.


### Build Windows installers (1.2.5)

Run `BUILD-WINDOWS-INSTALLERS.bat`. It builds the per-user NSIS EXE and MSI separately. The `electron-winstaller@5.4.0` install script is narrowly approved in `package.json`; this avoids npm's install-script review warning without allowing scripts from all dependencies.

### OpenCrate 1.2.0 notes
- Adds 30 browser plugins in their own category and 12 daily-use Windows apps; browser add-ons open their publisher/store page for user review and never enter the desktop install queue.
- Adds Installed Apps → Companion picks for detected catalogue apps only. Completed install queues clear automatically; a cancelled queue keeps only unfinished items.
- Installed Apps combines WinGet package matches with the Windows uninstall registry. WinGet package IDs expose update/repair/uninstall actions; registry-only apps expose a verified MSI/EXE uninstall action when safe, otherwise a Windows Settings shortcut.
- Local data can be moved from Settings. OpenCrate copies and verifies persistent user data, retains the original folder as a backup and restarts to activate the new location.
- Existing third-party applications should not be moved by dragging their folders; use their own relocation feature or reinstall them to a new location.
- WinGet downloads that stop producing output during the download phase are stopped after the inactivity threshold and can be retried from the publisher's official page.


## v1.1.2 — reliability and local-data improvements

- Verifies qBittorrent 5.3.1 using the pinned WinGet manifest SHA-256, the detached signature SHA-256 and a valid PGP signature from the current official signing-key fingerprint before launch.
- Checks current installer URLs before WinGet install/update and stops on definitive 404/410/server errors. HEAD-blocked and timed-out checks are logged as inconclusive.
- Applies a shared download-phase inactivity watchdog to WinGet installs, updates and rollbacks.
- Audits SourceForge-backed packages (including WinSCP and CrystalDiskInfo) and distinguishes actual installer hosts from publisher homepages.
- Repairs Installed Apps inventory parsing and supplements WinGet package results with Windows uninstall-registry entries; registry-only apps use a verified uninstaller or Windows Settings fallback.
- Adds a verified local-data relocation flow in Settings. It copies persistent OpenCrate data, checks copied files with SHA-256, keeps the old folder as a backup and restarts to activate the new path.
- Warns before opening companion extension/integration links when the host browser or app is not detected.
- Combines Installed Apps and Installation History in one workspace with internal tabs.
- See `PACKAGE-DOWNLOAD-RELIABILITY.md` for the current installer-source risk audit and its runtime-detection limits.


## Existing application move-location support

OpenCrate intentionally does not expose a generic “Change location” action for already-installed desktop applications. Windows uninstall registry records, services, shortcuts, scheduled tasks, update mechanisms and vendor-specific configuration can all depend on the original path. Moving a parent directory alone is not a safe general solution. Use Windows Settings for Store apps that expose Move, or the application publisher’s documented relocation/reinstall process. OpenCrate records requested install destinations for future installs but does not claim that every vendor installer honors them.
