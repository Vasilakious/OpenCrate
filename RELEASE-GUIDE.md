# Publishing OpenCrate 1.2.5

This project is configured to build Windows x64 installers on GitHub Actions. The source ZIP does not contain prebuilt EXE/MSI binaries; the Windows release workflow creates those artifacts on a Windows runner. The local build script compiles the EXE and MSI as separate explicit targets using the pinned electron-builder 26.18.1 toolchain.

## 1. Publish the source repository

The configured remote is:

`https://github.com/Vasilakious/OpenCrate.git`

From the extracted project folder, initialize Git only if this folder is not already a repository, then commit the project and push it to the `main` branch. For a new local repository, the commands are:

```powershell
git init
git branch -M main
git add .
git commit -m "OpenCrate 1.2.5"
git remote add origin https://github.com/Vasilakious/OpenCrate.git
git push -u origin main
```

If `origin` already exists, do not add it again; check it with `git remote -v` and push to the configured origin.

## 2. Trigger the 1.2.5 release

After the source is on GitHub, run:

```powershell
git tag v1.2.5
git push origin v1.2.5
```

The workflow at `.github/workflows/windows-release.yml` runs on the tag. It installs Node.js and the project dependencies on a Windows runner, builds the NSIS EXE and MSI in separate target-specific steps, and attaches `OpenCrate-1.2.5-x64.exe` and `OpenCrate-1.2.5-x64.msi` to the GitHub stable release. You can also run the workflow manually from the GitHub Actions tab; a manual run stores the installers as an Actions artifact instead of publishing a release.

## 3. Review before sharing publicly

- Check the Windows Actions log and download both installer artifacts.
- Test the EXE install, Start Menu/desktop shortcuts, first launch, update check, repair check and both uninstall paths on a clean Windows 10/11 x64 machine.
- Test MSI install, upgrade and uninstall separately. Keep the `msi.upgradeCode` in `package.json` unchanged after the first published MSI; changing it makes Windows Installer treat later versions as a different product.
- Check that GitHub Releases contains the expected `v1.2.5` stable tag and installer files. OpenCrate's Check for Updates button reads published releases from this repository.
- Verify publisher information and consider code signing before broad public distribution. These build settings do not include a signing certificate, so Windows may show an unknown-publisher / SmartScreen warning.

The update checker opens the release page for review and manual installation. It does not silently replace the running program.


## Local Windows build troubleshooting

- Run `BUILD-WINDOWS-INSTALLERS.bat` from the extracted `OpenCrate` folder. It now builds `nsis` and `msi` separately and explicitly targets x64.
- `electron-builder` is pinned to `26.18.1` to avoid drifting between compatible-range releases.
- The unsupported `win.publisherName` entry has been removed. No code-signing certificate is configured for this beta, so no publisher name is needed for signing.
- The npm install-script approval is narrowly pinned to `electron-winstaller@5.4.0`; no blanket approval of dependency scripts is enabled.
- If it still fails, run `npm ls electron-builder app-builder-lib` and share the complete output, along with the first error above `BUILD FAILED`.


## 1.1.0 baseline user-experience checks

- On first launch with no saved `welcomeGuideCompleted` preference, verify the six-step guide appears only after initialization.
- Skip on steps 1, 3 and 6 in separate test profiles; confirm it does not appear again after restarting.
- Finish the guide, then use Settings → Help & Guidance → Watch guide once; confirm it plays once and does not re-enable automatic startup.
- Change the interface scale and verify the app does not zoom until Save changes. Navigate away with pending changes and test Save & leave, Leave without saving and Stay here.
- Scroll through Explore Tools and verify only the central workspace scrollbar moves; the sidebar and install-plan panel remain fixed. Repeat in Installed apps, History, Windows tune-up, Library, Guides, Settings and About.
- Confirm the companion-pick call to action is visually prominent on both dark and light themes and remains keyboard-accessible.


## 1.1.1 regression checks

- Verify the installation-destination dialog disappears when the confirmation prompt opens and returns if that prompt is cancelled.
- Scan Installed Apps and uninstall a disposable test package; confirm the inventory refreshes and the corresponding OpenCrate history status changes to `uninstalled`.
- Confirm no network or disk metric labels or PowerShell sampling handler remain.
- Replay the welcome tour at 100% and at other interface scales; confirm the spotlight stays around the target and the guide card is positioned beside it or in the nearest available space.


