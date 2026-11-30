# OpenCrate 1.6.4 — Quick Start

Welcome to OpenCrate!

OpenCrate is a software discovery, installation, update and maintenance manager for Windows and Linux. It brings a curated software catalogue, installation planning, installed-app management and practical Windows tools into one desktop application.

## 1. Requirements

For end users:

- Windows 10 or Windows 11 (64-bit), or a 64-bit (x86_64) Linux distribution.
- Windows: WinGet / Microsoft App Installer for supported application installation and update features.
- Linux: Flatpak (OpenCrate can set it up) and polkit for actions that need your password. Most desktop distributions include both.
- An internet connection for downloading applications and checking releases.

The published OpenCrate installer includes the application runtime. Node.js and npm are not required to install or run the published application.

If WinGet is unavailable or outdated, update Microsoft App Installer through the Microsoft Store.

## 2. Install OpenCrate

Visit the official GitHub Releases page:

https://github.com/Vasilakious/OpenCrate/releases/latest

Choose one of the Windows installers:

- **EXE:** Recommended one-click installer for the current Windows user.
- **MSI:** Alternative Windows Installer package.

For version 1.6.4, the expected filenames are:

- `OpenCrate-1.6.4-x64.exe` and `OpenCrate-1.6.4-x64.msi` (most PCs)
- `OpenCrate-1.6.4-arm64.exe` (Windows on ARM, such as Snapdragon laptops)

On Linux, choose one of these instead (for ARM computers such as a Raspberry Pi 4/5, use the `aarch64` / `arm64` files):

- `OpenCrate-1.6.4-x86_64.AppImage`: any distribution. Run `chmod +x OpenCrate-1.6.4-x86_64.AppImage`, then open it.
- `OpenCrate-1.6.4-amd64.deb`: Ubuntu, Debian, Linux Mint, Pop!_OS, Zorin OS. Install with `sudo apt install ./OpenCrate-1.6.4-amd64.deb`.
- `OpenCrate-1.6.4-x86_64.rpm`: Fedora, Nobara, openSUSE. Install with `sudo dnf install ./OpenCrate-1.6.4-x86_64.rpm` (or `sudo zypper install …` on openSUSE).
- Or add the **apt or dnf repository**, or install **opencrate-bin** from the AUR, so system updates also update OpenCrate: see [docs/LINUX-REPOSITORIES.md](docs/LINUX-REPOSITORIES.md).

Compare `sha256sum` of the file with `SHA256SUMS-linux.txt` on the release page.

### Installation steps

1. Download your preferred installer.
2. Double-click the downloaded file.
3. Follow the installer.
4. Launch OpenCrate from the Start Menu or desktop shortcut.

The current installers are not code-signed. Windows may display an unknown-publisher or SmartScreen warning. Only download OpenCrate from the official repository.

You do not need to extract the source ZIP or install Node.js when using a published installer.

### OpenCrate on Linux

The Linux version works like the Windows one, with these differences:

- **Your distribution is detected.** OpenCrate reads `/etc/os-release` and shows only the options that work there. Supported: Ubuntu, Linux Mint, Pop!_OS, Zorin OS, elementary OS, Debian, Fedora, Nobara, Arch Linux, Manjaro, EndeavourOS, CachyOS, Garuda, openSUSE Tumbleweed and Leap, and their derivatives. Image-based systems (Silverblue, Bazzite, SteamOS and others) get Flatpak apps and clean-up only. Other distributions see a "not in the supported list yet" message; Flatpak apps still work.
- **Apps** install as Flatpaks from Flathub for your account (no password), or from your distribution's repositories (password once per batch). The **Linux distributions** category in Explore helps you compare and try distributions.
- **Windows Tune-up becomes Linux tune-up**, with seven tabs: System monitor (live loads, temperatures, processes and specs), Clean up, Optional settings for your distribution, Customize preferences (GNOME, KDE Plasma and Cinnamon), Startup & services (with boot times), Repair & maintenance, and Privacy.
- **Software sources** (Repair & maintenance) lists your third-party repositories and PPAs and flags those that are configured twice, made for another release or no longer answer — a common reason why updates fail. Switching one off is easy to undo.
- Some Windows-only options are hidden: MPO, the Ultimate power plan, custom install folders and moving the data folder. OpenCrate's data lives in `~/.config/OpenCrate`.
- To run from source, use `./start-opencrate.sh`.

