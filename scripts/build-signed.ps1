<#
  Builds signed OpenCrate installers on your own PC, with a code-signing certificate that lives
  in the Windows certificate store — for example a Certum or SSL.com cloud certificate (SimplySign /
  eSigner desktop app signed in) or a USB token. These certificates cannot be exported to CI.

  Usage (PowerShell, in the project folder):
    $env:OPENCRATE_CERT_SHA1 = '<certificate thumbprint>'   # certmgr.msc → Personal → Certificates → Details → Thumbprint
    npm run dist:win:signed
  Optional: -Publish uploads the signed installers and SHA256SUMS.txt to the GitHub release for this
  version (needs the GitHub CLI, "gh", signed in). Existing assets with the same names are replaced.
#>
param([string]$Thumbprint = $env:OPENCRATE_CERT_SHA1, [switch]$Publish)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not $Thumbprint) { throw 'Set OPENCRATE_CERT_SHA1 (or pass -Thumbprint) to the SHA-1 thumbprint of your code-signing certificate.' }
$Thumbprint = ($Thumbprint -replace '[^0-9A-Fa-f]', '').ToUpperInvariant()
$cert = Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My | Where-Object { $_.Thumbprint -eq $Thumbprint } | Select-Object -First 1
if (-not $cert) { throw "No certificate with thumbprint $Thumbprint was found. Is the SimplySign / eSigner app signed in, or the token plugged in?" }
if (-not ($cert.EnhancedKeyUsageList.ObjectId -contains '1.3.6.1.5.5.7.3.3')) { throw 'That certificate is not a code-signing certificate.' }
if ($cert.NotAfter -lt (Get-Date)) { throw "That certificate expired on $($cert.NotAfter)." }
Write-Host "Signing as: $($cert.Subject) (valid until $($cert.NotAfter.ToString('yyyy-MM-dd')))"
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if (Test-Path dist) { Remove-Item dist -Recurse -Force }
foreach ($target in 'nsis', 'msi') {
  & npx electron-builder --win $target --x64 --publish never "-c.win.signtoolOptions.certificateSha1=$Thumbprint"
  if ($LASTEXITCODE -ne 0) { throw "electron-builder failed for $target." }
}
& (Join-Path $PSScriptRoot 'verify-signatures.ps1') -RequireSigned
$files = Get-ChildItem dist -File | Where-Object { $_.Name -match '^OpenCrate-.*\.(exe|msi)$' }
$lines = foreach ($f in $files) { '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 $f.FullName).Hash.ToLowerInvariant(), $f.Name }
Set-Content -Path dist/SHA256SUMS.txt -Value $lines -Encoding ascii
Get-Content dist/SHA256SUMS.txt
& node scripts/make-winget-manifest.js
if ($Publish) {
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw 'Install the GitHub CLI (winget install GitHub.cli) and run "gh auth login" first.' }
  $tag = "v$version"
  $assets = @($files.FullName) + (Resolve-Path dist/SHA256SUMS.txt).Path
  (Get-Content docs/RELEASE-NOTES-TEMPLATE.md -Raw).Replace('<version>', $version) + "`n``````text`n$((Get-Content dist/SHA256SUMS.txt) -join "`n")`n```````n" | Set-Content dist/release-notes.md -Encoding utf8
  & gh release view $tag *> $null
  if ($LASTEXITCODE -eq 0) { & gh release upload $tag @assets --clobber; & gh release edit $tag --notes-file dist/release-notes.md } else { & gh release create $tag @assets --title "OpenCrate $version" --notes-file dist/release-notes.md }
  if ($LASTEXITCODE -ne 0) { throw 'Uploading to GitHub failed.' }
  Write-Host "Signed installers uploaded to release $tag."
}