## 1.1.2 reliability and data-location checks

- Test qBittorrent on a network with normal throughput and in a throttled/offline test environment. Confirm the log identifies SourceForge when the WinGet manifest exposes it, and that an inactive `Downloading [URL]` phase is stopped after eight minutes with a publisher-page retry option. Confirm active progress resets the inactivity timer.
- Repeat the download-stall test with another WinGet package; the watchdog is shared by all install/update package actions.
- Scan Installed Apps on a Windows machine with both WinGet-managed and manually installed software. Confirm registry-only programs appear with a safe registered uninstall action when possible (otherwise a Windows Settings shortcut), while WinGet-matched programs retain update/repair/uninstall actions.
- Move local data to a new empty folder on another drive. Confirm file verification passes, OpenCrate restarts, settings/history remain, the new path is displayed and the old folder remains as backup. Test an unavailable destination drive and confirm OpenCrate falls back safely.
- Test uninstall after moving data: both remove-data and keep-preferences choices must operate on the custom data folder, and keep-preferences must retain the custom location pointer.
- Select browser extensions or Stremio add-ons when the host app is absent; confirm the warning appears and Cancel prevents opening the selected links.
- Confirm Installed Apps and Installation History are reachable from the same navigation item and both internal tabs render.

- Verify the qBittorrent 5.3.1 path against the current WinGet manifest URL/hash: successful download should display byte/percentage progress, SHA-256 verification, then the interactive Nullsoft setup. Test a hash mismatch and a SourceForge redirect to ensure no unverified installer launches.
- Test qBittorrent update from a previous version and confirm the direct verified route is used for 5.3.1; later versions must use the normal WinGet path until their manifest hash is reviewed.

- Test installer URL preflight with a reachable URL, a redirect, a definitive 404/410, a 5xx response and a HEAD-blocked 405. Confirm 404/410/5xx stop the install/update with a publisher recovery path, while 403/405/429/501 and network timeouts are logged as inconclusive and WinGet is allowed to proceed.
- Verify the current SourceForge-backed WinSCP and CrystalDiskInfo entries use the generic watchdog; verify 7-Zip 25.01's current manifest uses 7-zip.org and MPC-BE's actual installer URL uses GitHub Releases rather than inferring from its SourceForge homepage.
- Verify HWiNFO's current installer URL is checked before install/update; a stale HTTP 404 must be surfaced before WinGet begins downloading.

- Test registry-only uninstall with a normal MSI product code, a publisher uninstaller inside its InstallLocation, a missing executable, a script-host command and a `NoRemove` entry. Only the first two should launch directly; unsafe/unavailable entries should offer Windows Settings. Confirm cancellation and MSI reboot-required exit codes are handled.

- Confirm `winget show --architecture x64` falls back to an unfiltered manifest for x86-only packages such as WinSCP, rather than incorrectly marking them unavailable.


## 1.1.3 validation notes

Verify the installed-app scan on Windows, test group uninstall with at least two WinGet packages and cancellation, and review both antivirus publisher-download flows. Group uninstall is limited to WinGet-backed history entries; manually downloaded software must be removed with its own publisher uninstaller.


## 1.1.4 Windows tune-up and guide-layout regression checks

- Test every new reversible setting on a Windows 10/11 test account. Confirm applying records the prior registry value and Undo restores the exact prior state, including deleting a value that did not exist before.
- Verify Spotlight-related options are scoped to HKCU and do not disable Windows Update, Defender, Firewall or core services. Verify descriptions accurately state what may be hidden.
- Test each AppX removal with the package installed, absent, and after sign-out/sign-in. Confirm only the current user is targeted and the UI never claims the app can be automatically restored.
- Replay all six tour steps at 85%, 100%, 110%, 125% and 135% interface scale, plus a short/tall window. Confirm the spotlight encloses its target, the guide remains entirely inside the viewport and wide targets use centered dialog placement. Repeat after resizing and scrolling.
- Confirm Local Data path displays on its own padded line, with a clear vertical gap before the status sentence, under dark/light/midnight themes and long custom paths.
- Confirm DOAB, OpenStax and Europeana appear in Free & Open Library search and open their official HTTPS sites. Confirm no Z-Library URL, mirror or client is added.
- Test Copilot, new Outlook and 3D Viewer removal with packages present and absent; confirm only the current user is targeted and no automatic restore is promised.



