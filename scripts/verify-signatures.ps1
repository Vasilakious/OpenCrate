# Reports the Authenticode signature of every OpenCrate binary in dist. When signing was
# configured (-RequireSigned), any binary that is not validly signed fails the build, so an
# accidentally unsigned release is never published.
param([switch]$RequireSigned, [string]$Dist = 'dist')
$ErrorActionPreference = 'Stop'
$files = @(Get-ChildItem $Dist -File | Where-Object { $_.Name -match '^OpenCrate-.*\.(exe|msi)$' })
$unpacked = Join-Path $Dist 'win-unpacked'
if (Test-Path $unpacked) { $files += @(Get-ChildItem $unpacked -Recurse -File -Include *.exe, *.dll | Where-Object { $_.Name -match '^(OpenCrate\.exe|.*\.dll)$' -and $_.FullName -notmatch '\\resources\\' }) }
if (-not $files) { throw "No OpenCrate binaries were found in $Dist." }
$bad = @()
foreach ($f in $files) {
  $s = Get-AuthenticodeSignature -LiteralPath $f.FullName
  $who = if ($s.SignerCertificate) { $s.SignerCertificate.GetNameInfo('SimpleName', $false) } else { '-' }
  $ts = if ($s.TimeStamperCertificate) { 'timestamped' } else { 'no timestamp' }
  Write-Host ('{0,-12} {1,-28} {2,-14} {3}' -f $s.Status, $who, $ts, $f.Name)
  if ($s.Status -ne 'Valid' -or -not $s.TimeStamperCertificate) { $bad += $f.Name }
}
if ($RequireSigned -and $bad) {
  # Smart App Control checks every DLL an app loads, so the installers, OpenCrate.exe and the DLLs
  # next to it (signed through win.signExts) must all be validly signed and timestamped.
  throw "These files are not validly signed and timestamped: $($bad -join ', ')"
}
