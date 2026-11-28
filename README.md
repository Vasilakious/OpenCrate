<div align="center">

  <img src="assets/opencrate.png" alt="OpenCrate logo" width="128">

  <h1>OpenCrate</h1>

  <p>
    <strong>Your Windows software setup and maintenance hub.</strong>
  </p>

  <p>
    Discover useful software, manage installations, review updates,
    maintain Windows and customize your PC — all in one desktop app.
  </p>

  <p>
    <a href="https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.9/OpenCrate-1.5.9-x64.exe">
      <img src="https://img.shields.io/badge/DOWNLOAD-WINDOWS_EXE-16803C?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows EXE">
    </a>
    &nbsp;
    <a href="https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.9/OpenCrate-1.5.9-x64.msi">
      <img src="https://img.shields.io/badge/DOWNLOAD-WINDOWS_MSI-2563EB?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows MSI">
    </a>
  </p>

  <p>
    <a href="https://github.com/Vasilakious/OpenCrate/releases/latest">All releases</a>
    ·
    <a href="CHANGELOG.md">Changelog</a>
    ·
    <a href="QUICKSTART.md">Quick start guide</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/version-1.5.9-16a34a" alt="Version 1.5.9">
    <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D4" alt="Windows">
    <img src="https://img.shields.io/badge/architecture-x64-blue" alt="x64">
    <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT License">
  </p>

</div>

---

## What is OpenCrate?

OpenCrate is a Windows software discovery, setup, health-check and maintenance manager.

Instead of searching across multiple websites and manually keeping track of every application you need, OpenCrate brings a curated software catalogue and practical Windows management tools together in one desktop interface.

Browse software, build installation plans, manage installed applications, review available updates and access useful Windows maintenance tools.

OpenCrate is designed to make setting up and maintaining a Windows PC more organized and straightforward.

## Features

### 1. Software discovery and installation

Explore a curated catalogue of Windows applications organized into categories.

<img width="2399" height="1407" alt="image" src="https://github.com/user-attachments/assets/3fc18966-60da-4bfb-8aef-0cff435de623" />

- Search applications by name, publisher and tags.
- Filter by multiple categories.
- Sort by popularity, Chocolatey downloads, name, publisher or category, in either direction.
- Filter by price and licence (open source, free, freemium, paid), install method, account requirement and what is already installed.
- Build an installation plan containing the applications you choose.
- Install multiple supported applications in a managed queue.
- Use quick profiles and companion picks to discover useful combinations.
- Review installation progress and results.

Supported package installations use Windows Package Manager (WinGet). Some entries, such as browser extensions and applications without a supported package installation, open their official publisher or store pages instead.

### 2. Installed application management

OpenCrate can scan your system and help manage detected applications.

<img width="1628" height="1154" alt="image" src="https://github.com/user-attachments/assets/1ee5f87b-d667-48dd-9be4-c226f03389ee" />

- View applications detected on your PC.
- Review available application updates before installing them.
- Choose which applications to update.
- Repair or uninstall supported applications.
- Review installation history.
- Organize companion picks and revisit useful applications.

Updates are reviewed before execution. OpenCrate does not silently update every application without your selection.

<img width="1629" height="982" alt="image" src="https://github.com/user-attachments/assets/88ded1bc-666b-440a-ad00-1d6ef63d00ba" />

### 3. Windows Tune-up

Access practical Windows maintenance and customization features.

**Clean up & free space**

<img width="2011" height="1212" alt="image" src="https://github.com/user-attachments/assets/f606161d-3da8-4c6a-9dad-9fa01df61e5b" />

- Scan supported temporary-file locations.
- Review the amount of reclaimable space.
- Select which locations to clean.
- Skip files that are in use and avoid following symbolic links and junctions.

**Customize Windows**

<img width="2033" height="1062" alt="image" src="https://github.com/user-attachments/assets/cab41cc7-4091-4a57-9e0c-10131e272c5a" />

- Manage supported Windows preferences.
- Configure display, taskbar, input and system options.
- Choose DNS providers.
- Review optional Windows settings and applications.

**Windows tweaks**

<img width="2039" height="1320" alt="image" src="https://github.com/user-attachments/assets/de87e845-6e69-4a21-8d48-121033854da6" />

- Apply selected system-level tweaks.
- Review administrator, risk and restart requirements.
- Save previous settings for supported reversible changes.
- Use Undo where available.

Some operations require administrator approval. Certain application removals are not automatically reversible. Always review descriptions and warnings before applying changes.

### 4. Drivers, components and useful tools

<img width="1625" height="244" alt="image" src="https://github.com/user-attachments/assets/00b24af3-de9f-495f-baf9-c2c1b3d85f2d" />

Discover utilities for:

- Graphics drivers and hardware components.
- System maintenance and diagnostics.
- Privacy and security.
- File management and productivity.
- Emulators, Android and VR.
- Browser extensions and other useful tools.

OpenCrate provides a catalogue and installation guidance. Third-party applications remain subject to their respective publishers' terms and licenses.

### 5. Guides and Free & Open Library

<img width="2020" height="685" alt="image" src="https://github.com/user-attachments/assets/ac38e037-76d4-4e19-a833-025077cd51c8" />

OpenCrate includes practical guides and links to useful free and open resources.

Examples include:
- Updating drivers without unnecessary bundled software.
- Cleaning your registry safely.
- Understanding Windows 11 hardware requirements.
- Finding useful open-source software.
- Learning about Windows configuration and maintenance.

### 6. Personalization

<img width="2369" height="1411" alt="image" src="https://github.com/user-attachments/assets/1a8d6f82-f07e-4d0d-be71-3c37305a8d0f" />