## 1.2.5 Windows reliability regression checks

- Verify Widgets taskbar registry denial opens Windows Taskbar Settings and reports a manual action without showing a PowerShell stack trace; confirm no applied state is recorded and Windows protection is not bypassed.
- Exercise the new folder-first grouping workflow with apps split across multiple parent directories. Test exclusive assignment, missing assignment blocking, empty-folder blocking, default folder naming past GroupZ, folder-name conflicts, folder renaming and removal that retains the directory.
- Test a grouped install with at least one package known to honor `--location`, then confirm the actual installed files are under the requested folder. Repeat with an installer known to ignore the request and verify the UI's limitation note is accurate.
- Open WinRAR's publisher download, interface themes, theme-authoring and official extras links. Confirm the trialware notice is visible and the entry is not sent to WinGet.
- Replay the welcome guide at small and large window sizes and non-100% interface zoom; confirm no horizontal scrollbar and all text/buttons remain reachable.

## 1.2.0 Windows reliability regression checks

- Run Windows Tune-up with PowerShell progress output enabled on the host. Confirm the app log contains concise action results and no `#< CLIXML` blocks.
- Before applying a reversible action, confirm OpenCrate persists a backup to its data store. Force a write failure on a disposable test profile and confirm the backup remains available through **Restore saved values**.
- Apply and Undo several reversible actions; compare value data and registry value kind before/after. Confirm a value that did not previously exist is deleted again on Undo.
- On a Windows build that denies writes to `TaskbarDa`, confirm OpenCrate does not attempt a registry-security bypass and opens `ms-settings:taskbar` with a clear manual-action message.
- Test Installed Apps with a current WinGet client and with an older client that rejects `--include-unknown` or `--disable-interactivity`; confirm the progressively simpler compatibility retries return inventory. Also test a corrupt/missing WinGet source and verify the registry fallback still returns installed apps.
- Confirm the app reports HRESULT `0x8A150002` as WinGet invalid command-line arguments rather than presenting only its large decimal value.


## 1.2.0 release regression checks

- Verify the qBittorrent 5.3.1 direct-download path rejects an incorrect installer SHA-256, signature SHA-256, signing-key fingerprint and invalid PGP signature before the installer is launched.
- Confirm the Browser plugins category is distinct from desktop apps and its cards never expose an Add to plan action.
- Scan installed software and confirm Companion picks lists only catalog apps matched to the detected inventory.
- Complete a mixed WinGet/manual install queue and confirm it clears. Cancel midway and confirm only unprocessed queue entries remain.
- Verify OpenCrate health check passes catalog, HTML wiring, package metadata and SHA-256 integrity checks.


## 1.2.5 emulator, VR and whole-card interaction checks

- Confirm category filters show Emulators & Android and VR & Mixed Reality, with RetroArch, Dolphin, PCSX2 and PPSSPP grouped with the new emulator entries. Verify Eden opens the upstream Switch 1 project releases and clearly identifies experimental Windows portable ZIP packages; confirm xemu and Xenia are labelled original Xbox and Xbox 360, not Xbox One/Series.
- Confirm all new emulator, Android and VR catalogue cards open their official HTTPS publisher/project pages from Add to plan during the publisher-download step. No entry should invent a WinGet package ID. Check that GameLoop is described as game-catalogue focused, Google Play Games as curated, NoxPlayer warns about optional installer offers, and Android Studio is identified as developer/testing software.
- Confirm full app-card clicks add/remove the app; Add to plan, publisher-page, browser-plugin and companion-pick controls keep their own actions. Selecting text in a card must not trigger its card action.
- Confirm Free & Open Library cards open their source from the card body and button, but allow text selection.
- Confirm Settings cards with switches toggle on description-area clicks, native switch clicks work once, and appearance/select controls do not toggle unrelated settings.
- Confirm Windows Tune-up labels and card whitespace select the checkbox, Undo buttons do not change selection, and the icon is a tools symbol rather than a star or gear.
- Verify Meta Quest Link, SideQuest, Virtual Desktop Streamer, ALVR and Meta VR Developer Hub instructions distinguish PC apps from headset-side installs/purchases.


