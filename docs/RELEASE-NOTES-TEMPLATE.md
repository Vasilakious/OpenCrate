### Downloading OpenCrate

- **`OpenCrate-<version>-x64.exe`** — the normal installer. Choose this one.
- `OpenCrate-<version>-x64.msi` — for IT departments and managed PCs.
- `SHA256SUMS.txt` — fingerprints of both installers.

**Seeing "Windows protected your PC"?** Windows shows this for any new download it hasn't seen many people run yet. It doesn't mean a virus was found. Click **More info**, check the app name says OpenCrate, then **Run anyway**. Read more: [Why Windows may warn about OpenCrate](https://github.com/Vasilakious/OpenCrate#why-windows-may-warn-about-opencrate).

**Check your download (optional):** in PowerShell, `Get-FileHash .\OpenCrate-<version>-x64.exe` should print the same fingerprint as `SHA256SUMS.txt`. You can also drop the file on [virustotal.com](https://www.virustotal.com).

Already using OpenCrate? It updates itself, without this warning, from **Settings → Updates**.
