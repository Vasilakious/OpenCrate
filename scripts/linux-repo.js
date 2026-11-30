#!/usr/bin/env node
// Builds the Linux repositories for a release (run by .github/workflows/linux-repos.yml).
//
//   node scripts/linux-repo.js apt  <dir-with-debs> <out-dir>   flat apt repository (Packages, Release)
//   node scripts/linux-repo.js aur  <version> <sha-amd64> <sha-arm64> <out-dir>   PKGBUILD + .SRCINFO
//
// Signing (InRelease / Release.gpg / repomd.xml.asc) and createrepo_c run in the workflow with the
// tools of the runner; this script writes the plain metadata so it can be tested anywhere.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const [command, ...rest] = process.argv.slice(2);
const hash = (file, algo) => crypto.createHash(algo).update(fs.readFileSync(file)).digest('hex');

// Reads the control file of a .deb with dpkg-deb (always present on the Ubuntu runner).
function debControl(file) {
  return execFileSync('dpkg-deb', ['-f', file], { encoding: 'utf8' }).trim();
}

function buildApt(debDir, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const debs = fs.readdirSync(debDir).filter((f) => f.endsWith('.deb')).sort();
  if (!debs.length) throw new Error(`No .deb files in ${debDir}`);
  const stanzas = [];
  for (const f of debs) {
    const full = path.join(debDir, f);
    if (path.resolve(debDir) !== path.resolve(outDir)) fs.copyFileSync(full, path.join(outDir, f));
    const size = fs.statSync(full).size;
    stanzas.push(`${debControl(full)}\nFilename: ./${f}\nSize: ${size}\nMD5sum: ${hash(full, 'md5')}\nSHA256: ${hash(full, 'sha256')}\n`);
  }
  const packages = `${stanzas.join('\n')}`;
  fs.writeFileSync(path.join(outDir, 'Packages'), packages);
  fs.writeFileSync(path.join(outDir, 'Packages.gz'), zlib.gzipSync(packages, { level: 9 }));
  const files = ['Packages', 'Packages.gz'].map((f) => ({ f, size: fs.statSync(path.join(outDir, f)).size, md5: hash(path.join(outDir, f), 'md5'), sha256: hash(path.join(outDir, f), 'sha256') }));
  const release = [
    'Origin: OpenCrate', 'Label: OpenCrate', 'Suite: stable', 'Codename: stable', 'Architectures: amd64 arm64', 'Components: main',
    'Description: OpenCrate packages for Debian, Ubuntu and derivatives',
    `Date: ${new Date().toUTCString()}`,
    'MD5Sum:', ...files.map((x) => ` ${x.md5} ${x.size} ${x.f}`),
    'SHA256:', ...files.map((x) => ` ${x.sha256} ${x.size} ${x.f}`)
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'Release'), `${release}\n`);
  console.log(`apt: ${debs.length} package(s) → ${outDir}`);
}

function buildAur(version, shaAmd64, shaArm64, outDir) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a release version: ${version}`);
  for (const s of [shaAmd64, shaArm64]) if (!/^[0-9a-f]{64}$/i.test(s)) throw new Error('A SHA-256 checksum is missing or malformed.');
  fs.mkdirSync(outDir, { recursive: true });
  const template = fs.readFileSync(path.join(__dirname, '..', 'packaging', 'aur', 'PKGBUILD.template'), 'utf8');
  fs.writeFileSync(path.join(outDir, 'PKGBUILD'), template.replace(/@VERSION@/g, version).replace('@SHA_AMD64@', shaAmd64.toLowerCase()).replace('@SHA_ARM64@', shaArm64.toLowerCase()));
  const base = 'https://github.com/Vasilakious/OpenCrate/releases/download';
  const srcinfo = `pkgbase = opencrate-bin
\tpkgdesc = Discover, install and maintain apps on Linux and Windows (prebuilt)
\tpkgver = ${version}
\tpkgrel = 1
\turl = https://github.com/Vasilakious/OpenCrate
\tarch = x86_64
\tarch = aarch64
\tlicense = LicenseRef-OpenCrate-Freeware
\tdepends = gtk3
\tdepends = nss
\tdepends = alsa-lib
\tdepends = libxss
\tdepends = libxtst
\tdepends = xdg-utils
\tdepends = libsecret
\toptdepends = flatpak: install apps from Flathub
\toptdepends = polkit: changes that need administrator rights
\toptdepends = quickemu: try distributions in a virtual machine
\tprovides = opencrate
\tconflicts = opencrate
\toptions = !strip
\toptions = !debug
\tsource_x86_64 = OpenCrate-${version}-amd64.deb::${base}/v${version}/OpenCrate-${version}-amd64.deb
\tsha256sums_x86_64 = ${shaAmd64.toLowerCase()}
\tsource_aarch64 = OpenCrate-${version}-arm64.deb::${base}/v${version}/OpenCrate-${version}-arm64.deb
\tsha256sums_aarch64 = ${shaArm64.toLowerCase()}

pkgname = opencrate-bin
`;
  fs.writeFileSync(path.join(outDir, '.SRCINFO'), srcinfo);
  console.log(`aur: opencrate-bin ${version} → ${outDir}`);
}

if (command === 'apt') buildApt(rest[0], rest[1]);
else if (command === 'aur') buildAur(rest[0], rest[1], rest[2], rest[3]);
else { console.error('Usage: linux-repo.js apt <debs> <out> | aur <version> <sha-amd64> <sha-arm64> <out>'); process.exit(2); }
