## 1.7.1 — Polish and fixes

- **Uninstall with OpenCrate (right-click)**: a request that cannot be carried out now opens a window that says why (it used to be a toast that could be switched off or missed), and apps that register no install folder are matched by the file's name as a last resort, with a clear "matched by name only" check before anything happens. Starting an uninstall always asks for confirmation first.
- **Duct tape** is now only on the top-left and top-right corners, diagonal, with vertical stripes. The bottom pieces are gone.
- **Bolder tilt** on titles, section tags and category chips, straightening on hover.
- The **"+"** in the plan bar is a drawn icon, exactly centred.
- **Preset profiles** have their own SVG icons.
- **System monitor** refreshes twice as often (every second; the process list every two). The graphs still show two minutes. On Windows the real rate also depends on how fast Windows answers.
- **Clean up**: items that deserve care are marked amber (Check first) or red (Permanent, cannot be undone), with a short explanation.
- **Customize preferences**: battery options are hidden on PCs without a battery.
- **Crate dragging**: he stays under the cursor while you drag (even with the interface scale changed), stops at the window edges so he is never half hidden, and goes back to the bottom-right corner whenever you turn him off and on.
- Fixes: the tape on a selected card is no longer covered by the card next to it; the Windows → Linux tag sits above the Migrating title; System specs open correctly when you visit Customize preferences first.

## 1.7.0 — Playful look and Crate, the helper

### Also in 1.7.0
- **Duct tape**: translucent green tape on the corners of every pop-up window including the activity console, between the console's progress bar and its output, and under the tab strips. Taped plan cards keep their tape.
- **App cards** lift, tilt and light up with the website's green corner fold on hover. The opened (focus) card stays still.
- **Crate can be dragged anywhere** (double-click sends him home; he remembers the spot). He now reacts to adding apps, finished jobs, errors, new pages, the console opening, empty searches, theme changes and more, with a few seconds between comments. Settings → "Crate comments on what happens" keeps only the hover tips.
- **Start OpenCrate with Windows** (Linux: when you sign in) is its own switch in Settings, separate from "check for updates at startup".
- **Guides & learn**: topics, tick-off steps that remember your progress, and shortcut buttons that jump to the matching part of OpenCrate.
- **About**: real catalogue counts, "copy details for a bug report", links to issues and release notes, credits.
- The big fading OPENCRATE wordmark from the website sits behind the content.
- Fixed: Startup apps and Background services overlapping when the window was narrow (they now stack by the room the panel really has).

### Playful look
- OpenCrate borrows the friendly style of the website: chunky display headings with a green highlighter swipe, shipping-label section tags, buttons with a hard bottom shadow, hopping nav icons, taped plan cards and dialogs, a moving "conveyor" on progress bars, and soft bounce on switches and toasts.
- **Colours are unchanged**: dark with green, exactly as before. Only type, shape and motion change. The light theme always keeps the classic look. Reduced-motion settings switch all the animation off.
- Settings → **Playful look** turns it off for the classic interface. Default: on.
- Two fonts are bundled (Archivo Black and DM Sans, both SIL Open Font License; licences are in `src/assets/fonts`). Nothing is loaded from the internet.

### Crate, the helper
- A small talking box in the bottom-right corner that explains important buttons and settings when you hover over them (about 30 of them: install, update, clean-up, tune-up apply, gaming mode, when-finished, right-click uninstall and more).
- It only talks. It never clicks or changes anything. It does not repeat the same tip for 8 minutes, waits a moment before speaking, falls asleep when you are idle, and hides on narrow windows.
- Settings → **Crate, the helper** turns it off completely. Default: on.

## 1.6.9 — When finished, restart-and-continue, right-click uninstall

### When finished (sleep, restart, shut down)
- Install plans and auto-update groups have a **When finished** choice: do nothing (default), sleep, restart or shut down. Choosing one asks you to confirm first.
- Safe by design: a 60-second countdown with **Cancel** and **Do it now** always runs first (plus a notification if OpenCrate is in the background). Apps are never closed by force. Nothing happens after a failed run unless you turn that off, never while gaming mode is on, and never while another person is signed in. Optional: only if a restart is needed, only if you have been away for 5, 15 or 30 minutes.
- Auto-update groups only act when something was actually updated, and only for groups where you confirmed the action. OpenCrate keeps the PC awake while a long queue runs.
- If a restart is already pending when you chose Shut down, the countdown offers **Restart instead**.

