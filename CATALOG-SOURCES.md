# OpenCrate 1.2.5 catalog and publisher notes

## Console emulation, Android gaming and VR tools

All emulator and VR desktop entries are publisher/project links (`manual: true`) rather than guessed WinGet IDs. Some entries link to Steam or a setup guide because installation/purchase occurs in the user's game client or on a connected headset. No ROMs, BIOS images, console firmware, product keys or paid headset apps are bundled.

### Emulation and Android

- xemu (original Xbox): https://xemu.app/docs/. The Windows build is a ZIP; the project requires compatible BIOS/MCPX/HDD files and documents use of legally owned console data.
- Xenia (Xbox 360): https://xenia.jp/download/. The official project distinguishes the sporadically updated Master branch from the more frequently updated Canary branch and warns against impersonator sites.
- RPCS3 (PlayStation 3): https://rpcs3.io/download.html. The project publishes Windows builds and setup/compatibility guidance; PS3 firmware should be obtained from Sony and installed as described by RPCS3.
- Cemu (Wii U): https://github.com/cemu-project/Cemu/releases. The upstream project provides Windows installer and portable release formats.
- Azahar (Nintendo 3DS): https://azahar-emu.org/ and https://github.com/azahar-emu/azahar. Community-maintained 3DS emulator with Windows builds; it is not affiliated with Nintendo.
- melonDS (Nintendo DS): https://melonds.org/download/. The official page links Windows builds and also supports other platforms.
- Vita3K (PlayStation Vita): https://vita3k.org/download.html. Experimental project; check its compatibility list because not every game is playable.
- DuckStation (PlayStation): https://github.com/stenzek/duckstation/releases/tag/latest. Provides Windows x64 and ARM64 builds; the project requires a user-supplied PlayStation BIOS image.
- BlueStacks 5: https://www.bluestacks.com/. Publisher setup guide: https://support.bluestacks.com/hc/en-us/articles/360061525271-How-to-download-and-install-BlueStacks-5. BlueStacks' November 3, 2026 support note documents changes to new Android 11 and Nougat 64-bit instance creation from 5.22.288 onward.
- Google Play Games on PC: https://play.google.com/googleplaygames. Google describes this as a curated catalogue of supported Android games. Minimums include Windows 10 v2004, SSD storage, 8 GB RAM, four physical CPU cores, admin rights and hardware virtualization; requirements and market/game availability should be checked before installation.
- LDPlayer: https://www.ldplayer.net/. Listed as a publisher download; users should review optional installer choices and the current privacy information.
- MuMuPlayer: https://www.mumuplayer.com/download/. The publisher lists Windows and a separate Windows ARM beta channel.
- GameLoop: https://www.gameloop.com/en/. Tencent describes this as a supported mobile-game catalogue with game-specific PC controls and optimizations, not a general-purpose Android desktop device.
- MEmu Play: https://www.memuplay.com/us/download.html. The publisher offers Windows builds and explicitly notes that the free software may contain advertisements.
- NoxPlayer: https://www.bignox.com/. The publisher warns users to download only from its official domain and says optional offers may appear in setup; decline unwanted offers. OpenCrate does not recommend disabling Windows security to run it.
- Android Studio + Emulator: https://developer.android.com/studio/ and https://developer.android.com/studio/run/emulator. Google describes the Android Emulator as a virtual-device testing tool included with Android Studio. This is a developer/testing option, not a gaming-first emulator; Google recommends 16 GB RAM for a comfortable setup.

### VR and mixed reality

- SteamVR: https://store.steampowered.com/app/250820/SteamVR/. Install/manage through the Steam client; OpenCrate opens the store listing instead of claiming to install a Steam library app.
- Meta Quest Link: https://www.meta.com/quest/setup/. Meta's PC app connects compatible Quest headsets to PC VR; check Meta's hardware requirements before setup.
- SideQuest: https://sidequestvr.com/setup-howto. The Windows desktop app manages headset apps/files/settings; sideloading requires headset setup and USB debugging approval where applicable.
- Virtual Desktop Streamer: https://www.vrdesktop.net/. The Windows Streamer is free; the standalone headset app is a separate purchase through the headset's official store. Headset and PC/network requirements are listed by the publisher.
- ALVR: https://github.com/alvr-org/ALVR/releases/latest. Open-source wireless PCVR streamer; keep the Windows streamer and headset client on compatible versions.
- Meta VR Developer Hub: https://developers.meta.com/vr/documentation/spatial-sdk/meta-quest-developer-hub/. Renamed from Meta Quest Developer Hub in 2026; Meta documents Windows/macOS device management, log capture, casting, SDK downloads and deploying apps.
- OpenVR Advanced Settings: https://github.com/OpenVR-Advanced-Settings/OpenVR-AdvancedSettings/releases/latest. Community-maintained SteamVR overlay and playspace settings.
- fpsVR: https://store.steampowered.com/app/908520/fpsVR/. Paid SteamVR performance overlay.
- XSOverlay: https://store.steampowered.com/app/1173510/XSOverlay/. Paid Windows/OpenVR desktop overlay.
- LIV: https://store.steampowered.com/app/755540/LIV/ and https://mrc-docs.liv.tv/intro. Free PCVR mixed-reality capture; integrated capture depends on game support for the LIV SDK.
- VRChat Creator Companion: https://vrchat.com/home/download and https://vcc.docs.vrchat.com/guides/getting-started/. Creator toolkit, not a general-purpose VR game launcher; requires compatible Unity tooling.

