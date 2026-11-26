# OpenCrate 1.2.5 — Quick start

## First launch in 1.2.5

A short six-step welcome guide appears the first time OpenCrate starts. Choose **Skip guide** at any time or complete the guide to prevent it appearing on future launches. Replay it once from Settings → Help & Guidance.

## Requirements

For end users, Windows 10 or Windows 11 (64-bit) is required. The published installer includes the application runtime; Node.js and npm are not needed. WinGet / Microsoft App Installer is used for supported package installation and update features and is included with supported Windows versions, but may need updating from Microsoft Store.

For developers running from source, install Node.js 22 or newer and npm.

WinRAR is available as a publisher download. It is trialware: RARLAB requires a licence after the 40-day trial. The WinRAR companion panel links to official toolbar themes, the theme-creation guide, language files and RARLAB utilities.

Explore tools includes a separate **Browser plugins** category for curated extensions. These open the publisher or official store page for you to review and install; they do not enter the Windows app-install queue. Installed Apps also has a **Companion picks** tab, which lists suggestions only for catalogue apps detected in your installed-software scan.

## Emulation, Android and VR tools

Explore Tools now has separate **Emulators & Android** and **VR & Mixed Reality** categories. Emulator entries open the official project download pages; OpenCrate does not distribute console BIOS, firmware, keys or game files. Android game platforms differ: Google Play Games on PC and GameLoop focus on supported game catalogues, while BlueStacks, LDPlayer, MuMuPlayer, MEmu Play and NoxPlayer provide broader Android environments. Eden adds an experimental Nintendo Switch 1 option; xemu and Xenia cover the original Xbox and Xbox 360, respectively. Android Studio includes a separate developer-focused virtual device emulator. VR desktop apps such as SideQuest, Meta Quest Link, Virtual Desktop Streamer and ALVR have headset-specific setup requirements. Some VR titles/utilities are paid separately through Steam or the headset store.

App cards add or remove items when clicked anywhere outside their buttons or companion-pick area. Browser plugin cards and Free & Open Library cards open their official source pages. You can still select and copy text; settings switch cards also respond when clicking their descriptive text.

## Install OpenCrate

1. Download the `OpenCrate-1.2.5-x64.exe` from the GitHub Releases page.
2. Double-click the EXE. The one-click installer installs OpenCrate for the current Windows user and adds Start Menu and desktop shortcuts.
3. Alternatively, use the `.msi` package when Windows Installer is preferred.
4. Launch OpenCrate from the desktop or Start Menu.

The current GitHub repository must first contain the source and at least one published release before the release downloads can appear there.

## Run from source

1. Extract the source ZIP to a writable folder.
2. Double-click `INSTALL-DEPENDENCIES.bat` and let it finish.
3. Double-click `START-OPENCRATE.bat`.

## Appearance choices

- Themes: Dark (original), Light, Midnight/OLED.
- Interface scale: 85%–135%.
- Text size: Small, Default, Large.
- Navigation density: Compact, Comfortable, Spacious.
- Core interface labels: English, Greek, Spanish. Catalog descriptions and publisher content may still be English.


## Windows Tune-up
Open **Windows tune-up** to review optional per-user Windows preferences and inbox-app removals. If Windows protects the Widgets taskbar registry setting, OpenCrate opens Taskbar Settings and asks you to switch Widgets off there; it does not bypass Windows protection. Registry preferences keep a backup of the previous value and can be undone in OpenCrate. App removals affect only the current Windows user and are not automatically reversible; reinstall Store apps from Microsoft Store if you need one again. Avoid removing apps or changing settings you rely on.

## Updates and restart warnings

By default, OpenCrate asks before each package update and lets you skip the current app or cancel the queue. To avoid repeated Yes/No prompts, open Settings and enable **Accept update restart risk and skip per-app prompts**. OpenCrate will still ask once before starting an update batch, then process the approved apps without per-app prompts. This setting is off by default. OpenCrate uses WinGet interactive mode and does not pass `--allow-reboot`, but **cannot guarantee that every third-party installer will avoid or block a restart. Save your work before updates.**

## Cancel an installer

Use **Cancel process** in the installation output drawer (or **Cancel queue** in the per-app update prompt). OpenCrate stops the WinGet process tree on a best-effort basis. A cancellation during installation can leave partial changes; check the app before retrying.