Choose how OpenCrate looks and behaves.

- Four layouts: Dock (default), Classic, Rail and Gallery.
- Dark, Light and Midnight/OLED themes.
- Adjustable interface scale.
- Small, Default and Large text sizes.
- Compact, Comfortable and Spacious navigation.
- English, Greek and Spanish interface translations.
- Rebindable keyboard shortcuts.
- Configurable task-completion notifications.

---

## Download and installation

**System requirements**

- Windows 10 or Windows 11.
- 64-bit (x64) processor.
- WinGet / Microsoft App Installer for supported application installation and update features.

The published installer includes the OpenCrate runtime. You do not need Node.js or npm to install or run the application.

### Option 1 — Windows EXE (recommended)

[Download OpenCrate 1.5.9 for Windows (.exe)](https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.9/OpenCrate-1.5.9-x64.exe)

The EXE installer provides a one-click installation for the current Windows user and creates Start Menu and desktop shortcuts.

### Option 2 — Windows MSI

[Download OpenCrate 1.5.9 Windows Installer (.msi)](https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.9/OpenCrate-1.5.9-x64.msi)

Use the MSI package when you prefer the Windows Installer format. It also installs for the current Windows user.

### Installation steps

1. Download your preferred installer.
2. Open the downloaded file.
3. Follow the installer.
4. Launch OpenCrate from the Start Menu or desktop.
5. Follow the welcome guide or explore the application.

### Why Windows may warn about OpenCrate

When you open the installer, Windows may show a blue **"Windows protected your PC"** screen. **This doesn't mean a virus was found.** It's Microsoft Defender SmartScreen saying it hasn't seen enough people run this exact file yet. Every new release starts with no history, so it can show up for a while after each update until enough people have used that version.

To continue:

1. Click **More info**.
2. Check that the app is **OpenCrate** (`OpenCrate-<version>-x64.exe`).
3. Click **Run anyway**.

To check that your download is the official file:

- **Fingerprint:** in PowerShell, run `Get-FileHash .\OpenCrate-1.5.9-x64.exe`. The result must match the line in `SHA256SUMS.txt` on the [release page](https://github.com/Vasilakious/OpenCrate/releases/latest).
- **Second opinion:** drop the file on [virustotal.com](https://www.virustotal.com) to see the results from dozens of antivirus engines.
- **Only download from this repository's Releases page.** Copies on other websites are not official.

**Smart App Control (Windows 11):** if Smart App Control is turned **on**, Windows blocks apps that aren't code-signed and offers no "Run anyway" button. Until OpenCrate releases are signed, install it with WinGet instead (see below), which avoids this.

**Install without the warning:** once OpenCrate is listed in WinGet, run `winget install Vasilakious.OpenCrate` in Terminal. Apps installed through WinGet aren't marked as "downloaded from the internet", so SmartScreen doesn't prompt.

**Already installed?** OpenCrate's built-in updater checks each new version against its published SHA-256 fingerprint before installing it, and doesn't trigger this warning. Once releases are code-signed, it will also refuse any update that isn't signed by the same publisher.

---

## Updating OpenCrate

OpenCrate updates itself. In **Settings → Updates** you can choose to install updates automatically, be asked first, or only check when you click **Check for updates**.

Each update is downloaded from this repository's GitHub releases and checked against its published SHA-256 fingerprint before it runs. OpenCrate then closes, shows the installer's progress, and reopens.

[Visit the latest GitHub release](https://github.com/Vasilakious/OpenCrate/releases/latest)

---

## Developer setup

OpenCrate is built with Electron, JavaScript, HTML and CSS.

The Windows application uses Node.js and integrates with Windows tools such as WinGet and PowerShell.

### Requirements

- Node.js 22 or newer.
- npm.
- Windows 10 or Windows 11.

### Run locally

Clone the repository:

```bash
git clone https://github.com/Vasilakious/OpenCrate.git
cd OpenCrate
```

Install dependencies:

```bash
npm install
```

Start the application:

```bash
npm start
```

### Build Windows installers

Generate both Windows installer formats:

```bash
npm run dist:win
```

To build **code-signed** installers with a certificate in your Windows certificate store (for example a cloud signing certificate), set `OPENCRATE_CERT_SHA1` to its thumbprint and run `npm run dist:win:signed`. Release builds on GitHub Actions are signed automatically when signing secrets are configured. See [docs/WINDOWS-TRUST.md](docs/WINDOWS-TRUST.md).

The generated installers are placed in the `dist` directory.

The project uses electron-builder to package the application.

---

## Documentation

| Resource | Description |
|---|---|
| [Quick start](QUICKSTART.md) | Installation and usage guidance |
| [Changelog](CHANGELOG.md) | Version history and improvements |
| [Catalogue sources](CATALOG-SOURCES.md) | Software catalogue references |
| [Release guide](RELEASE-GUIDE.md) | Windows release and publishing process |
| [Windows reliability tests](WINDOWS-RELIABILITY-TESTS.md) | Reliability testing notes |
| [License](LICENSE) | OpenCrate Proprietary Freeware License |

## Contributing and feedback

Found an issue, have an idea or want to suggest an improvement?

[Open an issue on GitHub](https://github.com/Vasilakious/OpenCrate/issues)

Contributions, suggestions and constructive feedback are welcome.

## License

OpenCrate is released under the OpenCrate Proprietary Freeware License.

See [LICENSE](LICENSE) for details.

---

<div align="center">

  **OpenCrate — A better organized Windows setup.**

  <a href="https://github.com/Vasilakious/OpenCrate/releases/latest">Download the latest release</a>

</div>
