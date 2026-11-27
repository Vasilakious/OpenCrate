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
    <a href="https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.7/OpenCrate-1.5.7-x64.exe">
      <img src="https://img.shields.io/badge/DOWNLOAD-WINDOWS_EXE-16803C?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows EXE">
    </a>
    &nbsp;
    <a href="https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.7/OpenCrate-1.5.7-x64.msi">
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
    <img src="https://img.shields.io/badge/version-1.5.7-16a34a" alt="Version 1.5.7">
    <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D4" alt="Windows">
    <img src="https://img.shields.io/badge/architecture-x64-blue" alt="x64">
    <img src="https://img.shields.io/badge/license-MIT-green" alt="OpenCrate Proprietary Freeware License">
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

- Search applications by name, publisher and tags.
- Filter by multiple categories.
- Build an installation plan containing the applications you choose.
- Install multiple supported applications in a managed queue.
- Use quick profiles and companion picks to discover useful combinations.
- Review installation progress and results.

Supported package installations use Windows Package Manager (WinGet). Some entries, such as browser extensions and applications without a supported package installation, open their official publisher or store pages instead.

### 2. Installed application management

OpenCrate can scan your system and help manage detected applications.

- View applications detected on your PC.
- Review available application updates before installing them.
- Choose which applications to update.
- Repair or uninstall supported applications.
- Review installation history.
- Organize companion picks and revisit useful applications.

Updates are reviewed before execution. OpenCrate does not silently update every application without your selection.

### 3. Windows Tune-up

Access practical Windows maintenance and customization features.

**Clean up & free space**
- Scan supported temporary-file locations.
- Review the amount of reclaimable space.
- Select which locations to clean.
- Skip files that are in use and avoid following symbolic links and junctions.

**Customize Windows**
- Manage supported Windows preferences.
- Configure display, taskbar, input and system options.
- Choose DNS providers.
- Review optional Windows settings and applications.

**Windows tweaks**
- Apply selected system-level tweaks.
- Review administrator, risk and restart requirements.
- Save previous settings for supported reversible changes.
- Use Undo where available.

Some operations require administrator approval. Certain application removals are not automatically reversible. Always review descriptions and warnings before applying changes.

### 4. Drivers, components and useful tools

Discover utilities for:

- Graphics drivers and hardware components.
- System maintenance and diagnostics.
- Privacy and security.
- File management and productivity.
- Emulators, Android and VR.
- Browser extensions and other useful tools.

OpenCrate provides a catalogue and installation guidance. Third-party applications remain subject to their respective publishers' terms and licenses.

### 5. Guides and Free & Open Library

OpenCrate includes practical guides and links to useful free and open resources.

Examples include:
- Updating drivers without unnecessary bundled software.
- Cleaning your registry safely.
- Understanding Windows 11 hardware requirements.
- Finding useful open-source software.
- Learning about Windows configuration and maintenance.

### 6. Personalization

Choose how OpenCrate looks and behaves.

- Four layouts: Classic, Dock, Rail and Gallery.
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

[Download OpenCrate 1.5.7 for Windows (.exe)](https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.7/OpenCrate-1.5.7-x64.exe)

The EXE installer provides a one-click installation for the current Windows user and creates Start Menu and desktop shortcuts.

### Option 2 — Windows MSI

[Download OpenCrate 1.5.7 Windows Installer (.msi)](https://github.com/Vasilakious/OpenCrate/releases/download/v1.5.7/OpenCrate-1.5.7-x64.msi)

Use the MSI package when you prefer the Windows Installer format. It also installs for the current Windows user.

### Installation steps

1. Download your preferred installer.
2. Open the downloaded file.
3. Follow the installer.
4. Launch OpenCrate from the Start Menu or desktop.
5. Follow the welcome guide or explore the application.

**Windows security notice:** The current release is not signed with a code-signing certificate. Windows may display an unknown-publisher or SmartScreen warning. Always obtain OpenCrate from this official repository and review the download before running it.

---

## Updating OpenCrate

OpenCrate includes a release checker.

When a newer stable or beta release is available, the application can direct you to the corresponding GitHub release page.

You can then review the release notes and download the installer.

**OpenCrate updates currently require manual installation.** The application does not silently download and replace itself.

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