## Version rollback

After an update, OpenCrate records the detected old and new versions. If WinGet still provides the previous version and that installer supports downgrade, an action such as **Revert to x.y.z** appears in Installed apps. This is a best-effort reinstall, not a guaranteed rollback or backup. App data may not be backward-compatible.

## Check for OpenCrate releases

In Settings, select **Check for Updates**. OpenCrate checks the fixed `Vasilakious/OpenCrate` repository for beta and stable releases. When a newer version exists, it opens the release page so you can review notes and download the installer. It does not yet install OpenCrate updates automatically. The repository must contain a published release for this check to succeed.

## Build a Windows installer

From PowerShell in the project folder:

```powershell
npm run dist:win
```

The EXE and MSI installers are generated in `dist`. The EXE uses a one-click current-user install; the MSI is an alternate installer. Both are unsigned until a code-signing certificate is configured, so Windows may show an unknown-publisher warning.


## Update progress
During Update all and update-history batches, the progress bar reports how many apps have been processed (including skipped or failed apps). Network and disk throughput metrics are not displayed.


### Companion picks
Open a catalog card's **Explore companion picks** panel. Check desktop apps and choose **Add selected apps** to append them to your install plan. Check extensions, integrations or Stremio add-ons and choose **Open selected links** to continue in the selected browser, Stremio or the provider site. Browser extensions and Stremio add-ons still require confirmation in their own applications. The **Browser plugins** category lists curated add-ons separately from Windows software; OpenCrate opens their publisher pages but does not silently install them. In Installed Apps → **Companion picks**, OpenCrate shows recommendations only for apps matched in the installed-software scan. A completed install batch clears the plan automatically; a cancelled batch keeps only items that were not yet processed.


## Repair or uninstall

Open Settings → Maintenance → Run health check to validate release checksums, the app/catalog data, interface controls and required Windows components. Use Repair dependencies to reopen the bundled repair script if npm/Electron dependencies need reinstalling. For missing or checksum-mismatched project files, extract a fresh release ZIP. Publisher checks can be blocked by a site or CDN; choose Open anyway only when you trust the publisher URL.

To uninstall, open Settings → Maintenance → Uninstall OpenCrate. Choose whether to keep only your preferences for a future redownload and whether to remove the identified program folder. OpenCrate only removes a program folder when its identity checks pass; renamed/custom folders may need manual removal. Only select program-folder removal when it contains no personal files you need. Windows auto-start is disabled. Third-party apps installed from OpenCrate and any custom destinations remain untouched.


## End-user installation (beta)

Download the published `OpenCrate-1.2.5-...-x64.exe` and double-click it. Follow the installer pages; it installs for the current Windows user and creates Start Menu and desktop shortcuts. The `.msi` is an alternative for Windows Installer workflows. Do not extract the source ZIP or install Node.js when using a published installer.

## Saving appearance changes

Theme, interface scale, text size, navigation density and language are drafts until you choose **Save changes**. If you navigate away while changes are pending, OpenCrate asks whether to save and leave, discard and leave, or stay on Settings.


## Help and support

For installation problems, open the OpenCrate Community Discord from the app or visit https://discord.gg/N3aQmxWYVr. Include the exact error message and, when available, `OpenCrate-install.log`. Do not post passwords, license keys, private files or personal information.


## Remove an installed application

Open **Installed Apps**, scan the inventory, then choose **Uninstall** beside a package with a WinGet ID. Review the confirmation and the publisher's interactive uninstaller. Some applications leave preferences or user data behind. Apps that WinGet cannot identify with a package ID do not receive an OpenCrate uninstall action.


## Windows Tune-up and Installed Apps reliability (1.2.5)

Reversible tune-up actions save the old registry values to OpenCrate's data file before making changes. When Windows blocks a setting such as the Widgets taskbar value, OpenCrate opens the Windows Taskbar Settings page instead of trying to bypass the protection. If a tune-up operation reports a partial failure, use the available **Restore saved values** action before trying it again.

Installed Apps uses WinGet plus the Windows uninstall registry. If an older WinGet client rejects an optional argument, OpenCrate retries the inventory command with progressively simpler options. Updating App Installer from Microsoft Store is recommended if the scan continues to fail.