No current Xbox One/Series emulator is represented as a general Windows-ready option. xemu targets the original Xbox; Xenia targets Xbox 360. The catalogue intentionally avoids unsupported claims about newer Xbox generations and does not link to unofficial BIOS/ROM download sites.

## WinRAR and official customization resources

WinRAR is listed as a publisher-download option rather than using a WinGet package ID. RARLAB's live downloads page offers both the current stable release and beta builds; this avoids pinning a stale package manifest and lets users choose the build and language they prefer. The card identifies WinRAR as trialware and points to the official publisher page.

- Downloads, stable/beta builds and language versions: https://www.rarlab.com/download.htm
- Official toolbar themes: https://www.rarlab.com/themes.htm. RARLAB says to open the downloaded theme archive in WinRAR, then choose **Options → Themes**.
- Theme authoring instructions: https://www.rarlab.com/themes_new.htm
- Official language and developer utilities (UnRAR, UnRAR.dll, format description and RCVT): https://www.rarlab.com/rar_add.htm
- Licence terms: https://www.win-rar.com/winrarlicense.html?L=23. RARLAB permits a no-charge test period of up to 40 days; continued use requires purchasing a licence.

RARLAB warns that some user-contributed add-ons may be based on outdated code and miss security fixes. OpenCrate therefore links to official tools only and does not recommend downloading unverified community binaries.

## Daily-use Windows software

The following official project/publisher pages were added as practical options across utilities, file sharing, note-taking, document work and audio control. Exact WinGet package IDs are used only where they were independently checked; the other entries remain publisher-page links:

- Flow Launcher: https://github.com/Flow-Launcher/Flow.Launcher (WinGet package ID `Flow-Launcher.Flow-Launcher` checked in the Microsoft community manifests).
- EarTrumpet: https://eartrumpet.app/ (the official project README documents `File-New-Project.EarTrumpet`).
- Ditto Clipboard Manager: https://ditto-cp.sourceforge.io/ (the official project page documents `Ditto.Ditto`).
- LocalSend: https://localsend.org/ (the Microsoft community repository confirms `LocalSend.LocalSend` is available).
- Obsidian: https://obsidian.md/ (the Microsoft community manifest confirms `Obsidian.Obsidian`).
- QuickLook: https://github.com/QL-Win/QuickLook
- Files: https://files.community/
- Joplin: https://joplinapp.org/
- PDF24 Creator: https://tools.pdf24.org/en/desktop
- ScreenToGif: https://www.screentogif.com/
- FreeFileSync: https://freefilesync.org/
- KDE Connect: https://kdeconnect.kde.org/

The catalogue uses publisher pages rather than guessed WinGet identifiers for the additions whose package IDs were not independently validated.

## Browser plugin picks

The dedicated Browser plugins category includes 30 publisher/project pages. The selection covers content blocking, tracker and cookie controls, password integration, tab/session management, userscripts, custom styles, focus, reading, research and media controls. It intentionally does not install extensions automatically: browser stores can differ by browser/version and each extension's permissions should be reviewed by the user.

