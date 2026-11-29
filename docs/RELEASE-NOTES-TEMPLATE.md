### Downloading OpenCrate

**Windows**

- **`OpenCrate-<version>-x64.exe`** — the normal installer. Choose this one.
- `OpenCrate-<version>-x64.msi` — for IT departments and managed PCs.
- `SHA256SUMS.txt` — fingerprints of both installers.

**Linux** (added a few minutes after the Windows files)

- **`OpenCrate-<version>-x86_64.AppImage`** — works on almost every distribution. Make it executable (right-click → Properties → "Allow executing", or `chmod +x`) and double-click it.
- `OpenCrate-<version>-amd64.deb` — Ubuntu, Debian, Linux Mint, Pop!_OS, Zorin OS: `sudo apt install ./OpenCrate-<version>-amd64.deb`
- `OpenCrate-<version>-x86_64.rpm` — Fedora, openSUSE: `sudo dnf install ./OpenCrate-<version>-x86_64.rpm`
- `SHA256SUMS-linux.txt` — fingerprints of the Linux packages (`sha256sum -c SHA256SUMS-linux.txt --ignore-missing`).

**Seeing "Windows protected your PC"?** Windows shows this for any new download it hasn't seen many people run yet. It doesn't mean a virus was found. Click **More info**, check the app name says OpenCrate, then **Run anyway**. Read more: [Why Windows may warn about OpenCrate](https://github.com/Vasilakious/OpenCrate#why-windows-may-warn-about-opencrate).

**Check your download (optional):** in PowerShell, `Get-FileHash .\OpenCrate-<version>-x64.exe` should print the same fingerprint as `SHA256SUMS.txt`. You can also drop the file on [virustotal.com](https://www.virustotal.com).

Already using OpenCrate? It updates itself, without this warning, from **Settings → Updates**.
