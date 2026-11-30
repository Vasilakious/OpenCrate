#!/usr/bin/env node
// Writes WinGet manifests for this release into dist/winget/<version>/, using the installer
// fingerprints from dist/SHA256SUMS.txt. Submit them to microsoft/winget-pkgs (the first time by
// pull request; later versions can use `wingetcreate update` or `komac update`). Programs installed
// through WinGet are not marked as "downloaded from the internet", so SmartScreen does not prompt.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(process.env.OPENCRATE_VERSION || pkg.version);
const repo = String(process.env.GITHUB_REPOSITORY || 'Vasilakious/OpenCrate');
const identifier = 'Vasilakious.OpenCrate';
const manifestVersion = '1.9.0';
const sumsPath = path.join(root, 'dist', 'SHA256SUMS.txt');

function readSums(file) {
  const sums = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m) sums.set(m[2].trim(), m[1].toUpperCase());
  }
  return sums;
}
// YAML scalars are written quoted unless they are plain safe words, so no value can break the file.
function y(value) { const s = String(value); return /^[A-Za-z0-9._\/:+-]+$/.test(s) && !/^(yes|no|true|false|null|on|off)$/i.test(s) ? s : JSON.stringify(s); }
function header(type) { return `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${manifestVersion}.schema.json\n`; }

function build({ sums, now = new Date() } = {}) {
  const exe = `OpenCrate-${version}-x64.exe`;
  const sha = String(sums.get(exe) || '').toUpperCase();
  if (!sha) throw new Error(`${exe} is not listed in SHA256SUMS.txt.`);
  // Windows on ARM (1.6.3) is added when its installer was built.
  const armExe = `OpenCrate-${version}-arm64.exe`;
  const armSha = String(sums.get(armExe) || '').toUpperCase();
  const releaseUrl = `https://github.com/${repo}/releases/tag/v${version}`;
  const files = {};
  files[`${identifier}.yaml`] = `${header('version')}PackageIdentifier: ${identifier}
PackageVersion: ${y(version)}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: ${manifestVersion}
`;
  files[`${identifier}.installer.yaml`] = `${header('installer')}PackageIdentifier: ${identifier}
PackageVersion: ${y(version)}
MinimumOSVersion: 10.0.17763.0
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
UpgradeBehavior: install
ReleaseDate: ${now.toISOString().slice(0, 10)}
Installers:
- Architecture: x64
  InstallerUrl: ${y(`https://github.com/${repo}/releases/download/v${version}/${exe}`)}
  InstallerSha256: ${sha}
${armSha ? `- Architecture: arm64
  InstallerUrl: ${y(`https://github.com/${repo}/releases/download/v${version}/${armExe}`)}
  InstallerSha256: ${armSha}
` : ''}ManifestType: installer
ManifestVersion: ${manifestVersion}
`;
  files[`${identifier}.locale.en-US.yaml`] = `${header('defaultLocale')}PackageIdentifier: ${identifier}
PackageVersion: ${y(version)}
PackageLocale: en-US
Publisher: Vasilakious
PublisherUrl: ${y(`https://github.com/${repo.split('/')[0]}`)}
PublisherSupportUrl: ${y(`https://github.com/${repo}/issues`)}
PackageName: OpenCrate
PackageUrl: ${y(`https://github.com/${repo}`)}
License: Proprietary freeware
LicenseUrl: ${y(`https://github.com/${repo}/blob/main/LICENSE`)}
Copyright: ${y('Copyright © 2026 Vasilakious')}
ShortDescription: ${y(pkg.description || 'Curated Windows software setup and maintenance.')}
Description: ${y('OpenCrate installs curated Windows apps through WinGet, keeps them updated, and offers tune-up, cleanup and health-check tools.')}
Moniker: opencrate
Tags:
- app-installer
- package-manager
- winget
- windows-tweaks
- cleanup
ReleaseNotesUrl: ${y(releaseUrl)}
ManifestType: defaultLocale
ManifestVersion: ${manifestVersion}
`;
  return files;
}

if (require.main === module) {
  if (!fs.existsSync(sumsPath)) { console.error('dist/SHA256SUMS.txt is missing — build the installers first.'); process.exit(1); }
  const files = build({ sums: readSums(sumsPath) });
  const out = path.join(root, 'dist', 'winget', version);
  fs.mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(out, name), text);
  console.log(`WinGet manifests for ${identifier} ${version} written to ${path.relative(root, out)}`);
}
module.exports = { build, readSums, y };