- uBlock Origin and uBlock Origin Lite compatibility / official store links: https://github.com/gorhill/uBlock/ and https://github.com/uBlockOrigin/uBOL-home
- KeePassXC Browser integration and supported browser instructions: https://keepassxc.org/docs/KeePassXC_UserGuide#_browser_integration
- SingleFile project and releases: https://github.com/gildas-lormeau/SingleFile
- Raindrop.io: https://raindrop.io/
- OneTab: https://www.one-tab.com/
- Tab Session Manager: https://github.com/sienori/Tab-Session-Manager
- Tampermonkey: https://www.tampermonkey.net/
- Stylus: https://github.com/openstyles/stylus
- Tabliss: https://tabliss.io/
- LeechBlock NG: https://www.proginosko.com/leechblock/
- NoScript: https://noscript.net/
- ClearURLs: https://github.com/ClearURLs/Addon
- Cookie AutoDelete: https://github.com/Cookie-AutoDelete/Cookie-AutoDelete
- Tree Style Tab: https://addons.mozilla.org/en-US/firefox/addon/tree-style-tab/
- Vimium: https://github.com/philc/vimium
- Auto Tab Discard: https://webextension.org/listing/tab-discard.html
- Read Aloud: https://readaloud.app/

Compatibility notes: full uBlock Origin is shown for Firefox, with a separate uBlock Origin Lite entry for current Chromium browsers that require Manifest V3. The official uBO Lite project links directly to its Chrome, Edge and Firefox store listings. KeePassXC-Browser requires the KeePassXC desktop app and explicit browser integration. Userscript managers such as Tampermonkey are advanced tools; only install scripts from trusted sources.

# OpenCrate 0.2 catalog review

This document records how the named reference projects informed OpenCrate 0.2. The catalog contains 84 Windows-relevant entries at this release. It is a curated selection, not a claim to mirror every item in each changing community directory.

## Source-by-source review

### 1. FMHY (Free Media Heck Yeah)

Reference: https://fmhy.fyi/ and https://fmhy.fyi/torrenting

FMHY is a very broad community-maintained directory covering many areas beyond installable desktop applications: privacy, movies and television, music, gaming and emulation, books, downloading, torrenting, educational resources, mobile apps and miscellaneous tools. The relevant software ideas for a Windows setup utility are its torrent-client comparisons, download managers, media players, privacy tools and emulation categories.

OpenCrate includes desktop tools in those software categories where there is a maintained publisher or project page. It does not copy pirate-streaming indexes, torrent tracker lists, release groups, repack sites, unauthorized content repositories or direct links to infringing material. P2P clients are general-purpose tools; use them only for works you own or are authorized to download and share.

### 2. r/Piracy Wiki / Megathread

Reference: https://www.reddit.com/r/Piracy/wiki/

The wiki is a community-maintained reference rather than an installer catalog. It discusses browsers, extensions, download tools, privacy practices and BitTorrent clients, alongside links that are not appropriate for a general-purpose software installer. OpenCrate takes inspiration from its beginner-oriented explanations and widely used general-purpose apps (for example, Firefox, uBlock Origin and qBittorrent), not from its indexes, piracy-site recommendations or unauthorized-content links.

### 3. Awesome-Piracy

Reference: https://github.com/Igglybuff/awesome-piracy

This repository groups a large range of tools: privacy and browser extensions, torrent clients, Usenet and direct-download tooling, media-center software, gaming, books, software, automation, ripping/transcoding and cloud storage. It is a curated link list, not a Windows app installer database, and individual entries can become stale or disappear.

OpenCrate adopts the useful category model and includes maintained, Windows-appropriate desktop tools such as qBittorrent, Deluge, Transmission, BiglyBT, PicoTorrent, Tixati, download managers, media players, emulators, encryption tools and file-sync utilities. Entries without a clearly supported WinGet package are marked as manual publisher links. No torrent indexes, trackers, warez sites, cracks or repack downloads are included.

### 4. Ninite

Reference: https://ninite.com/

Ninite's official catalog demonstrates a useful set of Windows categories: web browsers, messaging, media, imaging, documents, security, file sharing, compression, utilities and developer tools. OpenCrate uses that structure as a coverage checklist and includes a Windows-focused subset of common tools such as Firefox, Chrome, Brave, Vivaldi, Discord, Telegram, VLC, OBS Studio, Audacity, HandBrake, Blender, GIMP, Krita, 7-Zip, PeaZip, LibreOffice, SumatraPDF, ShareX, PowerToys, Git, Python and Node.js.

Ninite is a separate managed installer with its own supported list and installation policies; OpenCrate does not reuse its installer or imply compatibility with Ninite's service.

### 5. UniGetUI

Reference: https://github.com/Devolutions/UniGetUI

UniGetUI demonstrates a unified graphical layer across Windows package managers and developer package sources, including WinGet, Scoop, Chocolatey and additional CLI ecosystems. OpenCrate 0.2 intentionally starts with WinGet as its only package-management backend. This avoids silently mixing source trust policies and makes install, inventory, update and repair behavior easier to explain. Future versions could add separately configured backends with distinct trust/source controls.

