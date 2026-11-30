# Builds one OpenCrate installer type in CI. Signing turns on automatically when the matching
# GitHub secrets are present; without them the build is unsigned (Windows SmartScreen will warn).
#   Azure Artifact Signing: AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET,
#     AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_ACCOUNT, AZURE_SIGNING_PROFILE, AZURE_SIGNING_PUBLISHER
#   A certificate file (.pfx, only for certificates that can still be exported): WIN_CSC_LINK, WIN_CSC_KEY_PASSWORD
param([Parameter(Mandatory = $true)][ValidateSet('nsis', 'msi')][string]$Target, [ValidateSet('x64', 'arm64')][string]$Arch = 'x64')
$ErrorActionPreference = 'Stop'
# One architecture per run: building x64 and arm64 together would make one combined installer.
$builderArgs = @('--win', $Target, "--$Arch", '--publish', 'never')
$azure = @($env:AZURE_SIGNING_ENDPOINT, $env:AZURE_SIGNING_ACCOUNT, $env:AZURE_SIGNING_PROFILE, $env:AZURE_SIGNING_PUBLISHER, $env:AZURE_TENANT_ID, $env:AZURE_CLIENT_ID, $env:AZURE_CLIENT_SECRET)
if (-not ($azure -contains $null -or $azure -contains '')) {
  Write-Host 'Signing with Azure Artifact Signing.'
  $builderArgs += @(
    "-c.win.azureSignOptions.publisherName=$env:AZURE_SIGNING_PUBLISHER",
    "-c.win.azureSignOptions.endpoint=$env:AZURE_SIGNING_ENDPOINT",
    "-c.win.azureSignOptions.codeSigningAccountName=$env:AZURE_SIGNING_ACCOUNT",
    "-c.win.azureSignOptions.certificateProfileName=$env:AZURE_SIGNING_PROFILE"
  )
} elseif ($env:WIN_CSC_LINK) {
  Write-Host 'Signing with the certificate from WIN_CSC_LINK.'
} else {
  Write-Host '::warning title=Unsigned build::No signing secrets are configured, so this release is not code-signed. Windows SmartScreen will show "Windows protected your PC" until enough people have run this exact file. See docs/WINDOWS-TRUST.md.'
}
& npx electron-builder @builderArgs
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed for $Target $Arch (exit $LASTEXITCODE)." }