## 3. First launch and welcome guide

OpenCrate includes a nine-step welcome guide covering the main parts of the application.

You can launch or replay the guide from **About OpenCrate**.

Take a few minutes to explore the interface before starting an installation.

## 4. Explore the software catalogue

Open **Explore** to browse the available applications.

You can:

- Search the catalogue.
- Filter by several categories simultaneously.
- Review application descriptions, tags and publisher information.
- Explore recommended companion applications.
- Add supported applications to your installation plan.

Some catalogue entries use WinGet for installation. Others open their official publisher or store pages for you to review and continue separately.

### Categories and browser plugins

The catalogue includes software categories covering utilities, productivity, privacy, security, drivers, emulation, Android, VR and more.

The separate **Browser plugins** category contains curated extensions. They do not enter the normal Windows application installation queue.

For most plugins, **Add to browser…** queues the plugin from its official Chrome Web Store listing in Chrome, Brave and other Chromium browsers, and in Microsoft Edge. The next time the browser starts, it asks you whether to turn the plugin on — nothing is enabled without your confirmation. **Undo** in the same window stops offering it. Firefox only installs add-ons from its own site, so for Firefox OpenCrate opens the project page.

OpenCrate does not distribute console BIOS, firmware, encryption keys or game files.

## 5. Installation plans

When you select a supported application, it can be added to your installation plan.

Click an app's icon in the installation list to open its card in focus view and look it over again, without removing it from the list.

Next to the search box, **Sort** orders the catalogue: most popular, Chocolatey downloads, name, publisher or category. The arrow button reverses it. **Filters** narrow the list by price and licence, install method, account requirements and what is already installed; they work together with the categories.

Use the plan to:

1. Collect applications you want to install.
2. Review your selections.
3. Remove individual selections when necessary.
4. Start the installation queue.
5. Follow the output and completion results.

The plan supports multiple applications and can be managed across all four interface layouts.

The Dock, Rail and Gallery layouts also provide alternative ways to view and manage your selections.

The **Remove all** action includes Undo.

During installation, use **Cancel process** in the output drawer when you need to stop an operation. OpenCrate stops the WinGet process tree on a best-effort basis. Cancellation during installation can leave partial changes, so check the application before retrying.

When a completed installation batch finishes, OpenCrate can play a notification chime and show a Windows notification. Both options can be configured in Settings.

## 6. Installed applications

Open **Installed Apps** to scan and manage software detected on your computer.

There are four sections:

### Apps

View detected applications and available management actions.

Supported WinGet packages can offer installation-related actions such as update, repair and uninstall.

Some manually installed applications are detected through the Windows uninstall registry. Their available actions depend on their registered uninstall information.

Each installed app has compact buttons: **▶ Run** starts the app (when OpenCrate finds it in the Start menu), the **arrow** updates it, the **wrench** repairs it and the **trash can** removes it. Hover over a button to see what it does.

#### Apps that are listed but no longer installed

Windows lists programs from their uninstall entries, not from what is on disk. If an app was deleted by hand, or its uninstaller failed half-way, the entry stays behind and Windows reports that it cannot find the uninstaller.

- OpenCrate marks these cards **Broken entry**. **Remove** clears the entry — plus Windows Installer's record of it for MSI programs — after saving every registry key to a `.reg` backup. Program files are not touched; OpenCrate then offers to look for leftovers.
- **Fix broken entries (N)** in the toolbar lists them all so you can choose which to clear. If one is not really broken, choose **Not broken** (or *Not broken?* on its card); it moves to *Marked as not broken*, where **Undo** brings it back at any time.
- If an uninstaller finishes but the app is still listed, OpenCrate offers to clear the leftover entry. Choose **Keep** if you cancelled the uninstaller on purpose.
- If something you removed comes back, its card says so. **What puts it back?** lists services, scheduled tasks and start-up entries that mention the app or its publisher. OpenCrate only shows them; it does not change them.
- **Autodesk Genuine Service:** Autodesk keeps it installed while any other Autodesk product is present. OpenCrate tells you which ones. When none are left, it moves the two licensing files that make its uninstaller refuse to run to the Recycle Bin, then runs the uninstaller.