## Torrent and download app comparison

| App | Typical strength | OpenCrate route |
|---|---|---|
| qBittorrent | Best general-purpose balance; open source, no ads, RSS, categories and search plugins | WinGet |
| Deluge | Daemon/client architecture, plugins and remote/headless use | WinGet |
| Transmission | Lightweight, straightforward client | WinGet |
| BiglyBT | Advanced controls, plugins and swarm features | WinGet |
| PicoTorrent | Minimal Windows-focused interface | WinGet |
| Tixati | Detailed peer, bandwidth and transfer statistics | Publisher link |
| FrostWire | BitTorrent plus download-manager/media features | Publisher link |
| Tribler | Research-oriented decentralized BitTorrent design | Publisher link |
| qBittorrent Enhanced Edition | Community fork with additional patches/filters; not the official qBittorrent build | Publisher repository link |
| aria2 | Scriptable command-line downloader for HTTP/FTP/BitTorrent/Metalink | WinGet |
| Motrix | Desktop download queue with HTTP/FTP/BitTorrent support; check project maintenance | WinGet |
| JDownloader 2 | Batch direct-download queue, pause/resume, archive extraction and hoster plugins | WinGet |
| Free Download Manager | General download queue, scheduling, bandwidth controls and BitTorrent support | WinGet |

These are descriptions of software capabilities, not recommendations for any particular content source. A VPN does not make copyright infringement lawful or guarantee anonymity.

## Windows tune-up scope

References: https://github.com/ChrisTitusTech/winutil and https://github.com/builtbybel/Bloatynosy

These tools show the value of clear categories, explicit selections, grouped tweaks, restore/undo concepts and user-visible results. OpenCrate does not execute imported debloat scripts. The 1.1.4 tune-up contains individually selected current-user registry preferences backed up before changing, plus optional AppX removals for the current user. Registry preferences are undoable; app removal is explicitly labeled as not automatically reversible. The added Spotlight and File Explorer policy values are based on Microsoft's Experience and Windows Explorer policy documentation (https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-experience and https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-admx-windowsexplorer).

OpenCrate intentionally avoids disabling Microsoft Defender, Windows Update, Security Center, firewall protections, core services or scheduled security tasks. It does not promise a measurable performance boost; the settings primarily reduce optional suggestions, background capture, taskbar clutter and selected inbox apps.

## Catalog maintenance policy

- One-click install entries use exact package identifiers and the WinGet community source.
- Manual entries link to the publisher or project repository; they are not downloaded by OpenCrate.
- Package IDs and publisher URLs can change. A WinGet manifest can be removed, superseded or altered; package installation must therefore remain a user-initiated action.
- The app list is intentionally Windows-focused. Linux-only tools and browser extensions that cannot be installed as a Windows package appear only as publisher links or are omitted.
- The list is not exhaustive. FMHY, Reddit wikis, GitHub lists and package catalogs change continuously; OpenCrate prefers useful, maintained tools over copying every link in those sources.


## 0.4 gaming, streaming, music and companion catalog research

This release uses the publisher/project pages below as the basis for new install/manual-link entries and workflow suggestions. Links are intended as official download pages or project references; OpenCrate does not scrape third-party files or silently install browser extensions and Stremio add-ons.

### Gaming and modding

- Vortex / Nexus Mods: https://www.nexusmods.com/about/vortex and https://www.nexusmods.com/vortex
- Mod Organizer 2 releases: https://github.com/ModOrganizer2/modorganizer/releases
- Modrinth App: https://modrinth.com/app
- Prism Launcher: https://prismlauncher.org/download/
- r2modman project and download warning: https://github.com/ebkr/r2modmanPlus
- BepInEx documentation: https://docs.bepinex.dev/
- LOOT: https://loot.github.io/
- Playnite: https://playnite.link/
- Sunshine: https://github.com/LizardByte/Sunshine
- Wabbajack and its curated modlist gallery: https://www.wabbajack.org/ and https://wiki.wabbajack.org/
- ATLauncher downloads: https://atlauncher.com/downloads
- Stardrop mod manager: https://github.com/Floogen/Stardrop
- SMAPI for Stardew Valley: https://smapi.io/
- Fabric / Forge / NeoForge: https://fabricmc.net/use/installer/ , https://files.minecraftforge.net/ and https://neoforged.net/
- CapFrameX FPS/frametime analysis: https://github.com/CXWorld/CapFrameX
- OpenRGB releases: https://openrgb.org/releases.html
- RivaTuner Statistics Server (Guru3D distribution): https://www.guru3d.com/download/rtss-rivatuner-statistics-server-download/
- OBS Studio: https://obsproject.com/