### Restart-aware installs
- OpenCrate now recognises restart-required results (exit codes 3010, 1641 and WinGet's own restart codes). An app that installed but needs a restart counts as installed; one that must wait for a restart is kept for later. After a queue it offers **Restart now** (with the same countdown).
- OpenCrate remembers which apps of a running plan are done. If the PC restarts (or OpenCrate closes) before the plan finishes, the next start asks **“Continue your earlier install? (12 of 30 done)”**. Continue only puts the remaining apps back in your plan; you start it yourself. Each app is tried at most twice, a plan can be resumed at most three times, and only catalogue apps are accepted from the saved file.
- Not included on purpose: continuing automatically before you sign in.

### Right-click “Uninstall with OpenCrate” (Settings → Right-click, off by default)
- Windows: adds an entry for programs and shortcuts (under “Show more options” on Windows 11). Linux: adds an entry for Dolphin, Nemo or Files (Scripts) when found.
- OpenCrate only uses the file to look up the installed app, then uses the normal uninstall flow with its usual confirmation (on Linux including the check for other packages that depend on it). Nothing is ever uninstalled silently, no administrator rights are needed, Windows system files, Store apps and OpenCrate itself are refused, and unclear matches are refused instead of guessed.
- Turning it off, or uninstalling OpenCrate, removes the entry. Not available in the Microsoft Store version.

### Fixed
- A confirmation asked from inside the auto-update group editor now appears above it.

## 1.6.8 — Optional donate button

### Added
- An optional **Support** button (side menu) and a **Support OpenCrate** card in About that open your donation page (Ko-fi, Buy Me a Coffee, PayPal, Liberapay, Patreon, Open Collective or GitHub Sponsors). Nothing shows until a link is pasted into `src/support-config.js`.
- Only https links on those services are accepted; anything else is ignored and the buttons stay hidden.
- The Microsoft Store build never shows donate buttons, because Store policy does not allow sending people to an outside payment page.
- OpenCrate itself stays free, with no ads, no tracking and no locked features.

### Safer cleanup
- Clean up now runs the normal locations (such as your Temp folder) first, without administrator rights. Only the admin-level locations (Windows Temp, Prefetch, Windows Update cache…) run in a second, separate process behind one UAC prompt. If you decline the prompt, the normal locations are still cleaned and the admin ones are skipped.

## 1.6.7 — Install to a drive of your choice

### Fixed
- Choosing a whole drive (such as `E:\`) as an app's install folder failed with “operation not permitted”. OpenCrate now installs into the app's own folder on that drive (for example `E:\7-Zip`) and shows that path before installing.
- Creating a custom install folder no longer asks Windows to re-create folders that already exist, such as the drive root. That could fail with the same error. This also covers the folder qBittorrent repair recreates.

### Tweaks show what Windows already has
- Tune-up → Optional settings & apps now reads your current Windows settings (read only, nothing is changed). A tweak you already made yourself, in Windows Settings or with another tool, shows **✓ Already set in Windows**, and an app that is not on your PC shows **✓ Not installed**. Presets skip both.
- A tweak OpenCrate applied that was later changed back (by you, Windows or an update) shows **Changed back outside OpenCrate**, so you can apply it again. Undo still restores your original values.
- Undo is only offered where OpenCrate made the change, because only then is there an original value to restore.
- The Customize preferences switches (taskbar alignment, dark theme, file extensions…) already showed your current Windows settings, and still do.

### Microsoft Store
- 1.6.7 is the first version to submit to the Microsoft Store (see `store/STORE-GUIDE.md`).

## 1.6.6 — Microsoft Store version

OpenCrate can now be published on the **Microsoft Store** as an MSIX/AppX package. The Store signs the package, so no code-signing certificate is needed. The normal EXE, MSI and Linux downloads are unchanged.

### Building the Store package
- `store/identity.json` holds the three Product identity values from Partner Center (and, optionally, the Store ID). They are public, not secret.
- `npm run dist:store` (on Windows) or the new **Build Microsoft Store package** GitHub workflow builds `OpenCrate-<version>-store-x64.appx` and `-arm64.appx`. The workflow keeps them as a workflow artifact; they are never attached to the GitHub release, because an unsigned package cannot be installed by double-clicking.
- `store/AppxManifest.xml` declares `opencrate://` collection links, an `opencrate-app.exe` app alias and the capabilities OpenCrate needs. Tile and logo images are in `build/appx`.
- See `store/STORE-GUIDE.md` for every Partner Center step.

### What is different in the Store version
- **Updates come from the Microsoft Store.** OpenCrate still tells you when a new version is out, and links to its Store page, but never downloads an installer itself.
- **Check for updates at Windows startup** starts OpenCrate through its app alias, so it keeps working after Store updates.
- **Uninstall:** Windows removes the program (Settings > Apps). OpenCrate's own uninstaller only offers removing your settings and history.
- `opencrate://` links are registered by the package, and OpenCrate keeps the package's own taskbar identity so notifications and taskbar grouping work.
- The `opencrate` command-line helper is not included, because the Store program folder is read-only and changes with every update.

### Translations
- New text is translated into Greek and Spanish.

## 1.6.5 — Network: see what your apps talk to

A new **Network** tab in Tune-up, on Windows and Linux.

### Apps online
- Every app with network connections, live: how many go to the **internet** and how many stay on your **local network**, and — when you open an app — each address it talks to, with the **domain name** where one is known (from Windows' DNS cache, from name lookups seen in a capture, or a reverse lookup) and the company behind it (Google, Microsoft, Akamai, Cloudflare…).
- Windows services running inside `svchost` show which services they are (Windows Update, Delivery Optimization…).
- On Linux, **live upload and download speeds per app** for TCP connections.
- Filter by **Internet / Local network**, and search apps, domains and addresses. Refreshes every few seconds while the tab is open, with a **Pause** button.

### Block an app from the internet (Windows)
- **Block internet** adds two Windows Firewall rules for that program (incoming and outgoing) after one administrator approval; **Allow again** removes them. Rules are grouped under “OpenCrate”, so you can also see them in Windows Defender Firewall. The firewall itself is never turned off, and parts of Windows can't be blocked here (that could cut off your internet or Windows Update).
- Linux has no built-in per-app firewall; the tab suggests **OpenSnitch** or **Portmaster** from the catalogue.

### Open ports
- Which apps wait for incoming connections, and whether they can be reached from **every network**, **one network** or **only this PC**.
- Remote Desktop, file sharing (SMB, NetBIOS), VNC, SSH, Telnet, FTP and database ports open to the network are highlighted, each with a plain explanation.

### Packet capture
- Records the network traffic for 15 seconds to 10 minutes — with **Windows Packet Monitor** (built into Windows 10 2004 and newer, nothing to install) or **tcpdump** on Linux. One administrator approval per capture; the capture can be limited to a protocol, port or address.
- OpenCrate reads the capture itself and shows:
  - **which apps used the network** and how much they sent and received;
  - **where the traffic went**, by name;
  - **findings in plain words**: unencrypted traffic, incoming connection attempts from the internet, which DNS server answers your lookups, and many refused connections.
- A **packet list** like Wireshark's, in plain language (“Lookup store.steampowered.com”, “Opens an encrypted connection to www.youtube.com”, “Connection refused or reset”), with quick filters — new connections, name lookups, unencrypted, incoming, outgoing, internet only, refused or reset — and a filter box (`dns`, `port:443`, `app:chrome`, `domain:microsoft`, `out internet`, `not tcp`, `or`…).
- Click a packet to see its decoded layers (Ethernet, IPv4/IPv6, TCP/UDP/ICMP, DNS, the server name of a TLS connection, plain HTTP) and its raw bytes.
- **Save capture…** as `.pcapng`/`.pcap`, or **Open in Wireshark** — or add Wireshark to your plan if you don't have it yet.
- Only the first 512 bytes of each packet are kept, the capture stays on this PC, and it's deleted when OpenCrate closes unless you save it.

## 1.6.4 — Boot times on every Windows, tidier Rail layout

### Boot & startup impact (Windows)

- **Fixed: on a Windows that isn't in English, the boot history never appeared.** OpenCrate recognised “access denied” by Windows' English error text, so on other languages it showed “Windows has not recorded a boot measurement yet” instead of the **Read boot history** button. The log is now read in a way that doesn't depend on the language.
- **No more approval prompt every time:** the last reading made with administrator approval is kept and shown again. When you have restarted since, the card says your latest start hasn't been measured yet and offers **Read again**.
- **When Windows isn't recording boots at all** — the Diagnostic Policy Service or the boot log switched off, which some tune-up and “debloat” tools do — the card says so and offers **Turn boot recording on** (administrator approval).
- Explains that Windows writes the measurement 2–10 minutes after sign-in, once the PC is mostly idle, with a **Check again** button; and that a Fast Startup (Shut down, then power on) may not be measured.
- The boot bar now also shows the **firmware (BIOS/UEFI)** time.

### Interface

- **Rail layout:** installed apps show the action buttons on one line and the version, badges, **Versions…** and **Revert** neatly below them, so nothing overlaps the eye and ↗ buttons. With **Select several…**, the tick box has its own space at the left of each row.
- **Installation plan:** **Save as collection** and **Remove all** share their own line in the Rail, Classic and Gallery layouts, so neither runs past the panel.
- **Tune-up → Customize preferences and Startup & services:** click anywhere on a card to flip its switch, with the same hover highlight as the Settings cards. Buttons inside a card (such as Remove) keep their own action.
- **Background services in Simple mode:** they are no longer hidden completely. Like the advanced tweaks, they stay tucked away behind a bar; **Show background services** opens the list with a short warning, and **Hide background services** closes it again. Advanced mode shows them as before.
- **Migrating → Make a Linux USB stick:** the Ventoy and Rufus buttons sit centred on the right of the card.
- **Pop-up windows always fit the screen.** With the **Interface scale** above 100%, tall pop-ups — the focus view with **Explore companion picks** opened, **Where should these apps go?** with grouped folders, collections, confirmations and others — ran past the top and bottom of the window. They now stay inside it and scroll inside themselves, with the ✕ and the action buttons (Run, Remove, Start installation…) always in view. The ✕ of **Where should these apps go?** sits on the dialog again instead of the window's corner.

### Migrating — choose a different Linux app

- **Don't like the suggested Linux app? Pick another.** Click the name of any suggested app — for example **Kate** for Notepad++, or **Firefox** in “The same app on Linux” — and a list of other Linux apps that do the same job opens (Sublime Text, Neovim, VSCodium…). Click one to use it instead; click it again to go back to the suggestion.
- **On Windows**, your choices are saved in the Crate file, and the Linux version picks them for you when you open it. **On Linux**, the app you choose replaces the suggestion in the install selection.
- Apps with **no Linux version** now show **Similar Linux apps** when there are apps that do a similar job (Deezer → Spotify, Strawberry…).
- The saved migration report lists the other options and your choices.

### Tune-up

- **Simple mode:** the bars for the hidden **advanced tweaks** and **background services** now sit at the top of the right-hand column — right where they open — instead of at the very bottom of the page.

### Update window

- The crate that hops along while OpenCrate updates now moves like a real object: it squashes flat and wide when it lands, springs up stretched tall and thin, is its normal shape in mid-air, and always lands on a flat side.

### Installed-app detection (Windows)

- **Microsoft Store apps are recognised.** Apps installed from the Store — such as **Spotify**, whose website now sends Windows users to the Store — have no entry in the classic list of installed programs and use a different name (“Spotify Music”). OpenCrate now recognises them by their Store package and Start-menu entry, shows them as installed with a **Microsoft Store** label, opens them with **Run**, and offers **Windows Settings** to remove them (the Store keeps them up to date).
- Store packages are listed for Spotify, WhatsApp, Telegram, Windows Terminal, Firefox, Paint.NET, Python, VLC, WSL, Slack, EarTrumpet, TranslucentTB, QuickLook and TIDAL. Other Store apps are matched by the name in the Start menu.
- Catalogue editors: two optional fields, `matchNames` (other names an app is listed under) and `storePackages` (Store package names such as `SpotifyAB.SpotifyMusic`, Store IDs such as `9NCBCSZSJRSB`, or a prefix ending in `.`).

### Build

- Linux ARM64 packages get their correct file names (`OpenCrate-<version>-aarch64.AppImage`, `-arm64.deb`, `-aarch64.rpm`).

## 1.6.3 — Migrating gets its own place, gaming mode, collections and a command line

### Migrating to Linux / Migrating from Windows — a main section

- A new main-menu button between **Explore** and **Tune-up**: **Migrating to Linux** on Windows, **Migrating from Windows** on Linux (shortcut Ctrl+M). The assistant moved out of its dialog into a page of its own with three steps:
  1. **Take your apps with you** — on Windows the PC is scanned when you open the page; save the Crate file. On Linux, open it and install the matches in one go.
  2. **Try Linux before you install it** — every distribution with **Try in a VM** (Linux) and its website.
  3. **Make a Linux USB stick** (Windows) — Ventoy or Rufus added to your plan.
- The wording is now “migrate” everywhere instead of “moving”.

### Try a distribution in a virtual machine (Linux)

- Each distribution card has **Try in a VM**. OpenCrate uses **Quickemu**: `quickget` downloads the image and writes the VM's settings, then Quickemu starts it in a window. Progress shows in the activity console; VMs are kept in `~/VMs`, where you can start or delete them again from the Migrating page.
- Quickemu is an optional extra next to DistroSea in the Distributions category. If it is missing, OpenCrate offers to install it (Debian 13+, Ubuntu 25.04+, Fedora 41+ from the distribution; older Ubuntu and Arch get the exact steps for the PPA or AUR).

### Command line and headless mode

- `opencrate install vlc firefox`, `opencrate uninstall vlc`, `opencrate update --all` (pinned apps are skipped unless `--include-pinned`), `opencrate apply mysetup.crate` (also an `opencrate://` link or an https address), `opencrate list`, `opencrate search`, `opencrate pin` / `unpin`, `opencrate info`, `opencrate help`. `--json` prints machine-readable results, `--dry-run` shows what would happen. Exit codes: 0 done, 1 something failed, 2 wrong usage.
- The command uses the same checks as the window and runs without opening it (on Linux also with no display). Installs run silently.
- **Settings → Command line** adds the command to your PATH: on Windows OpenCrate's folder for your account (an `opencrate.cmd` wrapper prints the output and passes the exit code), for the AppImage a link in `~/.local/bin`. The .deb and .rpm packages install it already.

### More ways to get OpenCrate

- **Windows on ARM** (Snapdragon laptops): a native arm64 installer. **Linux aarch64** (Raspberry Pi 4/5, ARM laptops): AppImage, .deb and .rpm. The built-in updater picks the right file for your processor.
- **apt and dnf repositories**, so system updates also update OpenCrate, and an **AUR package** (`opencrate-bin`). See [docs/LINUX-REPOSITORIES.md](docs/LINUX-REPOSITORIES.md). A Flatpak of OpenCrate itself is not planned for now: it needs full access to the host to install apps and change settings.

### Installed apps

- **Pin an app to its version:** the 📌 button keeps an app where it is. OpenCrate, auto-update groups and `opencrate update --all` skip it; on Windows WinGet keeps the pin too (`winget pin`), on Linux the package manager does where it can (Flatpak mask, `apt-mark hold`, dnf versionlock, `snap refresh --hold`, zypper locks).
- **Versions…** (Windows) lists every version WinGet still has and installs the one you choose (`winget install --version`), optionally pinning it — for when an update broke something. **Revert to …** still restores the version from before the last update.
- **What's new** next to every update shows the release notes before you update (WinGet manifest on Windows, Flathub on Linux). OpenCrate's own update window now shows its release notes too.
- **Unused apps:** shows apps you have not opened for six months or more, with a “Not opened for 8 months” badge. Windows: from the UserAssist record Explorer keeps of programs you start; Linux: from GNOME's app usage. Apps OpenCrate cannot tell about are never flagged.
- **Select several… → Uninstall selected:** remove a batch of apps one after another, then **one** leftover scan for all of them.

### Collections you can share

- **Save as collection** in the installation plan keeps the list under Quick profiles → **Your collections** — for example “Streamer setup” or “Student laptop”.
- Share a collection as a **link** (`opencrate://collection?d=…`, copied to the clipboard; clicking it opens OpenCrate) or as a **Crate file**. **Open a collection…** accepts a link, an https address of a Crate file or a file. A collection only lists catalogue apps — never installers, settings or personal data — and nothing is installed until you choose. On Linux, Windows apps in a shared collection become their Linux versions or alternatives.

### Gaming mode

- One switch at the top of Tune-up (and in the tray menu): the fastest power plan (Ultimate or High performance on Windows, the performance profile on Linux), Windows Game Mode or Feral GameMode, no notification pop-ups, and OpenCrate's own background jobs (auto-update groups, scheduled cleanup, catalogue checks, alerts) pause. A 🎮 pill in the top bar shows it is on; switching it off — or quitting OpenCrate — puts everything back exactly as it was.

### Alerts

- **Settings → Alerts:** a notification when the processor gets hotter than 90 °C or a drive is more than 95 % full (both adjustable). Checked every five minutes while OpenCrate runs, also in the background; each alert repeats at most every six hours. Clicking it opens the System monitor or Clean up.

### Battery health

- **System monitor → Battery health:** how much of its original capacity the battery still holds, charge cycles and a **capacity-over-time** chart. Windows reads `powercfg /batteryreport` (history Windows has kept since it was installed); Linux keeps no history, so OpenCrate records one reading a day.
- **Battery charge limit on Windows** (brought over from Linux tune-up): on Dell laptops with Dell Command | Configure, OpenCrate sets 80 %, 60 % or 100 % itself. For Lenovo, ASUS, HP, Surface, Samsung, MSI, Acer, Framework, Huawei and LG it says exactly where the setting lives.

### Linux

- **Flatpak permissions** (like Flatseal): **Permissions** on every Flatpak app shows what it may reach — network, display, sound, GPU and devices, your home folder and its sub-folders — and switches each one with `flatpak override --user`. **Reset** returns to what the app asks for.
- **Software sources** (Tune-up → Repair & maintenance): your third-party repositories and PPAs (apt `.list` and deb822 `.sources`, dnf and zypper `.repo`, pacman.conf), flagged when they are **configured twice**, **made for another release** (PPAs left over after an upgrade) or **no longer answer** — the usual reason why updates fail. **Switch off** is easy to undo (apt files are renamed; dnf/zypper use their own disable command); the distribution's own sources are never touched.
- **Snap → Flatpak** (Ubuntu): Installed lists Snap apps that also exist on Flathub and swaps them. Firefox and Thunderbird keep your profile (it is copied across); the Snap is removed afterwards if you want.

### Simple mode and the tour

- **Running programs in Simple mode:** the process list is tucked away instead of removed. **Show running programs** opens it together with a clear warning that ending a program loses unsaved work and that “Force” is for programs that no longer respond.
- The welcome tour was rewritten around what matters most: categories, search, the installation plan and collections, Installed, **Migrating**, Tune-up, **Gaming mode**, appearance and help — 11 steps in Simple mode, 12 in Advanced.

## 1.6.2 — Moving to Linux, boot impact, privacy and catalogue updates

### Windows → Linux migration assistant

- **On Windows:** Installed → **Moving to Linux? Export your apps…** lists the apps on the PC and shows how each one fares on Linux, then saves a **Crate file**. The file holds app names, publishers, versions and IDs only — no files, settings, user names or folder paths.
- **On Linux:** Explore → **Coming from Windows?** (or Installed → **Import apps from Windows…**) opens the Crate file and sorts every app into:
  - **The same app on Linux** (177 catalogue apps have a Linux version, plus name matching for apps outside the catalogue),
  - **Linux alternatives** (Notepad++ → Kate, Paint.NET → Pinta, Microsoft Office → LibreOffice or ONLYOFFICE, and about 120 more),
  - **Not needed on Linux** (runtimes, drivers, codecs and Windows shell add-ons, each with the reason),
  - **No Linux version found**, with the web version where there is one, Bottles for running the Windows version, a Windows virtual machine, and a Flathub search.
- Matches are ticked for you (apps already installed are skipped). **Install selected** puts them on the installation plan and opens the usual install step, so Flatpaks and distribution packages install in one batch.
- **Save report…** writes the whole result as a Markdown file on either system.
- The Windows → Linux mapping is part of the Linux catalogue, so it improves with catalogue updates (below).

### Boot & startup impact (Tune-up → Startup & services)

- A new strip above the startup apps shows how long the last boot took, phase by phase, and what slowed it down.
  - **Linux:** systemd's own measurements — firmware, boot menu, kernel, early start-up and system services; the slowest services with a plain explanation, marked when the desktop actually waited for them (the critical path); and tips such as shortening the boot-menu timeout or turning off “Wait for the network at boot”.
  - **Windows:** the boot-performance log Windows keeps (Diagnostics-Performance): total boot time, time until the desktop and settling time, the last ten boots as a small chart, and the apps, drivers and services Windows recorded slowing a boot in the last two months. Reading that log needs administrator rights, so OpenCrate asks only when you press **Read boot history**. A Fast Startup note explains why only a Restart measures a full boot.
- **Per-app impact:** each startup app and service now shows its measured delay (for example **+3.4 s**) right next to its switch, so you can see what turning it off saves.

### Privacy dashboard (new Tune-up tab)

- **Windows:** which apps used the camera, microphone and location, and when, from the consent store Windows keeps for your account; what is using them **right now**; whether access is off for the PC or for your apps; and apps that have since been removed. OpenCrate only reads this record. The UI says plainly that it is a last-use record, not a full history, and **Change in Windows Settings** opens the right page.
- **Linux:** what is using the camera or microphone right now, and every Flatpak app with camera, microphone, location or home-folder access — separating permissions granted through a prompt (which **Reset** makes the app ask for again) from access built into the app's sandbox (changed with Flatseal, which OpenCrate can open or add to your plan). Apps from distribution packages are not sandboxed, and the dashboard says so.

### Signed catalogue updates

- New and corrected apps now arrive **without a new OpenCrate version**. OpenCrate checks every 12 hours (or Settings → **Catalogue updates** → **Check now**) and reloads the catalogue in place, with a message naming the new apps.
- A catalogue is accepted only when its Ed25519 signature matches the publishing key built into OpenCrate, it is for this platform and version, it is newer than every catalogue accepted before (an old file cannot be replayed), and it passes strict validation (https-only links, valid WinGet/Flatpak IDs and package names, no control characters). Tweak definitions never come from a catalogue update. The kept copy is verified again at every start.
- **Use the built-in catalogue** goes back to the one shipped with the app; the setting can be turned off.
- Publishing tools: `npm run catalog:keygen` (once), `npm run catalog:publish`, `npm run catalog:verify`. See [docs/CATALOG-UPDATES.md](docs/CATALOG-UPDATES.md).

### Weekly catalogue freshness check

- A GitHub Actions workflow runs every Monday: every WinGet ID must still exist in winget-pkgs, every Flathub ID must still resolve (end-of-life apps and their replacements are flagged), and every website, store and resource link must answer. Problems go to the run summary and to a single “Catalogue freshness report” issue, which closes itself when everything works again. Sites that block automated checks are listed separately so they do not raise false alarms.
- A second workflow checks every push: JavaScript syntax, a TypeScript check of the main process, catalogue validation and signatures, and that `src/integrity.json` is up to date.

### Simple mode

- **System monitor:** the charts plus a plain sentence about how the PC is doing (“Everything looks normal”, memory nearly full, processor running hot). The process list is hidden and no longer polled; System specs start collapsed.
- **Startup & services:** boot summary and startup apps only; the services list is for Advanced mode.
- **Repair & maintenance:** the everyday fixes only (sound, network, DNS, printing, Explorer/desktop, icons, clock, app menu, Flatpak, interrupted installs), with a note pointing to Advanced for the deeper repairs.

### Under the hood

- `main.js` went from 5,243 lines to about 410. The main process is now split into 24 modules plus a shared context under `src/main/` (processes, WinGet, installed apps, leftovers, install, updater, maintenance, tray, settings, tweaks, cleanup, Windows settings, system tools, browser extensions, catalogue updates, migration…), with the platform code in `src/main/platform/`. Modules share state through that small, documented context.
- `renderer.js` (3,973 lines) is split into 14 files under `src/renderer/` by area.
- The main process is type-checked with TypeScript (JSDoc, `jsconfig.json`), which already caught a wrong argument count.
- The self-repair check now covers every file in `src/` automatically; `npm run integrity` regenerates the manifest.
- Fixed: in Settings on Linux, the “When I close the window” description showed raw `<b>` tags.

## 1.6.1 — System tools for Windows, tidier monitor

### New on Windows: System monitor, Startup & services, Repair & maintenance

The tune-up tabs added for Linux in 1.6.0 now work on Windows too. Windows tune-up has six tabs.

- **System monitor:** live charts for processor (per-core bars and real clock speed), memory and page file, graphics (busiest engine and dedicated memory per GPU, like Task Manager), network and disk activity.
  - **Temperatures:** Windows only shares ACPI thermal-zone readings with apps, plus NVIDIA GPU temperature through the driver's nvidia-smi. The card says so and points to HWiNFO or LibreHardwareMonitor for core temperatures and fans.
  - **Spec sheet:** Windows edition and version, device, motherboard, BIOS, processor, memory, graphics (with real VRAM), drives (NVMe/SSD/HDD), volumes and battery health. A **Copy system specs** button copies it.
  - **Processes:** a list with **End** (a normal close request) and **Force**. Both work only on your own session's programs. Windows itself (Explorer, DWM, svchost, Defender and others) and OpenCrate are protected.
  - **How it reads data:** one hidden PowerShell sampler runs only while the tab is open. It stops when you leave the tab, when OpenCrate quits, and by itself after 15 seconds without OpenCrate asking. It reads WMI classes, never translated performance-counter names, so it works on Windows in any language.
- **Startup apps:**
  - Shows the same Run keys and Startup folders as Task Manager, and writes the same StartupApproved switches, so changes match Task Manager.
  - Entries for all users ask for administrator approval once.
  - Shortcuts in your own Startup folder can be moved to the Recycle Bin.
- **Background services:** optional services only. Examples: Bluetooth, Print Spooler, Fax, Windows Search indexing, SysMain, telemetry, Xbox services, Geolocation, Remote Registry, Remote Desktop, OpenSSH server, TeamViewer, AnyDesk, Docker, VMware, database and web servers.
  - Turning one off remembers how it used to start, and turning it back on restores that.
  - Windows Update, Defender, the firewall, networking, audio and sign-in are never listed.
- **Repair & maintenance:**
  - **Admin repairs:** System File Checker, DISM RestoreHealth, an online check of drive C:, a network stack reset, clock sync, restarting the sound system, clearing a stuck print queue, and repairing WinGet sources.
  - **No approval needed:** clearing the DNS cache, restarting Explorer, refreshing icons, and resetting the Microsoft Store cache.

### Interface

- **System monitor cards:** all cards are the same height. The Temperatures card keeps the row height and lists its sensors in two columns beside the chart, filling the rest of the row so the grid has no gaps.
- **System monitor graph fix:** the Temperatures graph could grow past the bottom of its card and hide behind System specs, most visibly in the Classic and Gallery layouts and on high-resolution screens. The graphs now always stay inside their cards.
- **Startup & services:** Startup apps and Background services now sit side by side, and stack again on narrow windows.
- **Repair & maintenance:** more compact. Each group (Packages, Apps, Hardware and so on) is one box with tight rows, laid out in columns across the page.
- **Layout audit:** a new automated check compares card heights, widths and corner radii across every layout (Dock, Classic, Gallery, Rail), Explore, Installed, Resources, Guides, Settings, About and every tune-up tab, on Windows and Linux. No inconsistencies were found.
- **Installed app cards:** the "Not managed by WinGet" label (and its Linux equivalent) is gone. The remove and settings actions are unchanged.

## 1.6.0 — Linux support

OpenCrate now runs on Linux as well as Windows. The Linux version uses the same window, views and settings, with a Linux catalogue and a Linux tune-up in place of the Windows-only parts.

### Why OpenCrate detects your distribution

Linux distributions run the same apps, but they differ in the parts OpenCrate has to drive: the package manager (apt, dnf, pacman, zypper), where package caches live, the power daemon (power-profiles-daemon, or tuned-ppd on Fedora 41+), the firewall (UFW on Debian/Ubuntu, firewalld on Fedora/openSUSE) and the desktop (GNOME, KDE Plasma and others). So OpenCrate reads `/etc/os-release` at start-up and only shows the options that work on your system.

- **Supported list:** Ubuntu, Linux Mint, Pop!_OS, Zorin OS, elementary OS, Debian, Fedora, Nobara, Arch Linux, Manjaro, EndeavourOS, CachyOS, Garuda, openSUSE Tumbleweed and openSUSE Leap. Other derivatives are recognised through `ID_LIKE` and grouped into the Debian/Ubuntu, Fedora, Arch or openSUSE family.
- **Image-based systems** (Fedora Silverblue/Kinoite, Bazzite, SteamOS, openSUSE Aeon/MicroOS, NixOS) get Flatpak apps and clean-up only. OpenCrate leaves the system image to its own updater.
- **Anything else** shows "Sorry — your distribution is not in OpenCrate's supported list yet". Flatpak apps and clean-up of your own files still work there.
- A banner in Linux tune-up shows the detected distribution, family, desktop and package manager.

### Installing and managing apps

- **Desktop apps install as Flatpaks from Flathub** for your user account, with no password. Command-line tools and drivers come from your distribution's repositories. All the root steps of one action run behind a single polkit (pkexec) password prompt.
- If Flatpak or Flathub is missing, OpenCrate offers to set them up.
- **Installed** lists Flatpak (user and system), Snap, distribution packages that have a menu entry, and your own launchers (often AppImages).
  - Update, reinstall and remove work for each source. "Update everything" runs a full system upgrade with your package manager.
  - **Removal safety:** before removing a distribution package, OpenCrate does a dry run. If other packages (for example parts of your desktop) would be removed too, it stops and tells you instead.
  - Your own launchers, and the AppImage behind them, are moved to the Trash, not deleted.
- **Leftovers** searches `~/.config`, `~/.local/share`, `~/.cache`, `~/.local/state` and Flatpak's `~/.var/app`, and moves what you pick to the Trash.
- **Auto-update groups** work for Flatpak apps.
- **Flathub install counts** replace Chocolatey download counts on Linux, refreshed weekly from flathub.org.

### The Linux catalogue

- **273 apps** (184 Flatpaks, 36 distribution packages, 53 publisher downloads with clear instructions) plus 30 browser extensions. Every Flatpak ID was checked against Flathub.
- Windows-only apps were replaced with the closest Linux tool, and the card explains what it stands in for. For example: Notepad++ → Kate, Paint.NET → Pinta, MSI Afterburner → LACT, Fan Control → CoolerControl, WinDirStat → Disk Usage Analyzer, Rufus → Impression, Equalizer APO → Easy Effects, AutoHotkey → Input Remapper, BlueStacks → Waydroid and Windhawk → Extension Manager. Timeshift fills the System Restore role.
- New Linux essentials: Bottles, Wine, Lutris, Heroic, ProtonUp-Qt, Protontricks, MangoHud, GameMode, Flatseal, OpenSnitch, GUFW, Distrobox, the NVIDIA driver, Mesa Vulkan drivers, GNOME Firmware and more.
- **New category: Linux distributions.** Distrochooser (a questionnaire that recommends distributions), DistroSea (try distributions in your browser), DistroWatch, and 18 distributions from beginner-friendly to DIY. The cards open each project's website.
- **18 Linux guides**, such as choosing a distribution, Flatpak or distribution packages, gaming, running Windows apps, drivers and staying up to date. Linux resources include the ArchWiki, Flathub, ProtonDB, Are We Anti-Cheat Yet?, Linux Journey and AlternativeTo. Starter profiles are rebuilt for Linux.

### Linux tune-up (replaces Windows Tune-up on Linux)

- **Clean up & free space:**
  - Locations: thumbnail cache, app caches in `~/.cache` (files changed in the last hour are skipped), Trash, unused Flatpak runtimes, package download cache, packages that are no longer needed, system logs older than two weeks, crash dumps, and old Snap revisions.
  - Your package manager and systemd do the system clean-up; OpenCrate never deletes files there itself.
  - Scheduled automatic clean-up only touches locations that need no password.
- **Optional settings for your distribution.** Each option shows only on the distributions and desktops it applies to:
  - system snapshot (Timeshift/Snapper), add Flathub, turn on the firewall, automatic security updates, weekly SSD trim and multimedia codecs
  - RPM Fusion (Fedora), faster dnf/pacman downloads, weekly pacman cache clean-up
  - GNOME privacy switches, hiding Ubuntu Pro adverts and Ubuntu crash reports
  - a cap on journal size, swappiness, and removing unused Flatpak runtimes

  Reversible options can be undone. OpenCrate never turns off updates or the firewall.
- **Customise preferences:** live switches for GNOME (dark style, battery percentage, clock seconds and weekday, window buttons, hot corner, animations, Night Light, tap to click, natural scrolling, mouse acceleration, centred windows, hidden files) and KDE Plasma (Breeze Dark, single click, animations, Night Color). No password needed.
- **DNS** switching through NetworkManager, and **power profiles** (Power saver / Balanced / Performance) through powerprofilesctl.

### Linux tune-up: system monitor, startup apps, services and repairs

These new tabs are modelled on the tools Linux users already reach for (Stacer, Mission Center, GNOME Tweaks, Ignition), gathered in one place:

- **System monitor:** live charts for processor (with per-core bars, clock speed and load), memory and swap, each graphics card (AMD/Intel through the kernel, NVIDIA through nvidia-smi), network and disk activity. It also shows every temperature sensor and fan the kernel exposes.
  - It reads `/proc` and `/sys` directly, so it works the same on every distribution.
  - It refreshes every two seconds only while the tab is open, and stops when you leave the tab or minimise the window.
- **System specs:** distribution, kernel, desktop, device, BIOS, processor, memory, graphics, drives, storage usage and battery health, with a **Copy system specs** button for forum posts and bug reports.
- **Processes:** a Task Manager–style list (processor share and memory) with search and sorting.
  - **End** and **Force** work only on your own programs. System services, other users' processes, OpenCrate itself and anything that would break your desktop session (GNOME Shell, KWin, Plasma, Xwayland, PipeWire and similar) are protected.
- **Startup apps:** see and switch off what starts when you sign in. System entries are turned off with a standard per-user override, so they can be turned back on at any time. Entries you or your apps added can also be removed (to the Trash).
- **Background services:** a short list of optional services many people never use. It includes Bluetooth, printing, network printer and device discovery, mobile modems, wait-online at boot, SSH and Samba servers, Docker, libvirt, TeamViewer/AnyDesk, web and database servers, media servers, and GNOME's file indexer.
  - Network-facing services are marked.
  - Core services are never listed.
- **Repair & maintenance:** the documented fix for common problems, one click each:
  - **Debian/Ubuntu:** finish interrupted installs (dpkg --configure -a, apt --fix-broken), refresh sources.
  - **Fedora:** rebuild the RPM database, distro-sync.
  - **Arch:** fix keyring errors (including the Manjaro, EndeavourOS and CachyOS keyrings), remove a stale pacman lock, pick the fastest mirrors with reflector.
  - **openSUSE:** zypper verify.
  - **Everywhere:** repair Flatpak, refresh the app menu, rebuild the font cache, restart the sound system (PipeWire), restart networking, check for firmware updates (fwupd).
  - **Desktop restarts:** Plasma and Cinnamon.
- **More optional settings:** compressed RAM swap (zram) for Debian/Ubuntu and Arch, an 80% battery charge limit on laptops that support it, and automatic daily Flatpak updates. Also: emptying old Trash and temporary files automatically (GNOME), faster shutdown, more file watchers for developers and sync apps, and 32-bit packages for Steam and Wine (Arch multilib, Debian i386).
- **More preferences:**
  - **GNOME:** larger text, folders first, volume above 100%, workspace options, automatic sleep when plugged in, lock-screen notifications, week numbers.
  - **Ubuntu dock and desktop icons:** always show the dock, panel mode, click to minimise, Trash and drives in the dock, Home and Trash on the desktop.
  - **KDE Plasma:** Baloo file indexing, blur, wobbly windows, automatic screen lock, lock after sleep.
  - **Cinnamon (Linux Mint), new:** dark style, clock seconds and date, Night Light, touchpad and mouse options, hidden files, and desktop icons.

### Linux interface fixes

- **Rail layout:** the focus-view (eye) button and the publisher-site ↗ button now sit on the right of each row, next to "Click to add", instead of overlapping the app name. This also affected Windows. Browser plugin rows in Rail now line up too.
- **Linux distributions category:** it now appears at the top of the category list, including in Simple mode. "PC essentials" is called "Linux essentials" on Linux.
- **Installed app cards on Linux:** they show their real source (Flatpak, distribution package or your own launcher) instead of "WinGet package".

### App, packaging and updates

- **Linux packages:** AppImage, `.deb` and `.rpm` (x86_64), built by a new `build-linux` GitHub Actions job with `SHA256SUMS-linux.txt`. `npm run dist:linux` builds them locally.
- **`start-opencrate.sh`** runs OpenCrate from source on Linux and installs dependencies on first run.
- **Self-update on Linux:** the AppImage replaces itself; `.deb`/`.rpm` updates install through pkexec. Every download is checked against the published SHA-256 before use.
- **Shortcuts (Settings → Shortcuts):** on first run, OpenCrate adds a desktop shortcut (Linux packages never create one, unlike the Windows installer), and adds itself to the app menu when running as an AppImage. Each can be switched off, and on GNOME OpenCrate can also be pinned to the dock. A moved AppImage gets its shortcuts updated; uninstalling removes them. The .deb and .rpm already put OpenCrate in the app menu.
- **"Check for updates when I sign in"** writes `~/.config/autostart/opencrate.desktop`. The system tray, desktop notifications and the activity console work as on Windows.
- **Uninstall OpenCrate** on Linux removes the package (or moves the AppImage to the Trash) and then deletes its data.
- **Health Check** on Linux adds Linux distribution, Flatpak and administrator prompts (polkit), and checks the Linux catalogue and files.
- Not available on Linux (hidden there): MPO, the Ultimate power plan, custom install folders, browser-extension installs (they link to each browser's store) and moving the data folder.
- Greek and Spanish translations cover all the new Linux text.

### Testing

- New Linux test suites cover distribution detection and parsing for every family, the generated root scripts (syntax-checked for each family), end-to-end runs with fake pkexec and package managers, and the Linux interface.
- The security fuzz test now also runs against the Linux backend with hostile package names, paths and URLs. No hostile text reached a shell command unquoted.
- All Windows test suites still pass.

## 1.5.9 — Trust & safety for downloads, sorting & filters, focus from the install list, 113 new apps

### Why Windows warns about OpenCrate, and what changed

The blue **"Windows protected your PC"** screen appears because OpenCrate's installers are **not code-signed**. Microsoft Defender SmartScreen then has no publisher to go by, and every new release starts with no reputation. It is a "we don't know this file yet" warning, not a virus detection. Since 2024, no certificate type gets an instant pass, but signed releases build reputation for the publisher across versions. Smart App Control on Windows 11 **blocks** unsigned apps outright. Full details and options: `docs/WINDOWS-TRUST.md`.

- **Signing-ready release pipeline.** GitHub Actions signs the installers, OpenCrate.exe, the uninstaller and the bundled DLLs as soon as signing secrets are added: Azure Artifact Signing, or a certificate file.
  - When signing is configured, a release with any unsigned or untimestamped file is stopped before publishing.
  - Without secrets, builds still work and show a clear "unsigned build" warning.
- **`npm run dist:win:signed`** builds and signs on your own PC with a certificate from the Windows certificate store, such as a cloud signing certificate or USB token. It checks every signature, writes `SHA256SUMS.txt`, and with `-Publish` uploads to the GitHub release.
- **The updater checks signatures.** Once your copy of OpenCrate is signed, an update must be signed by the same publisher; anything else is deleted before it can run. Unsigned copies keep the existing SHA-256 check.
- **Health Check: Code signature** shows whether OpenCrate.exe is signed and by whom, and fails only if a signature is broken (an altered file).
- **WinGet manifests** for OpenCrate are generated with every release (`Vasilakious.OpenCrate`). Once listed, `winget install Vasilakious.OpenCrate` installs with no SmartScreen prompt.
- **Release notes and README** now explain the warning in plain words: how to continue safely, how to check the fingerprint, VirusTotal, and Smart App Control.
- Executable details now include copyright and trademark fields. `package.json` no longer wrongly says "MIT"; it points to the real proprietary freeware LICENSE.
- **README "Updating OpenCrate"** described manual updates; it now describes the built-in updater.

### Sorting and filters

- **Sort the catalogue** next to the search box: *Most popular* (default), *Chocolatey downloads*, *Name*, *Publisher* or *Category*. The arrow button reverses the order (high → low / low → high, A → Z / Z → A).
  - *Most popular* uses OpenCrate's own researched estimate of how widely each of the 344 apps and plugins is used. Well-known apps without Chocolatey statistics, such as Chrome, Steam or WhatsApp, still rank where they belong. Ties fall back to Chocolatey downloads, then name.
  - The order holds in every category and every combination of categories. For example, Gaming + Media starts with Steam, then VLC.
  - *Chocolatey downloads* puts apps without a Chocolatey package last in both directions. It is unavailable while download counts are turned off in Settings.
- **Filters** (with a count badge) combine with categories and search:
  - **Price & licence:** open source, free, free with paid extras, paid or trial.
  - **How it installs:** one-click, publisher download, browser plugins.
  - **Show:** no account needed; hide apps already on this PC; hide apps with a caution note.
  - *Reset filters* and the empty-list *Clear filters* button undo them.
- Your sort and filters are remembered. The Installed view keeps its own list and hides these controls.

### Safety and stability checks

- **Memory:** a new stress test repeats everyday actions 40 times: views, categories, search, focus view, the plan, a flooded console and toasts. Heap, page elements and event listeners stayed flat. The background process was also called 1,000+ times per handler with no growth.
  - Long-running installs are now bounded so they never grow without limit: install history (newest 200 groups / 500 items each), the update log (trimmed past 256 KB) and the signature cache.
- **Fixed: a quoting weakness in PowerShell commands.** PowerShell also treats typographic quotes (‘ ’ ‚ ‛) as quote marks. A program whose name contained one could end a quoted value early in commands OpenCrate runs, such as uninstall and leftover scans. All such quotes are now escaped.
- **Security fuzz test:** all 80 background requests were called about 5,000 times with hostile input: PowerShell/cmd injection, path traversal, unusual URLs and huge strings. No hostile text reached a command line, no file outside OpenCrate's data was touched, and requests from anything other than OpenCrate's own page are refused.
- **Display safety test:** hostile program names, versions, release notes, history and leftover paths are shown as plain text; nothing from them runs.
- **Hardened packaged app (Electron fuses):** the signed OpenCrate.exe can no longer be used as a general script runner. `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` and `--inspect` are disabled, and the app only loads from its own package. This matters once releases are signed: malware sometimes abuses signed Electron apps this way, which would damage OpenCrate's reputation.
- The page's Content Security Policy now also blocks frames, form submissions and workers.

### Other changes

- **Fixed: "OpenCrate could not start its uninstaller".** The uninstall button ran a hidden PowerShell script from the Temp folder with `-ExecutionPolicy Bypass`, a pattern security software and Windows policies often block.
  - With the .exe version and *Remove program files* ticked (the default), OpenCrate now opens its own Windows uninstaller directly, the same one Windows Settings uses. No PowerShell is involved, and your *Keep my user settings* choice is passed on.
  - Data-only cleanup and the .msi version still use the cleanup script. It now starts in a way execution policies don't block, without the suspicious switches, and if Windows still blocks it the error message shows the reason.
- **Uninstalling from Windows Settings can now remove your settings.** It used to always leave `%APPDATA%\OpenCrate` behind. The uninstaller now asks *"Also remove your OpenCrate settings, history and logs?"*. Updates, reinstalls and silent uninstalls never ask and always keep them.
- **Settings cards are always fully rounded.** Previously, cards in a section joined into one box. When Simple mode or the settings search hid some of them, cards in Interface, Updates & automation and Background were left with only their top or bottom corners rounded. Each card is now its own rounded box with a small gap.
- **Simple mode has no top header.** It only held the "?" button; guides are in the sidebar. The pages now use the full height. The header comes back only while it has something to show: an installed-apps scan, a hidden installation plan, or an OpenCrate update.
- **Installation list → focus view.** Clicking an app's icon in the installation list opens its card in focus view, in every layout, so you can look it over again without leaving your list. Starting an install or update from a focus window closes it, so the progress console is visible.
- **113 new apps** (313 in total), every WinGet ID checked against the WinGet package index:
  - **PC essentials:** Zen Browser, Mullvad Browser, Waterfox, ONLYOFFICE Desktop Editors, NanaZip, Notion, Logseq.
  - **System utilities:** UniGetUI, Revo Uninstaller, Autoruns, Process Explorer, Greenshot, Flameshot, AutoHotkey, Open-Shell, ExplorerPatcher, Windhawk, Twinkle Tray, TranslucentTB, f.lux, Lively Wallpaper, HWMonitor, CrystalDiskMark, Czkawka, LockHunter, Process Lasso, AnyDesk, Recuva, MEGA Desktop App, NAPS2.
  - **Privacy & security:** Malwarebytes, simplewall, Portmaster, Proton Pass, Proton Drive, Gpg4win, privacy.sexy, Ente Auth, Windscribe, Sandboxie-Plus.
  - **Communication:** Slack, Element, Ferdium, Mumble, TeamSpeak 3, Mattermost, Viber, Proton Mail, Betterbird, eM Client, Mailspring.
  - **Media players & libraries:** mpv.net, XnView MP, ImageGlass, IrfanView.
  - **Creative tools:** Shotcut, Kdenlive, DaVinci Resolve, darktable, RawTherapee, FreeCAD, Figma, Upscayl.
  - **Developer tools:** JetBrains Toolbox, Cursor, VSCodium, Zed, Sublime Text, Postman, Bruno, DBeaver Community, HeidiSQL, PuTTY, Neovim, PowerShell 7, Windows Subsystem for Linux, Rust (rustup), Java JDK 21 (Temurin), Podman Desktop, Ollama, LM Studio, Godot Engine, Unity Hub.
  - **Streaming & media servers:** Plex Desktop, Plex HTPC, Streamlabs Desktop.
  - **Music & audio:** Deezer, Plexamp, MuseScore Studio, LMMS, REAPER, Exact Audio Copy, SoundSwitch, Voicemeeter Banana.
  - **Gaming & modding:** itch, Amazon Games, GeForce NOW, Minecraft Launcher, Parsec.
  - **Emulators & Android:** ScummVM, DOSBox Staging, mGBA, ES-DE.
  - **Books & reading:** Zotero, Sigil, Okular.
  - **P2P & downloads:** Nicotine+.
  - **Drivers & components:** Display Driver Uninstaller, NVCleanstall, K-Lite Codec Pack Standard, Java Runtime 21 (Temurin), Microsoft Edge WebView2 Runtime, Visual C++ 2013 Redistributable (x64).
- Plex's existing catalogue entry now installs Plex Media Server through WinGet instead of a manual download.

## 1.5.8 — Broken app entries, leftover cleanup, compact tune-up, browser plugins, Monkey mode

- **Fixed: some installed apps were not recognised.** Catalogue apps were matched only by WinGet ID or by an exactly equal name, so older or differently named copies — "WinDirStat 1.1.2", "WinRAR 7.23 (64-bit)", "CPUID CPU-Z 2.10" — showed as not installed when WinGet could not link them to a package (common for old versions, or when WinGet is unavailable). Matching now ignores version numbers, architecture tags, bracketed text and a leading publisher name; names shared by two catalogue apps are never matched this way.
- **Portable copies.** Apps with no uninstall entry are now found through their Start-menu shortcut (only when the program file exists). Their cards say *Portable · found in Start menu* and offer **Run**.
- **Apps that are listed but not really installed.** Windows lists programs from their uninstall entries, so deleted apps and half-finished uninstalls leave entries that "could not find the uninstaller".
  - The installed scan now checks every entry: is the uninstaller file still there, does Windows Installer still know the MSI product, is its cached `.msi` in `C:\Windows\Installer` still present? Broken ones are marked **Broken entry**.
  - **Remove** on a broken entry clears it — the uninstall key and, for MSI programs, Windows Installer's product, feature, upgrade-code and per-user records (what Microsoft's Program Install and Uninstall troubleshooter cleans). Every key is exported to a `.reg` backup first; program files are not touched. Then OpenCrate offers its leftover scan.
  - **Fix broken entries (N)** opens a list where you choose which ones to clear (one administrator prompt for all of them).
  - If OpenCrate flags something that is not really broken, **Not broken** (in that list, or *Not broken?* on the card) stops flagging it. These are kept under *Marked as not broken*, where **Undo** puts any of them back.
  - If an uninstaller finishes but the app is still listed (or Windows Installer answers error 1605), OpenCrate offers to clear the leftover entry, with *Keep* for when you cancelled on purpose. It only allows this for broken entries or after the real uninstaller has been tried.
- **Fixed: "Remove" seemed to do nothing for apps not managed by WinGet.** The publisher's uninstaller was started hidden, so its wizard — or Windows Installer's prompts — never appeared and OpenCrate waited forever. Uninstallers now start visibly, and the console no longer says "Preparing Windows Package Manager…" for them.
- **Apps that come back.** Cards of apps that reappear after you removed them say so, and **What puts it back?** lists services, scheduled tasks and start-up entries that mention the app or its publisher (read-only), with shortcuts to Services, Task Scheduler and Startup apps.
- **Autodesk Genuine Service.** Its uninstaller refuses to run while two licensing files exist, and Autodesk reinstalls it while any other Autodesk product is installed. OpenCrate now lists those products if there are any; otherwise it moves the two files to the Recycle Bin and runs the uninstaller.
- **Icon buttons and Run.** Installed-app cards use a wrench (Repair), trash can (Remove) and arrow (Update, highlighted when an update is available). Windows Settings stays a text button. A new **▶ Run** button starts the app, matched through its Start-menu entry (desktop and Store apps).
- **Compact Windows tune-up.** Optional settings & apps now uses two boxes, *Essential* and *Advanced*, with one slim row per tweak instead of a large card each. Only the low/medium/high risk badge remains, smaller.
  - In Simple mode, while Advanced is hidden, the essential tweaks fill the whole width. *Show advanced tweaks* puts Advanced in the right half; *Hide* puts it away again.
  - Clean up & free space and Settings use the same single-box style. Spacing is tighter across all layouts.
  - Each row has an 👁 button that opens it in focus view for more detail.
- **Focus view (👁).** The eye — now a clearer outlined button that turns green on hover — on app cards, tweaks and cleanup items now pops that item out into its own centred window over a blurred background, with full descriptions, details and companion picks. Everything in it works as on the card; close with ×, Esc or a click outside. The other cards no longer stretch when one is opened.
- **Browser plugins are easier to find.** The *Browser plugins* category now also shows in Simple mode, and the companion picks of Chrome, Brave, Vivaldi and Edge have an *Add to browser* button next to each supported plugin.
- **App card details (👁).** Every app card has a *More details* eye that opens it in focus view: install source, website, full download count, tags, notes and — even in Simple mode — the companion picks for that app.
- **Leftovers from removed apps.** After an uninstall, OpenCrate offers to look for what was left behind in AppData, ProgramData, Program Files, Program Files (x86) and the registry (per-user, machine-wide and 32-bit views), including orphaned uninstall entries.
  - It refuses to scan apps that still appear to be installed, skips folders another installed program uses, and never matches generic names such as *Microsoft* or *Common Files*.
  - Nothing is removed until you tick it. Your own data is pre-ticked; machine-wide items need one administrator approval.
  - Folders go to the Recycle Bin; registry keys are exported to a `.reg` backup first (*Open backups folder*).
  - The last 25 uninstalls are listed under Clean up → *Leftovers from removed apps…*.
- **Automatic cleanup: ask first or clean silently.** New setting (also in a small pop-up next to the cleanup scan). *Ask me first* (default) opens OpenCrate with a reminder showing how much can be freed, with *Clean now*, *Remind me tomorrow* and *Skip this time*. *Clean without asking* keeps the old silent behaviour. While OpenCrate is running in the background, the schedule is checked every hour.
- **Add browser plugins to your browser.** 24 plugins now have *Add to browser…*. OpenCrate writes the browser's own per-user "external extension" entry pointing to the plugin's official Chrome Web Store listing, for Chrome/Brave/Chromium and Edge. The browser asks you to enable it on its next start, so nothing is switched on silently; *Undo* removes the entry. Firefox has no such mechanism, so it still opens the project page. Store IDs were checked against the store.
- **🐵 Monkey mode.** A Settings-only switch that explains tweaks, cleanup locations, Windows switches and the trickier settings as if you were five.
- **Dock is the default layout** for new installs. Classic is still available in Settings → Appearance; existing users keep their saved layout.
- **Ctrl + R** rescans installed apps (and updates, if already checked). Rebindable like the other shortcuts.
- **yt-dlp** added to the catalogue (P2P & downloads), with a note to pair it with FFmpeg.
- **Update window icon.** The OpenCrate crate now tumbles inside a still box while updating, instead of the whole box spinning. With reduced motion it gently bobs instead.

## 1.5.7 — Built-in updates fixed, update progress window

- **Built-in updates now install properly.** The 1.5.5/1.5.6 updater handed the downloaded installer to a hidden PowerShell started with an encoded command. Antivirus tools commonly block that pattern, so OpenCrate closed and nothing was installed. It also ran the installer silently, without update mode.
  - OpenCrate now re-checks the installer's SHA-256 and, as it quits, starts the installer itself in update mode, the same way electron-builder's own updater does. No PowerShell, scripts or console windows are involved.
  - The installer waits for OpenCrate to close, shows its progress window, updates the existing installation in place and reopens OpenCrate.
  - Each attempt is logged in `updates\update-log.txt`.
  - Tested by updating from the fixed 1.5.5 build to 1.5.6.
- **OpenCrate reopens after updating.** electron-builder's installer only honours "run after install" in silent mode, so after a visible update OpenCrate stayed closed. A small installer hook (`build/installer.nsh`) now reopens OpenCrate as the signed-in user when the installer is started by OpenCrate's updater. Normal installs and silent install-on-quit are unaffected. MSI updates open the MSI wizard, whose last page has "Run OpenCrate" ticked.
- **Update window** with Download → Verify → Install → Reopen and a live progress bar for the download and verification steps. The topbar update button opens it directly.
- **Failed installs are reported.** If an install doesn't finish, the next start says so. The update window then shows the log, with *Try again* (no new download) and *Open release page*. If OpenCrate somehow doesn't close within 20 seconds, the window explains what to do instead of leaving you waiting.

## 1.5.6 — New logo, auto-update groups, background mode, clearer tune-up warnings

- **New logo** across the app, the window and taskbar icon, the installer, the notifications and the README image. The small icon sizes (16–48 px) use a tighter crop so the C and the box stay readable in the taskbar.
- **Taskbar icon fix.** OpenCrate looked for its window icon in `assets/`, outside `src/`. Installed builds only package `src/`, so the window had no icon of its own. The icon now ships inside `src/assets/`, and Health Check covers it.
- **Auto-update groups** (Installed → Updates → *Auto-update groups*).
  - Create named groups of installed apps (for example "Browsers" or "Gaming") that update on their own, daily or weekly.
  - Each group can be paused, edited, deleted or run with *Update now*, and shows when it last ran and what it updated.
  - Updates run silently through WinGet in the background, never installing anything new, and are skipped if another install is running.
  - A Windows notification summarises what was updated.
- **Keep running in the background** (Settings → Background → *When I close the window*).
  - The default is still quit. With *Keep running in the background*, the × button hides OpenCrate in the hidden icons area of the taskbar.
  - Its icon there opens OpenCrate, runs the groups now, or quits.
  - When OpenCrate starts with Windows in this mode, it can stay hidden (*Start hidden when Windows starts*, default on).
- **Windows tune-up warnings.**
  - Advanced tweaks now sit under a distinct warning.
  - In Simple mode, that warning fills the Advanced column, with a *Show advanced tweaks anyway* button, instead of leaving it empty.
  - "Before you apply" is shorter, calmer, and has its title centred beside the text.
- **Installer (.exe) lets you choose where to install.** The NSIS installer is now assisted: you can pick installing for yourself or for everyone, and the install folder. Built-in updates pass `--updated`, so an existing installation is updated in place. The MSI keeps its current wizard; electron-builder's MSI target has no folder-selection page.

## 1.5.5 — Simple mode, download counts, built-in updates

- **Simple or Advanced, chosen on first start.** Before the welcome guide, OpenCrate asks how much it should show. You can switch any time in Settings → Interface. People upgrading from an earlier version start in Advanced, which is what they already know.
  - Simple mode shows eight core categories (the rest sit behind **More categories**). App cards show only the icon, name, a two-line description, the download count and Add.
  - It hides "Strength" notes, tags, companion picks, package labels, the WinGet badge and breadcrumbs.
  - It drops Free & open library and the Discord shortcut from the sidebar, and shows only four quick profiles.
  - Windows tune-up shows the Essential tweaks only, with a note saying how many more Advanced mode has.
  - Settings shows only the everyday options.
  - The welcome guide adapts: Simple mode gets 8 steps, Advanced gets 9.
- **Download counts.** App cards can show a download count (for example "⬇ 9.9M"). WinGet doesn't publish download numbers, so the figure is the app's Chocolatey community package downloads, all versions combined. Hovering the badge says exactly that.
  - 134 apps are mapped to their Chocolatey package. A count is only shown when the package title matches the app.
  - Counts are refreshed weekly in the background and cached. You can turn them off in Settings → Interface (default: on).
- **Built-in OpenCrate updates.** OpenCrate now downloads and installs its own updates; you don't need to visit GitHub.
  - The installer is fetched from the official GitHub release, only over HTTPS from GitHub's download hosts. It is checked against the SHA-256 digest GitHub reports for the asset, or against the release's new `SHA256SUMS.txt`.
  - A mismatched or unverifiable installer is deleted and never run. The fingerprint is checked again right before the installer starts.
  - OpenCrate then closes, updates silently and reopens. The .exe installer is used for .exe installs and the .msi for .msi installs.
  - New setting **Automatic OpenCrate updates**:
    - *Download and install automatically*: downloads in the background. Use "Restart to update", or it installs when you close OpenCrate.
    - *Notify me, then install with one click* (default).
    - *Only when I check*.
  - Beta releases are opt-in.
  - A **Restart to update** / **Update available** button appears at the top of the window.
  - Running from source still points you to git or the release page.
- **Release workflow.** It now publishes `SHA256SUMS.txt` with each release, and uploads only the OpenCrate installers (not electron-builder's internal uninstaller .exe).
- The welcome guide now places its dialog on the roomier side when a highlighted area leaves no gap, so it no longer covers the last step in longer languages.

## 1.5.4 — Scrollable dock plan, keyboard shortcuts, pop-up toggle, refreshed guide

- **Dock layout plan:**
  - The plan row is wider and scrolls left and right. A slim scrollbar in the app's colours sits along the bottom of the list, and the mouse wheel scrolls it sideways.
  - Soft fades show when more apps are off either edge, and every app's × can be reached.
  - The real cause: a base style hid the plan's scrollbar, so the apps pushed past the edge were unreachable.
  - **Remove all / Undo** now has its own centred segment between the counter and the install button.
- **No more icon flicker.** When you add or remove an app, OpenCrate reuses the icon it already loaded instead of restarting the favicon lookup that briefly showed the letter placeholder. Icons that couldn't be found aren't requested again on every redraw.
- **Pop-up messages toggle** (Settings → Interface) for the bottom-right messages such as "Firefox added to your plan". When it's off, warnings and errors still appear.
- **Customisable keyboard shortcuts** (Settings → Interface).
  - Defaults:
    - **Ctrl+F** search (was Ctrl+K)
    - **Ctrl+1–4** for Explore, Windows tune-up, Free & open library and Guides
    - **Ctrl+,** Settings
    - **Ctrl+B** show/hide the installation plan
    - **Ctrl+Enter** choose install options
  - Click a shortcut and press a new combination. Backspace turns it off, and **Reset to defaults** restores all of them.
  - Clashes and combinations that would block normal typing are refused.
- **Welcome guide refreshed** (9 steps). It now covers search, the installation plan, the three Windows tune-up tabs (highlighted together) and the new Interface settings. The tune-up step previously pointed at a list that could be hidden behind another tab, so nothing was highlighted. The **Watch the guide** button moved to **About OpenCrate**.
- **Taskbar icon fixed.** The window now carries OpenCrate's icon explicitly. When run from source, Windows previously showed Electron's icon or a blank one. The .ico also includes classic bitmap frames for every small size.
- **Administrator note.** Customize preferences now says when OpenCrate itself is running as administrator. In that case admin changes, such as long file paths, apply without a Windows prompt.
- About OpenCrate now shows the real version number (it was stuck at 1.5.1).

## 1.5.3 — Tidier Settings, installation plan "Remove all", quieter app launches

- **Health check results can be collapsed.** Results now appear in a panel below the card with a **Show details / Hide details** button, so Settings doesn't stay stretched after a check.
  - If every check passed, the list starts collapsed.
  - If something needs attention, it opens with the failing checks listed first.
- **Settings buttons are centred.** "Run health check" and "Repair dependencies" now line up vertically with the card's title and description. Button labels are centred and stay on one line, including **Move data…**, which no longer wraps onto two lines.
- **Installation plan.** "Install plan" is now called **Installation plan** in all layouts.
  - A new **Remove all** button empties the plan in one click.
  - For eight seconds afterwards, the same button turns into **Undo**.
- **Quieter Discord launch.** Opening the community Discord, or a Stremio add-on link, now starts the app through Windows Explorer instead of as a child of OpenCrate. Previously Discord attached to OpenCrate's console window and printed its own startup messages there ("Quitting secondary instance", "Unable to move the cache: Access is denied", GPU cache errors), which looked like OpenCrate errors. They were harmless, and they no longer appear.

## 1.5.2 — Admin changes fixed, tune-up tabs, light-mode polish

- **Fixed: admin-level changes did nothing.** Two bugs:
  - **No administrator prompt appeared.** OpenCrate passed the whole tweak script to Windows on the command line. With several tweaks selected, that exceeded Windows' 32,767-character command-line limit, so PowerShell never started and no prompt was shown.
    - Scripts now go to a private temporary file. A short launcher checks the file's SHA-256 fingerprint before running it, so the file can't be swapped in the meantime. The file is deleted afterwards.
    - You'll now see **one** Windows administrator prompt per batch, or none if OpenCrate is already running as administrator.
    - The Clean up admin locations (Windows Temp, Prefetch, update caches) had the same bug and are fixed too.
  - **Switches wouldn't change, even when running as administrator.** Windows PowerShell 5.1 handled the list of settings as a single item, so reading and writing preferences silently failed. Fixed for preferences, tweaks and Undo.
- **Windows tune-up tabs.** Clean up & free space, Optional settings & apps, and Customize preferences are now tabs at the top, styled like the Installed tabs, so there's no more scrolling to the bottom.
  - The Clean up tab shows how much space it found, and the Optional settings tab shows how many tweaks are applied.
  - The arrow keys move between tabs.
- **Light mode:**
  - App icons that publishers draw on a solid black square (Battle.net, Blender, and others detected automatically) are repainted so the black becomes white and the logo keeps its colours.
  - The **O** in the logo is now white.

## 1.5.1 — WinUtil-style tweaks, live preferences, DNS & power plans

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

## 1.5.0 — multi-select categories, cleanup tools, driver & registry guidance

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

## 1.4.1 — light theme buttons, dock remove button, centred arrows

- **Light theme:** green buttons (Choose install options, Scan again, Save changes, Start installation and every other primary button) now use white text, with a darker green on hover. The ✦ icon on the companion picks bar is white on its green tile as well.
- **Dock layout:** the red × that removes an app from the dock now sits fully on top of the icons instead of being cut off by the edge of the dock. Same fix for the collapsed basket in Gallery.
- **Companion picks:** the arrow that flips when you open or close the menu is now drawn as a shape instead of a text character, so it spins in place around its own centre. Same for the Quick profiles arrow.

## 1.4.0 — layouts, completion alerts, light theme fixes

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

## 1.3.2 — Installed tabs: updates you choose, companion picks and history

- **Installed now has four tabs:** Apps, Updates, Companion picks and Installation history. All four stay inside the Installed category in Explore, and each tab shows a count.
- **Companion picks are back** for the apps detected on this PC, with the same add-to-plan and open-links actions as before.
- **Installation history is back** in its own tab, with group rename, update, repair, uninstall and delete.
- **Review updates before installing anything.** The Updates tab lists every app with a newer version, showing the installed and available versions side by side. Nothing is updated until you choose. Tick the apps you want (or click a row), then use **Update selected**, or update a single app with its own Update button. Select all and Clear selection are there for convenience. The confirmation lists exactly which apps and versions will change. The old "Update all available" button is replaced by **Review updates**, which opens this tab. The Updates tab is marked with a dot when updates are waiting.
- The search box under the categories filters whichever Installed tab is open: apps, updates, companion picks or history.
- Fixed: the companion picks and updates lists now use each app's catalog name and icon.

## 1.3.1 — full translation, one Installed section, one search

- **Full Greek and Spanish translation.** Every part of the interface is translated: navigation, Explore and the catalog (descriptions, notices, tags, companion picks), Windows tune-up, guides, the free library, Settings, About, dialogs, the welcome tour, status and error messages. Product, publisher and brand names stay in their original form. Translations ship with the app (`src/locales/`), so they work offline, apply instantly and send nothing to an online translation service. Switching language takes effect immediately and switching back restores the original English exactly. The raw activity-console log stays in English, because it shows WinGet and PowerShell output verbatim.
- **One Installed section.** "Installed apps" is gone from the sidebar. Installed is a highlighted category in Explore that shows installed apps as cards (catalog apps and other detected programs), with Scan again, Check for updates and Update all, plus installation history below the cards.
- **One search box** under the categories searches apps, publishers, tags, companion picks and installation history in every category, including Installed.
- **Scan in progress:** a highlighted banner under the search box and a pulsing pill in the top bar show while OpenCrate is scanning, so installed states are not mistaken for final.
- **Console:** minimizing moves the console straight down to the bottom of the window, keeping its horizontal position; restoring opens it upward from there.
- "Cancel process" is now "Cancel". "Not managed by WinGet" is centred beside its Remove button. The About page's "Stay connected" button labels are centred.
- Developer note: `tools/i18n/` holds the scripts that extract interface strings and build the locale files. See `tools/i18n/README.md` to update a translation or add a language.

## 1.3.0 — unified Explore and Installed apps

- Installed apps are now part of Explore. A highlighted **Installed** category, placed first in the category row, lists everything detected on this PC with the same scan, update, repair, uninstall, companion-pick and history tools. The sidebar's Installed apps entry opens this category.
- OpenCrate scans the PC when it starts. Catalog apps that are already installed show their version and **Repair**, **Update** and **Remove** buttons on the card instead of being added to the install plan. Installed apps are left out when a profile or companion picks are added, and are removed from the plan if a scan finds them.
- The whole card adds or removes an app from the plan; the separate Add to plan button is gone. Cards in the plan are highlighted.
- The X on the install plan now hides the panel completely so the workspace uses the full width; an Install plan button in the top bar brings it back.
- The card grid fits as many columns as the window allows (two on narrow windows, four or more on wide ones). Card footers line up, long text wraps instead of overflowing, and companion lists scroll inside the card.
- Simpler layout: a compact Explore header replaces the large banner, page titles are plain one-line headings, and the editor's starter strip, the "Curated, not crowded" sidebar note and category icons were removed.
- Settings: the Save changes bar is now at the top of the page and stays visible while scrolling.

## 1.2.6 maintenance (included in 1.3.0)

- Uninstalling OpenCrate now uses Windows Installer for MSI installs and the bundled uninstaller for EXE installs, confirms the cleanup has started before closing, shows its result on top of other windows and writes `%TEMP%\OpenCrate-uninstall.log`.
- Activity console: can be turned off in Settings (a compact progress bar is shown instead), minimized, and dragged anywhere on screen. Windows tune-up uses the same console.
- Fixed the layout drifting off-screen at interface scales below 100%.
- The installed-app list, updates and history refresh automatically after uninstall, repair, update or revert.
- uBlock Origin links to its official project page.
- Security, stability and performance fixes: IPC sender checks, navigation locked to OpenCrate's own page, single-instance lock, corrupt-data backup, bounded install log, crash-safe process handling and cleanup of stale temporary downloads.

## 1.2.5 — version-aware uninstall and resilient repair

- Inspect installed versions before Repair and Uninstall. Single-version uninstall passes `--version`; the explicit all-versions action passes `--all-versions`, rescans the package and attempts exact-version cleanup if WinGet leaves side-by-side entries behind. OpenCrate stops if a publisher uninstaller reports user cancellation instead of launching further uninstallers.
- Mark history entries uninstalled only after the WinGet inventory confirms that no matching version remains, or when a stored exact version has been removed. New install-history rows keep the detected package version and package source.
- Repair targets the selected exact version. If the normal publisher repair fails, OpenCrate verifies that same version is still available and attempts a forced reinstall to restore missing files and the registered uninstaller. It never silently substitutes the latest version.
- Recreate a missing recorded per-app destination only when the version-to-folder mapping is unambiguous; avoid reusing one recorded path for several installed versions, never pass an ambiguous saved path from the renderer, and reject drive-root/Windows-directory recovery paths.
- Keep qBittorrent 5.3.1 recovery behind its SHA-256 and detached PGP signature checks. Add regression tests for side-by-side uninstall remnants, exact-version repair, and safe path selection.

# Changelog

## 1.2.3 — installed scan repair, searchable history and per-app group destinations

- Restored the missing WinGet table parser used by installed and update scans; parsing uses header column offsets rather than whitespace splitting.
- Added confirmed deletion of an installation-history group without uninstalling or modifying installed software.
- Added search to Installed software and Installation history.
- Grouped installs now target a separate subfolder per application inside each selected group directory (for example `E:\GroupA\Firefox` and `E:\GroupA\OBS Studio`).
- Added consistent hover lift/highlight styling to library, tune-up, settings and folder cards.
- Reviewed app relocation: OpenCrate does not offer a safe universal move operation for existing desktop apps. The existing UI explains the supported Windows Store and publisher-specific alternatives; no risky folder move is added.

## 1.2.3 — emulation, Android and VR catalogue; whole-card interactions

- Added dedicated **Emulators & Android** and **VR & Mixed Reality** categories. Existing RetroArch, Dolphin, PCSX2 and PPSSPP entries now sit in the emulation category rather than general Gaming & modding.
- Added xemu (original Xbox), Xenia (Xbox 360), RPCS3 (PS3), Cemu (Wii U), Azahar (3DS), melonDS (DS), Vita3K (PS Vita), DuckStation (PS1) and Eden (Nintendo Switch 1). These are publisher/project downloads; OpenCrate does not distribute game images, BIOS, firmware or keys.
- Added BlueStacks 5, Google Play Games on PC, LDPlayer, MuMuPlayer, GameLoop, MEmu Play and NoxPlayer as Android gaming options. Google Play Games and GameLoop are clearly described as curated/game-focused platforms rather than general-purpose Android device emulators. Added Google’s Android Studio Emulator as a separate developer/testing option.
- Added SteamVR, Meta Quest Link, SideQuest, Virtual Desktop Streamer, ALVR, Meta VR Developer Hub, OpenVR Advanced Settings, fpsVR, XSOverlay, LIV and VRChat Creator Companion. Paid Steam/Quest app purchases and headset-side installs are called out separately from their Windows desktop components.
- Changed the Windows Tune-up navigation and walkthrough/apply icons to a tools symbol, distinct from stars and gears.
- Explore Tools app cards now respond across their full surface: normal clicks add/remove from the plan, browser-plugin cards open the project page, and nested buttons/companion controls keep their own action. Keyboard activation is supported, and text selection remains available.
- Free & Open Library cards now open their source when the card body is clicked; the source button remains as an explicit action. Text selection and nested controls are preserved.
- Settings cards that contain switches now toggle when their descriptive surface is clicked, while switch controls and text selection behave normally. Windows Tune-up keeps full-card selection behavior and preserves the separate Undo button.

## 1.2.1 — folder-group installs, WinRAR and Windows tune-up polish

- Fixed the protected Widgets taskbar fallback: Windows Settings is opened for the manual change, the raw PowerShell `UnauthorizedAccessException` is not shown as an app error, and no registry protection is bypassed.
- Rebuilt grouped installation as a folder-first assignment workflow. Users create and name a folder under a selected parent, assign currently unassigned WinGet apps, add another folder as required and cannot start until all eligible apps have exactly one created destination.
- Added monotonically named GroupA…GroupZ, GroupAA… directories, collision checks, custom folder naming and safe in-session renaming. Removing a group releases app assignments but leaves the empty directory on disk.
- Added WinRAR as a publisher-download catalogue option with RARLAB companion links for themes, custom-theme authoring, localized builds and official utilities; user-contributed binary add-ons are explicitly treated as potentially outdated.
- Fixed destructive Uninstall group hover text to remain red and removed the walkthrough popup's horizontal scrollbar while allowing the dialog to size naturally to each step's content.

## 1.2.0 — verified downloads, browser plugin catalogue and installed companions

- qBittorrent 5.3.1 now requires the expected installer SHA-256, expected detached-signature SHA-256 and a valid OpenPGP signature verified against the pinned primary-key fingerprint `D8F3DA77AAC6741053599C136E4A2D025B7CC9A2` before launching. The older v3.3.4-only key is not trusted for current releases.
- Added 30 curated browser plugins in a separate Browser plugins category. Entries open publisher/project pages for user review and are not install-queue items.
- Added 12 practical daily-use desktop apps, with checked WinGet IDs for Flow Launcher, EarTrumpet, Ditto, LocalSend and Obsidian; the rest use publisher links until their package IDs are confirmed.
- Added Installed Apps → Companion picks, filtered to catalogue apps that match the detected installed inventory.
- Completed installation plans now clear automatically. Cancelling a partially processed plan removes completed items while keeping the unfinished remainder.

## 1.1.5 — PowerShell reliability and installed-app scan compatibility

- Suppress PowerShell progress/verbose diagnostic streams, force UTF-8 output without a BOM and keep stdout/stderr separate so CLIXML progress records cannot corrupt JSON parsing.
- Changed reversible Windows Tune-up actions to a two-phase flow: capture and persist exact prior registry values (including value kind) before making any registry writes; make Undo available whenever a recovery backup exists.
- Restore original registry value kinds during Undo and verify successful operations instead of reporting success based on an unparsed output string.
- Handle Windows protection blocking the Widgets taskbar registry write without attempting to bypass UCPD/registry protections; open Windows Taskbar Settings and clearly report that manual action is required.
- Decode WinGet HRESULT exit codes and progressively retry Installed Apps scanning without optional switches (first `--include-unknown`, then `--disable-interactivity`) when an older App Installer version rejects them.
- Use a marker-framed PowerShell JSON protocol for uninstall-registry inventory to avoid mixing diagnostic output with data.


## 1.1.4 — Windows tune-up expansion and scaled guide layout
- Expanded Windows Tune-up with additional opt-in current-user inbox-app removals for Copilot, new Outlook for Windows and 3D Viewer.
- Improved welcome-tour spotlight/dialog positioning across interface zoom levels and viewport sizes; narrowed the first spotlight to one category chip.
- Improved Local Data path spacing and added DOAB, OpenStax and Europeana as legal book/learning discovery resources.

- Added nine reversible current-user Windows preferences for Spotlight content, Settings suggestions, welcome promotions, third-party recommendations, File Explorer query suggestions/recent items/sync notices, and taskbar controls. Each saves the previous registry state and can be undone from the tune-up card.
- Added optional current-user removals for Phone Link, Windows Maps, the Microsoft 365 app hub and the legacy Mixed Reality Portal. These are not automatically reversible; they are only removed when present for the current Windows user.
- Kept Windows Update, Microsoft Defender, Windows Firewall, Security Center and core Windows services outside the debloat actions.
- Fixed welcome-tour geometry at non-100% interface scales by compensating for the body's CSS zoom when placing the spotlight, scrolling targets and positioning the dialog. Full-width targets now get a centered dialog instead of pushing it to the far edge. Added viewport/resize reflow.
- Added visible spacing and a separate block treatment between the Local Data path and its explanatory status sentence.
- Expanded the Free & Open Library with DOAB, OpenStax and Europeana entries as legal academic/open-access and cultural-heritage book discovery sources. Z-Library is not linked because public U.S. Department of Justice filings describe it as an e-book piracy website offering copyrighted works without authorization; the catalog points users to legal alternatives instead.

## 1.1.3 — scan fix, group removal and security picks

- Fixed the installed-app scan crash by initializing the registry-uninstaller cache before any scan or uninstall request.
- Added a confirmed, interactive **Uninstall group** action to Installation History. It uninstalls only recorded, currently installed WinGet packages, updates their history status, and supports cancellation; publisher-download entries are not falsely treated as managed packages.
- Replaced the star-like icon in the “Curated, not crowded” sidebar note with a shield and the Windows tune-up navigation icon with a gear.
- Added Bitdefender Total Security and ESET HOME Security Essential as publisher-download antivirus choices, with subscription and notification caveats.

## 1.1.2 — package reliability and inventory maintenance

- Added a qBittorrent 5.3.1 direct SourceForge download path for the exact current WinGet manifest URL and SHA-256, with redirect restrictions, byte/percentage progress, hash verification, cancellation and interactive installer launch. The same verified path is used for qBittorrent 5.3.1 updates; later versions use WinGet until their manifest is reviewed.
- Added an installer-URL preflight for WinGet installs and updates. Definitive 404/410/server errors stop before download and offer the publisher page; HEAD-blocked or timed-out checks are logged as inconclusive and WinGet is allowed to continue.
- Added a shared download-phase inactivity watchdog for WinGet installs, updates and rollbacks, plus clearer SourceForge host detection from the actual installer URL rather than the publisher homepage.
- Audited current package manifests: WinSCP 6.5.5 and CrystalDiskInfo 9.8.0 also use SourceForge; 7-Zip 25.01 uses 7-zip.org, and MPC-BE's installer uses GitHub Releases. Added a package-download reliability audit document.
- Rebuilt Installed Apps inventory using WinGet plus the Windows uninstall registry, including package IDs discovered through the update list. Registry-only apps can launch a safely identified MSI/EXE uninstaller; unsafe or unavailable commands open Windows Installed Apps instead.
- Merged Installed Apps and installation history into one workspace with internal tabs, and retained update availability in the installed inventory.
- Added a verified OpenCrate local-data move with SHA-256 copy verification, an old-folder backup and restart activation. The in-app uninstaller also cleans tracked OpenCrate-owned backup folders.
- Added a warning when opening companion links without the required browser/app; extension store links open in the default browser and Stremio picks direct users to install Stremio first.
- Added a clear warning that moving existing Win32 application folders manually can break their shortcuts, services, updates and uninstall records. OpenCrate does not attempt an unsafe universal app-folder move.

## 1.1.1 — usability and maintenance fixes

- Fixed the installation confirmation appearing behind the installation-options window; the options window now closes while confirmation is shown and returns if the user cancels.
- Added an Uninstall action to Installed Apps. It uses WinGet's registered uninstaller in interactive mode and requires confirmation.
- Removed network and disk throughput metrics from the UI and code; the app-count progress indicator remains.
- Reworked the welcome tour into a side-positioned guide with a green spotlight around the active section. The tour scrolls the active workspace to its target and repositions on window resize.


## 1.1.0 — A clearer first run

- Added a brief six-step welcome tour shown automatically on first launch. Users can skip it at any point; completing or skipping stores a persistent completion flag so it does not appear on every startup.
- Added a one-time replay button under Settings → Help & Guidance. Replaying the tour does not turn it into a startup-every-time setting.
- Made Explore companion picks a prominent button-like call to action on catalog cards, with a clear count of available options and a supporting description.
- Changed the window layout to a fixed-height app shell: the sidebar and install-plan panel remain in place, while only the active workspace section scrolls. The right-side plan and sidebar scrollbars are hidden.

## 1.0.0 BETA

- Appearance preferences (theme, scale, text size, density and language) are now staged and only applied after Save changes.
- Navigating away from Settings with pending appearance changes asks users to Save & leave, Leave without saving, or Stay here.
- GitHub release checks are hardcoded to `Vasilakious/OpenCrate` and include prereleases, with semantic-version comparison for beta tags.
- Community Discord is hardcoded to `https://discord.gg/N3aQmxWYVr`; the app tries the Discord desktop protocol, then the web invite, with a copy-link fallback.
- Added Windows x64 NSIS EXE and MSI installer targets with desktop and Start Menu shortcuts. The EXE is a one-click per-user installer; the MSI is a per-user Windows Installer wizard. Both preserve the user data directory on ordinary installer removal.
- Added a Windows GitHub Actions release workflow to build installers and attach them to tagged prereleases or stable releases according to the tag.

## 0.5.0 — Maintenance, icons, books & system components

- Added an OpenCrate uninstall workflow that removes app-owned per-user data, Chromium session/cache data and logs; optional preservation keeps only interface, language, consent and saved-link preferences for a future redownload. Windows auto-start is disabled because the old program path is removed. Program-folder removal is guarded by an app-root identity check and runs after the app exits; a final Windows dialog reports success or a cleanup failure. Other applications installed from OpenCrate and user-selected install folders are intentionally left untouched. Previously applied Windows tune-up changes are not automatically reversed; reversible registry changes should be undone from Windows tune-up before uninstall if restoration is desired, and removed inbox apps must be reinstalled separately.
- Added an OpenCrate health check: validates release SHA-256 manifest coverage, runtime/package files, and (in source mode) launchers, dependency-repair scripts and icon assets; checks JavaScript syntax, catalog uniqueness and recommendation targets, package metadata, local data access, WinGet and the Electron runtime. Corrupted local settings are backed up before defaults are restored.
- Added a dependency repair script that reinstalls npm dependencies and the Electron runtime without removing user data. Program-file checksum failures require extracting a fresh release; they are not silently overwritten.
- App cards try several publisher-hosted favicon/logo paths over HTTPS and fall back to the existing letter mark when no usable icon is exposed. GitHub-hosted projects may display GitHub's favicon.
- Added publisher/WinGet source checks and clearer failures when a package disappears, is renamed/deprecated or the source is unreachable. Selected HEAD-blocked responses are retried with a minimal GET, and failed installs/updates offer the publisher page as a fallback.
- Added Books & reading tools: Thorium Reader, FBReader, KOReader, Koodo Reader and Kindle for PC; expanded legal/public-domain book and audiobook sources. Z-Library is not included because it is identified by U.S. authorities as an ebook piracy site.
- Added MediaInfo, LAV Filters, FFmpeg, Visual C++ runtime, .NET Desktop Runtime, legacy DirectX, OpenAL Soft and official GPU driver utility links. Corrected the MKV/AC3 guidance: MKV is a container; VLC includes its own decoders, while LAV Filters are an optional DirectShow component. AC3Filter is marked legacy (last listed release 2013).
- Added Vencord as an advanced Discord customization option with an explicit Discord Terms of Service and compatibility warning.
- Added a Community Discord button and settings field for the server invite. The button tries the desktop Discord protocol first, then the web invite, and copies the link if both fail.

## Earlier releases

See the README and previous release notes bundled with the earlier source ZIPs for 0.3.x and 0.4.0 changes.


## 1.0.0 BETA - Windows installer build hotfix

- Removed unsupported `win.publisherName` from the electron-builder v26 Windows options.
- Pinned electron-builder to 26.18.1.
- Split the EXE and MSI builds into explicit x64 target commands.
- Added a narrowly version-pinned npm install-script approval for `electron-winstaller@5.4.0`.
- Improved build-script output checks and troubleshooting guidance.

## 1.1.2 — 2026-11-25
- Added a download-phase inactivity watchdog for WinGet installers, upgrades and rollbacks; stalled downloads now fail with an actionable message instead of hanging indefinitely.
- Added a qBittorrent 5.3.1 direct SourceForge downloader using the exact WinGet manifest URL and SHA-256, with visible progress, redirect restrictions, hash verification, cancellation and interactive installer launch. The same verified path is used for qBittorrent 5.3.1 updates.
- Added a live installer-URL preflight for WinGet installs and updates: definitive 404/410/server errors stop before install and offer the publisher page; HEAD-blocked or timed-out checks are logged as inconclusive and WinGet is allowed to continue.
- Added SourceForge host detection in WinGet package metadata and a visible note for known slow SourceForge download routes.
- Hardened WinGet table parsing for ANSI output, BOMs, case variations and changing column spacing.
- Added Windows uninstall-registry inventory fallback and merged package IDs from the independent upgrade list so Installed Apps is populated even when WinGet's full-list output format changes.
- Added verified local-data relocation to a user-selected folder, with a retained old-folder backup and restart to activate the new path. The in-app uninstaller tracks and removes OpenCrate-owned backup folders as well as the active data folder.
- Added preflight warnings when browser extensions or app-specific companion links are opened before the host app is detected.
- Combined Installed Apps and installation history into one workspace with internal tabs.
- Kept third-party application files untouched when relocating OpenCrate's own data.
