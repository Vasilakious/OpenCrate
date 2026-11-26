## 1.2.5 package version and repair recovery checks

- Install two side-by-side WinGet versions of a package. Confirm the individual Uninstall action offers exact-version selection and passes `--version`; confirm the red all-versions choice passes `--all-versions` only after explicit selection.
- Test a WinGet client where `--all-versions` leaves a side-by-side entry behind (including a package whose versions share one uninstaller). Confirm OpenCrate rescans, attempts exact-version cleanup for remaining records and reports any residual versions without marking the package fully uninstalled. Cancel one publisher uninstaller and confirm OpenCrate stops without launching the next one.
- Uninstall one version while another remains. Confirm Installed Apps and history do not claim the whole package was removed. After the final version disappears, confirm all matching installed history entries are marked uninstalled.
- Install a package through OpenCrate and verify the history record stores the detected installed version. Confirm a legacy history record with no version is not incorrectly marked removed when a different version remains.
- Delete a recorded per-app install directory while preserving its WinGet/registry entry. Force publisher Repair to fail and verify OpenCrate checks the exact version, runs `winget install --force --version <same-version>`, recreates the recorded folder only when the version mapping is unique, and restores the registered uninstaller where the publisher's installer supports it.
- Verify repair never substitutes latest when the prior version is unavailable, never reuses a single recorded folder for several side-by-side versions, the renderer does not pass an ambiguous saved folder, and recovery rejects a path inside the Windows directory or at a drive root.
- Verify qBittorrent 5.3.1 fallback repair still verifies SHA-256 and the detached PGP signature before the installer is launched.


# OpenCrate 1.2.3 Windows reliability test notes

## Changes covered

- Widgets taskbar denial returns a user-facing manual Settings action with no raw PowerShell exception, does not save an applied registry state and does not attempt to bypass ACL/UCPD protections.
- Grouped install: create GroupA under a chosen parent, assign only selected unassigned apps, add GroupB under a second parent, verify exclusivity and that already assigned apps disappear from later groups; test GroupZ → GroupAA naming, existing-name collision handling, rename, empty-group validation, missing-app validation and remove-group behavior (folder remains on disk).
- Confirm each WinGet install receives the exact `--location` path of its assigned group; verify manual publisher downloads are called out as not supporting managed paths and app installers may ignore location requests.
- WinRAR appears as a manual RARLAB download entry; its themes, theme-authoring, extras and language links open the official RARLAB pages. No unverified package ID is executed.
- Uninstall group remains red on hover/focus. Walkthrough dialog is content-height sized, wraps its controls and has no horizontal scrollbar at supported viewport widths and interface scales.

- qBittorrent 5.3.1 pinned installer SHA-256, detached signature SHA-256, official public-key fingerprint and OpenPGP verification gate.
- Separate 30-entry Browser plugins category, with manual publisher-link actions outside the desktop install plan.
- Installed-app Companion picks filtered by catalog ID, WinGet package ID or exact normalized app name from the Windows inventory.
- Install plan is locked while the confirmation or package operation is active, preventing newly selected apps from being lost when the completed batch clears. The queue clears after completion; cancelled queues retain only items not yet processed.

- PowerShell progress/verbose output suppression, UTF-8 output encoding and independent stdout/stderr capture.
- Marker-framed JSON output for PowerShell inventory and registry backup data, including empty and single-record inventories.
- Two-phase registry backup then apply; exact registry kind retained for Undo.
- Recovery button is available when a backup was saved even if apply did not finish.
- Widgets (`TaskbarDa`) access-denied fallback to `ms-settings:taskbar`; no ACL or UCPD bypass.
- WinGet invalid-arguments HRESULT `0x8A150002` compatibility retries without `--include-unknown` and `--disable-interactivity`, with a final plain `winget list` fallback.

## Environment limitation

The Windows-specific directory creation, WinGet `--location` behavior, PowerShell Settings handoff and EXE/MSI layout still require a Windows runtime test. Folder groups pass static code/logic checks in this source build; the package installer may ignore a custom location request.


This source build was validated in a non-Windows environment. JavaScript syntax, JSON structure, catalog validation, marker parsing simulations, HRESULT decoding and ZIP integrity are checked here. A qBittorrent signature end-to-end test requires downloading the current signed installer, detached signature and official public key; the runtime verifier is fail-closed. A live Windows test is still required for the PowerShell registry provider/API, AppX, WinGet compatibility retry, Widgets Settings handoff and EXE/MSI packaging.