These tools are mod management frameworks, launchers and diagnostics. They do not include game ROMs, paid game files, cracks or bypasses. Mod compatibility and permitted use must be checked per game; online anti-cheat rules remain controlled by each game publisher.

### Streaming and media

- Stremio downloads: https://www.stremio.com/downloads
- Stremio official add-on index: https://github.com/Stremio/stremio-official-addons
- Stremio add-on installation documentation: https://docs.stremio-addons.net/addons/install
- Stremio SDK deep links: https://stremio.github.io/stremio-addon-sdk/deep-links.html
- DX.BI Stremio companion project: https://github.com/notdxbi/dxbi-stremio
- Jellyfin client/server downloads: https://jellyfin.org/downloads/
- Kodi downloads and content policy: https://kodi.tv/download/

Stremio recommendations are restricted to official utility/discovery/catalogue options shown in its official add-on index (OpenSubtitles v3, WatchHub, YouTube Channels and Public Domain Movies), plus licensed service links. Official catalogue and metadata integrations do not themselves grant streaming rights. Community add-ons are independent; OpenCrate does not catalogue unofficial stream sources for copyrighted anime, sports, movies or television.

### Music and audio

- Spotify desktop: https://www.spotify.com/download/windows/
- MusicBrainz Picard: https://picard.musicbrainz.org/downloads/
- Mp3tag: https://www.mp3tag.de/en/download.html
- FxSound: https://www.fxsound.com/download
- Equalizer APO: https://sourceforge.net/projects/equalizerapo/
- Peace Equalizer: https://sourceforge.net/projects/peace-equalizer-apo-extension/

Spotify companion suggestions point to account-authorized integrations such as Last.fm scrobbling and Musixmatch lyrics. OpenCrate does not install patched Spotify clients, ad-removal patches, modified clients or DRM/payment bypasses.

### Browser extensions

Extension store options link to Mozilla Add-ons, Chrome Web Store, Microsoft Edge Add-ons and Opera Add-ons. Examples researched include uBlock Origin on Firefox, uBlock Origin Lite for Chromium, SponsorBlock, Dark Reader, Consent-O-Matic, Enhancer for YouTube, Bitwarden, Privacy Badger, LanguageTool, SingleFile and Video Speed Controller.

- Mozilla listing for uBlock Origin: https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/
- uBlock Origin Lite project and browser-store references: https://github.com/uBlockOrigin/uBOL-home
- SponsorBlock Mozilla listing: https://addons.mozilla.org/en-US/firefox/addon/sponsorblock/
- Dark Reader Mozilla listing: https://addons.mozilla.org/en-US/firefox/addon/darkreader/
- Consent-O-Matic Mozilla listing: https://addons.mozilla.org/en-US/firefox/addon/consent-o-matic/
- Enhancer for YouTube Mozilla listing: https://addons.mozilla.org/en-US/firefox/addon/enhancer-for-youtube/

OpenCrate opens the selected browser's official store search/listing. It does not silently install extension packages; the browser prompts the user and controls permissions. Browser compatibility, MV3 support, store availability and extension maintenance can change over time, so users should verify the current publisher and update date on the store page.

### TorBox / cloud download services

- TorBox terms (updated July 31, 2026): https://www.torbox.app/terms
- TorBox Acceptable Use Policy: https://torbox.app/policies/acceptable-use

TorBox's own terms describe it as a cloud download-management/caching service for lawful content and prohibit copyright infringement. OpenCrate lists it as an optional standalone service, not as a Stremio add-on or piracy streaming recommendation. Registration, billing, credentials and API keys remain entirely between the user and the provider.

### Recommendation model

The companion mapping is an editorial workflow guide: e.g. torrent client + local media player + subtitle/container tools; mod manager + load-order or game-save backup utility; streaming hub + official subtitle/discovery add-ons; Spotify + metadata/audio or account-authorized integrations; browser + purpose-specific extensions. These are not inferred from telemetry or presented as measured popularity statistics. A suggestion can be deselected, and app recommendations enter the install plan only when explicitly selected.


## 0.5.0 additions and support notes