### Updates

Review available application updates.

You can choose which applications to update instead of automatically updating everything. **What's new** shows the release notes before you update. The 📌 button **pins** an app to its version, so OpenCrate, auto-update groups and `opencrate update --all` skip it; **Versions…** (Windows) installs an older or specific version.

### Unused apps and uninstalling several apps

**Unused apps** shows the apps you have not opened for six months or more (Windows: from Explorer's record of programs you start; Linux: from GNOME). **Select several…** lets you tick apps and **Uninstall selected**; when they are done, OpenCrate looks for leftovers of all of them in one scan.

On Linux, **Permissions** on a Flatpak app shows what it may reach (network, files, devices) and switches each one, and **Snap → Flatpak** swaps Snap apps for their Flatpak versions on Ubuntu.

Save your work before starting an update batch. Third-party installers may request a restart, and OpenCrate cannot guarantee that every publisher's installer will avoid restarting Windows.

### Companion picks

Discover additional applications recommended for software already detected on your PC.

These are suggestions, not automatically installed applications.

### Installation history

Review previous installation and update activity.

OpenCrate records supported application actions and their results so you can keep track of changes.

### Collections

In the installation plan, **Save as collection** keeps the list under Quick profiles → **Your collections**. Open a collection to add it to the plan, **Copy link** to share it (anyone with OpenCrate can open the link) or **Save file…** as a Crate file. **Open a collection…** opens a link or file someone sent you; nothing installs until you choose.

## 7. Companion picks

Open an application's **Explore companion picks** panel to find related applications, extensions and integrations.

Select the items you want:

- Supported desktop applications can be added to your installation plan.
- Browser extensions and integrations open their respective publisher or store pages.
- Stremio add-ons open their relevant pages in Stremio or the provider's website.

Extensions and integrations still require confirmation in their own applications.

## 8. Windows Tune-up

Open **Windows Tune-up** for Windows cleanup, optional settings and system customization.

The section is divided into seven tabs: System monitor, Clean up & free space, Optional settings & apps, Customize preferences, Startup & services, Repair & maintenance and Privacy. The sections below describe the main ones.

### Startup & services and boot impact

The top of **Startup & services** shows how long the last boot took and what slowed it down. On Windows this comes from Windows' own boot log, which only administrators can read: press **Read boot history** and approve once. On Linux it comes from systemd and needs no password. Each startup app and service then shows its measured delay (for example **+3.4 s**) next to its switch. In Simple mode only the startup apps are listed.

### Privacy

**Privacy** shows which apps used the camera, microphone and location, and when (Windows), or which Flatpak apps can use them (Linux), plus what is using them right now. On Windows OpenCrate only reads this; **Change in Windows Settings** opens the right page. On Linux, **Reset** makes an app ask again for a permission it was given through a prompt.

### Migrating from Windows to Linux

**Migrating to Linux** (Windows) and **Migrating from Windows** (Linux) have their own button in the main menu, between Explore and Tune-up (Ctrl + M).

1. On Windows, open **Migrating to Linux**. OpenCrate lists your apps and shows how each one fares on Linux.
2. Choose **Save Crate file…** and copy the file to the Linux PC (a USB stick or a cloud folder works).
3. On Linux, open **Migrating from Windows** and choose **Open Crate file…**. Matches are ticked for you; adjust them and choose **Install selected**.
4. **Save report…** keeps a list of everything, including apps with no Linux version and what to use instead.
5. **Try before you install:** on Windows, try distributions in your browser with DistroSea or make a USB stick with Ventoy or Rufus. On Linux, **Try in a VM** downloads a distribution with Quickemu and starts it in a window (OpenCrate offers to install Quickemu first).

### Gaming mode

The switch at the top of Tune-up (also in the tray menu) picks the fastest power plan, turns on Windows Game Mode or Feral GameMode, silences notifications and pauses OpenCrate's background jobs. A 🎮 pill in the top bar shows it is on; click it, or switch it off, to put everything back.

### Battery health

**System monitor → Battery health** shows how much of its original capacity the battery still holds, its charge cycles and a chart over time. On supported laptops it also shows the battery charge limit: Dell laptops with Dell Command | Configure can be set to 80 % here; for other makers OpenCrate says where the setting is.

### Running programs in Simple mode

In Simple mode the process list is tucked away. **Show running programs** opens it with a warning: ending a program closes it at once and unsaved work is lost, so use **Force** only for a program that no longer responds.


### Clean up & free space

Scan supported locations to see how much temporary data can be reclaimed.

Depending on the selected cleanup options, supported locations include:

- Your temporary files folder.
- Windows temporary files.
- Prefetch.
- Recycle Bin.
- Thumbnail and icon caches.
- Windows Update cache.
- Delivery Optimization files.

Review the results and select only the locations you want to clean.

Files in use and recently touched temporary files are skipped where applicable. OpenCrate does not follow symbolic links or junctions during cleanup.

Some cleanup operations require administrator approval.

### Leftovers from removed apps

After you uninstall an app with OpenCrate, it offers to look for what the uninstaller left behind. You can also open **Leftovers from removed apps…** in Clean up & free space at any time.

OpenCrate searches AppData (Roaming, Local and LocalLow), ProgramData, Program Files, Program Files (x86) and the matching registry keys. It skips folders that another installed program still uses, and refuses to scan an app that still appears to be installed. You review the list and choose what to remove. Folders go to the Recycle Bin. Registry keys are exported to a `.reg` backup first — **Open backups folder** shows them, and double-clicking one restores it.

### Optional settings & apps

Review optional Windows settings and application-management options.

Read each description and warning before applying changes.

Some app removals affect only the current Windows user and are not automatically reversible. Applications removed from Windows can generally be reinstalled through Microsoft Store when available.

### Customize preferences

Manage supported Windows preferences directly from OpenCrate.

Available options cover areas such as:

- Display and theme.
- Files and system behavior.
- Start menu and taskbar.
- Input and application preferences.
- DNS providers.
- Multiplane overlay compatibility.
- Ultimate Performance power plan.

The preference switches show the current supported Windows setting and allow you to change it.

### Windows tweaks and Undo

Windows system tweaks are organized into Essential and Advanced groups.

OpenCrate saves previous values for supported reversible changes before applying them. Use Undo where available to restore saved settings.

A restore point is created first when running the supported Windows tweak workflow.

Administrator-level operations in a batch share a single Windows approval prompt where possible.

Some changes require a restart. Read the warnings before applying them.

### Automatic cleanup

Open Settings → Automatic cleanup to choose:

- Off
- Weekly
- Monthly

and what happens when a cleanup is due:

- **Ask me first** (default): OpenCrate opens with a reminder showing how much can be freed, with *Clean now*, *Remind me tomorrow* and *Skip this time*.
- **Clean without asking**: the cleanup runs silently.

The same choices are in the **Automatic cleanup** button next to the cleanup scan.

Automatic cleanup is Off by default.

When enabled, OpenCrate clears only selected safe locations that do not require administrator approval, such as your temporary files folder and thumbnail cache. It runs when OpenCrate is opened and the selected interval has passed.

It does not automatically clean the registry or administrator-level locations.

### Registry cleaning

OpenCrate does not include its own registry-deletion engine.

Instead, it includes BleachBit in the software catalogue and provides a guide explaining how to approach registry cleaning more safely.

## 9. Appearance and personalization

Open Settings → Appearance to customize the application.

OpenCrate provides four layouts:

- **Dock (default):** Full-width catalogue with a floating installation dock.
- **Classic:** Traditional navigation, catalogue cards and installation plan panel.
- **Rail:** Compact navigation and a dense application list.
- **Gallery:** Category-focused navigation with large showcase tiles.

You can also configure:

- Dark, Light and Midnight/OLED themes.
- Interface scale.
- Small, Default or Large text.
- Compact, Comfortable or Spacious navigation.
- English, Greek and Spanish interface languages.

Some appearance changes are drafts until you select **Save changes**.

If you leave Settings with unsaved changes, OpenCrate asks whether to save and leave, discard changes, or stay on the page.

## 10. Keyboard shortcuts and notifications

Open Settings to configure application preferences.

Keyboard shortcuts can be rebound. **Ctrl + F** is the default search shortcut and **Ctrl + R** rescans installed apps and updates.

**🐵 Monkey mode** (Settings → Interface) explains tweaks, cleanup locations, Windows switches and the trickier settings as if you were five. It is off by default.

You can also toggle in-app pop-up messages and configure task-completion sounds and Windows notifications.

**Alerts** (Settings → Alerts) warn you when the processor gets hotter than 90 °C or a drive is more than 95 % full; change both values there.

**Command line** (Settings, Advanced mode): turn it on to use `opencrate` in a terminal, for example `opencrate install vlc`, `opencrate apply mysetup.crate` or `opencrate update --all`. Run `opencrate help` for every command.

## 11. Update OpenCrate itself

To check for a newer OpenCrate version:

1. Open Settings.
2. Select **Check for Updates**.
3. Open the published GitHub release when a newer version is available.
4. Review the release notes.
5. Download and run the appropriate installer.

OpenCrate checks the fixed GitHub repository:

https://github.com/Vasilakious/OpenCrate

**Important:** OpenCrate's own update process is currently manual. It directs you to the release page and does not silently download or replace the running application.

You can also visit the releases page directly:

https://github.com/Vasilakious/OpenCrate/releases

## 12. Health checks and maintenance

Open Settings → Maintenance → Run health check to review application files, catalogue data, interface controls and required Windows components.

Health-check results can be expanded or collapsed.

Use the available repair actions when an issue is detected.

If project files are missing or their integrity checks fail, use a fresh copy of the official source or release package rather than manually deleting files.

Some publisher download checks may be blocked by a publisher website or CDN. Review the reported URL and proceed only when you trust the source.

## 13. Uninstall OpenCrate

Open Settings → Maintenance → Uninstall OpenCrate.

Review the available choices carefully.

You can choose whether to retain preferences for a future installation and whether to remove the identified program folder.

OpenCrate only removes a program folder when its identity checks pass. Custom or renamed folders may require manual removal.

Third-party applications installed using OpenCrate and their custom installation destinations are not automatically removed when OpenCrate itself is uninstalled.

## 14. Troubleshooting

### WinGet is unavailable or the catalogue installation fails

Update Microsoft App Installer through Microsoft Store, then restart OpenCrate and try again.

### An application installation fails

Check the installation output for the reported error. Some publishers change their download links, installer requirements or package availability.

Confirm the application's official download page before trying another installation method.

### A Windows Tune-up operation fails

Review the reported error and administrator requirements.

For supported reversible changes, use the available Undo or restore action before repeating the operation.

### OpenCrate reports missing or modified source files

Run the health check and review its results.

For a damaged source installation, obtain a fresh copy from the official repository.

### Windows requests a restart

Some third-party installers can request or initiate a restart. Save your work before starting application installation and update batches.

## 15. Run OpenCrate from source (developers)

Running from source is intended for developers and contributors, not normal end users.

Requirements:

- Windows 10 or Windows 11, 64-bit.
- Node.js 22 or newer.
- npm.

Clone the repository:

```powershell
git clone https://github.com/Vasilakious/OpenCrate.git
cd OpenCrate
```

Install the dependencies:

```powershell
npm ci
```

Start OpenCrate:

```powershell
npm start
```

Build both Windows installers:

```powershell
npm run dist:win
```

The EXE and MSI installers are generated in the `dist` directory.

## 16. Help and support

For installation problems or questions, open the OpenCrate Community Discord:

https://discord.gg/N3aQmxWYVr

When reporting an issue, include:

- Your OpenCrate version.
- Your Windows version, or your Linux distribution and desktop.
- The exact error message.
- Relevant installation logs, when available.

Do not post passwords, license keys, private files or personal information.

---

**OpenCrate 1.6.0 — Discover, install and maintain your Windows and Linux software in one place.**