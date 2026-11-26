# Package download reliability audit — OpenCrate 1.2.0

## Confirmed installer-source findings

The current WinGet community manifests checked for OpenCrate's 75 WinGet-backed catalog entries show several different cases:

- **qBittorrent (`qBittorrent.qBittorrent`) 5.3.1**: manifest dated 2026-11-24; Nullsoft installer; SourceForge `/download` URL; SHA-256 `836D0F415FDF195CB861A3BC88AC603D2BF4480F78A334D512AD0E458E7C8DB5`. The official qBittorrent download page now identifies v5.3.1 as the current release. OpenCrate does not silently substitute another mirror.
- **WinSCP (`WinSCP.WinSCP`) 6.5.5**: current x86 installer and MSI manifest entries use SourceForge `/download` URLs. This is another catalog app that can encounter SourceForge/CDN slowness.
- **CrystalDiskInfo (`CrystalDewWorld.CrystalDiskInfo`) 9.8.0**: current x64 manifest entry uses a SourceForge installer URL.
- **7-Zip (`7zip.7zip`) 25.01**: the current manifest has moved to `7-zip.org` URLs. Older 7-Zip manifests used SourceForge, but the current version checked does not.
- **MPC-BE (`MPC-BE.MPC-BE`) 1.9.1**: although its project homepage is hosted on SourceForge, its current WinGet x64 installer archive is a GitHub Release asset. This demonstrates why the publisher homepage is not a reliable proxy for the actual installer host.
- **HWiNFO (`REALiX.HWiNFO`)**: a separate WinGet issue reports that version 8.50 used a stale `sac.sk` installer URL returning HTTP 404, with the suggested correction pointing to the vendor's `hwinfo.com` file host. This is not a SourceForge problem, but it is exactly the kind of stale package URL that should be caught before an install starts.
- **Avidemux**: a known WinGet SourceForge slow-download report exists, but Avidemux is not currently in OpenCrate's catalog.

## qBittorrent verified direct path

For the exact qBittorrent 5.3.1 manifest, OpenCrate uses a dedicated direct downloader instead of WinGet's SourceForge redirect. It:

- downloads only the exact URL and version recorded in the WinGet manifest;
- follows HTTPS redirects only to `*.sourceforge.net` hosts;
- rejects HTML pages, unexpected HTTP responses, excessive redirects and files larger than 250 MB;
- streams visible byte/percentage progress to the install log;
- verifies the exact installer SHA-256 from the WinGet manifest;
- downloads the detached `.asc` signature and verifies its pinned SHA-256;
- retrieves the public key from the official qBittorrent GitHub repository, checks the exact primary-key fingerprint `D8F3DA77AAC6741053599C136E4A2D025B7CC9A2`, and verifies the installer using OpenPGP.js;
- refuses to launch if either hash, the key fingerprint or the PGP signature verification fails;
- launches the publisher's Nullsoft installer interactively, passing the selected destination through `/D=` when supplied;
- deletes partial downloads on failure/cancellation and removes the temporary installer after the installer exits.

The direct path is enabled only when `winget show` still reports version 5.3.1 and any URL/hash fields it exposes match the pinned manifest values. The source fingerprint is pinned independently of the key download, so a substituted key file is rejected. The same verified path is used for qBittorrent 5.3.1 updates. A later qBittorrent version falls back to the normal WinGet route until its manifest is reviewed and the pinned values are updated.

## Runtime protections for the rest of the catalog

Installer URLs and hashes are controlled by live WinGet community manifests and can change independently of OpenCrate. OpenCrate therefore queries the x64 installer manifest first, falls back to an unfiltered manifest for x86-only packages such as WinSCP, and checks the actual installer URL from `winget show` before starting a selected install or update:

- follows HTTPS redirects and performs a lightweight HEAD check;
- stops before installation when the manifest URL definitively returns HTTP 404/410 or a server error;
- treats HEAD-blocked responses (403/405/429/501), unsupported HTTP URLs and network timeouts as inconclusive, logs the limitation and lets WinGet perform its own download/hash validation;
- opens the publisher page as the recovery path when a stale/unavailable URL is detected.

All WinGet installs, upgrades and rollbacks also have a download-phase inactivity watchdog. If WinGet emits no output for eight minutes after entering its `Downloading [URL]` phase, OpenCrate stops the process and returns an actionable error with the publisher-page fallback. This is an output-inactivity detector, not a measurement of actual network bytes; it is deliberately only armed during the download phase. A package whose download continues reporting output is allowed to continue, up to the 45-minute operation limit.

## Limits

The installer host is best-effort because some WinGet versions may omit the installer URL in `winget show`. A HEAD request cannot guarantee that a later GET will succeed, and some servers intentionally block HEAD. WinGet remains responsible for its own manifest/hash validation except for the pinned qBittorrent 5.3.1 direct path, which performs manifest SHA-256 and detached PGP signature verification itself. OpenCrate does not silently switch to third-party mirrors or bypass installer hash verification.


## Antivirus catalog additions (1.1.3)

Bitdefender Total Security and ESET HOME Security Essential are listed as official publisher-download choices rather than WinGet-managed installers. Both are paid products. Bitdefender supports disabling Special offers and Recommendation notifications in Settings → General, although trial and subscription-expiry notices may remain. OpenCrate does not claim either product is entirely free of notifications; review current plan, renewal and regional availability terms before purchase. Microsoft Defender remains built into Windows and is a sensible no-extra-suite baseline when Windows Security is kept enabled.