- Books: Thorium Reader (https://www.thoriumreader.com/en/), FBReader (https://fbreader.org/), KOReader (https://github.com/koreader/koreader), Koodo Reader (https://koodoreader.com/) and Kindle for PC (https://www.amazon.com/kindle-dbs/fd/kcp). Public-domain and library destinations: Standard Ebooks (https://standardebooks.org/), LibriVox (https://librivox.org/), Open Library (https://openlibrary.org/) and Libby (https://www.libbyapp.com/). Z-Library is intentionally not linked or packaged: the U.S. Department of Justice's November 16, 2022 filing described it as an e-book piracy site offering copyrighted works without authorization (https://www.justice.gov/usao-edny/pr/two-russian-nationals-charged-running-massive-e-book-piracy-website). Legal alternatives include DOAB (https://www.doabooks.org/), OpenStax (https://openstax.org/), Europeana (https://www.europeana.eu/), Standard Ebooks, Project Gutenberg, Open Library and Libby. Project Gutenberg warns that users outside the United States should check their local copyright laws.
- Media diagnostics and DirectShow support: MediaInfo (https://mediaarea.net/en/MediaInfo), LAV Filters (https://github.com/Nevcairiel/LAVFilters), FFmpeg (https://ffmpeg.org/). AC3Filter's last listed release is 2.6.0b from 2013-04-05; the project is labelled legacy.
- Windows components and drivers: Microsoft Visual C++ Redistributable (https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist), .NET (https://dotnet.microsoft.com/en-us/download/dotnet), DirectX End-User Runtime (https://www.microsoft.com/en-us/download/details.aspx?id=35), OpenAL Soft (https://openal-soft.org/), NVIDIA App, AMD Software and Intel Driver & Support Assistant official vendor pages.
- Discord customization: Vencord official download and docs (https://vencord.dev/download/). Discord's Terms prohibit modifying its client software; this is therefore flagged as an advanced, unsupported community option.
- Link health checks make HTTPS HEAD requests against publisher pages and query WinGet for catalog package IDs. Selected HEAD-blocked responses are retried with a one-byte GET. Some hosts still block automated checks or rate-limit requests; an unreachable result is a warning, not proof that the site is permanently down.


## 1.1.4 library additions

- Directory of Open Access Books (DOAB): https://www.doabooks.org/ — peer-reviewed scholarly open-access book discovery.
- OpenStax: https://openstax.org/subjects — free digital textbooks with per-title open licenses.
- Europeana: https://www.europeana.eu/en — European cultural-heritage collections; check item-level rights statements.
- Microsoft policy references for new reversible Windows tune-up actions: https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-experience and https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-admx-windowsexplorer.


## OpenCrate 1.1.4 additions

- **Windows inbox-app removals**: Optional current-user AppX package removals for Microsoft Copilot (`Microsoft.Copilot`), new Outlook for Windows (`Microsoft.OutlookForWindows`) and 3D Viewer (`Microsoft.Microsoft3DViewer`). Microsoft documents the Copilot package name and removal procedure, the new Outlook package identity and per-user removal behavior, and the legacy 3D Viewer identity. These are optional app-package targets, not system services. OpenCrate does not promise that every Windows image ships these packages; a missing package results in a no-op. References: https://learn.microsoft.com/en-us/windows/client-management/manage-windows-copilot, https://learn.microsoft.com/en-us/microsoft-365-apps/outlook/get-started/deployment-new-outlook and https://learn.microsoft.com/en-us/windows/client-management/mdm/applocker-csp. App removals are not reversible by the app.
- **Tune-up policy options**: Current-user registry values for Spotlight recommendations, Explorer search suggestions/recent items and taskbar buttons. These are documented Windows policy/preferences, but the effect depends on Windows version/edition; a policy may be ignored by unsupported SKUs. See Microsoft Learn: [Experience Policy CSP](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-experience) and [Configure Windows Spotlight](https://learn.microsoft.com/en-us/windows/configuration/windows-spotlight/).
- **Book and learning resources**: DOAB (peer-reviewed open-access books), OpenStax (free textbooks) and Europeana (cultural-heritage collections). Rights vary by individual title/object and users should check the item's licence.
- **Z-Library**: No direct entry is provided. The U.S. Department of Justice's 16 November 2022 release describes Z-Library as an e-book piracy website and reports that its operators were charged with copyright infringement and related offences. Those are allegations in the cited charging release, not a statement of a conviction. OpenCrate instead links legal open-access sources. See [DOJ release](https://www.justice.gov/usao-edny/pr/two-russian-nationals-charged-running-massive-e-book-piracy-website).