## 1.2.5 regression checks

- Installed scan: verify WinGet table parsing for Name/Id/Version/Available/Source columns, including names containing spaces and version values containing punctuation.
- Installation history: search groups/apps; delete one group and confirm installed applications remain installed.
- Grouped installs: install two packages in one group and confirm each receives its own child destination directory.
- Installed software search: filter by application name, publisher and package ID.
- Card hover: verify consistent hover highlight and text selection across library, tune-up and settings cards.
- Package recovery: install two versions side by side; verify exact-version uninstall uses `--version`, the explicit all-versions choice uses `--all-versions`, residual entries are rescanned/cleaned and user cancellation stops further uninstallers.
- Repair recovery: remove a recorded app directory, make the normal repair fail and verify OpenCrate re-downloads the same available version with `install --force --version`; ensure a multi-version repair never receives an ambiguous saved install path.
- Windows-only end-to-end validation remains required for WinGet, publisher repair/reinstall behavior and vendor installer destination support.

## 1.5.5 built-in updater: release requirements

OpenCrate 1.5.5 and later install their own updates. For that to work, each release must meet four conditions:

1. **Tag:** the release is tagged `vX.Y.Z`. Tags containing `-` (for example `v1.6.0-beta.1`) are published as prereleases, and only users who opt into beta releases are offered them.
2. **Installer names:** the installers keep the electron-builder names `OpenCrate-X.Y.Z-x64.exe` and `OpenCrate-X.Y.Z-x64.msi`. The updater picks the .exe for NSIS installs and the .msi for MSI installs.
3. **Fingerprints:** the workflow uploads `SHA256SUMS.txt`. The updater first uses the SHA-256 digest GitHub reports for each asset and falls back to this file. If neither is available, it refuses to install automatically.
4. **No edits after publishing:** don't re-upload or edit installer assets after users may have downloaded them. Publish a new version instead.

Signing the installers with a code-signing certificate is recommended. It removes SmartScreen warnings and adds a second, independent check on top of the SHA-256 verification.

## 1.6.2 signed catalogue: before the first release with catalogue updates

1. Run `npm run catalog:keygen` once on your own PC and back up `~/.opencrate/catalog-signing-key.pem`.
2. Commit `src/catalog-public-key.pem` and `src/integrity.json`, then tag the release as usual.
3. After that, new apps do not need a release: edit the catalogue, run `npm run catalog:publish` and push the `catalog/` folder. See [docs/CATALOG-UPDATES.md](docs/CATALOG-UPDATES.md).
4. Before tagging any release, run `npm run integrity` (the Checks workflow fails when `src/integrity.json` is out of date).

## 1.6.3: ARM builds and Linux repositories

- The release workflow now also builds `OpenCrate-<version>-arm64.exe` (Windows on ARM) and, in the `build-linux-arm64` job on an ARM runner, the `aarch64` AppImage, `arm64.deb` and `aarch64.rpm` with their own `SHA256SUMS-linux-arm64.txt`. Older OpenCrate versions only look for the x64 file names, so these extra files are safe for their updaters.
- After the release build finishes, `.github/workflows/linux-repos.yml` publishes the apt repository, the dnf metadata (GitHub Pages) and the AUR package. Before the first 1.6.3 release, add the `LINUX_REPO_GPG_KEY` secret (and optionally `LINUX_REPO_GPG_PASSPHRASE` and `AUR_SSH_PRIVATE_KEY`) and turn on GitHub Pages for the `gh-pages` branch — see [docs/LINUX-REPOSITORIES.md](docs/LINUX-REPOSITORIES.md).
- Release check: `opencrate version`, `opencrate search vlc` and `opencrate apply <file> --dry-run` from a terminal (Windows: after **Settings → Command line**), and a collection link (`opencrate://…`) opens OpenCrate with the collection.
