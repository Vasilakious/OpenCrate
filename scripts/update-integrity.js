#!/usr/bin/env node
// Regenerates src/integrity.json: SHA-256 of every file in src/ (plus package.json), and of the
// source-tree support files the self-repair check verifies when OpenCrate runs from source.
// Run after any change to the app:  npm run integrity
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const SOURCE_FILES = [
  'START-OPENCRATE.bat', 'INSTALL-DEPENDENCIES.bat', 'INSTALL-DEPENDENCIES.ps1', 'REPAIR-OPENCRATE.bat', 'REPAIR-OPENCRATE.ps1',
  'CHECK-OPENCRATE.bat', 'BUILD-WINDOWS-INSTALLERS.bat', '.github/workflows/windows-release.yml', 'assets/opencrate.ico',
  'assets/opencrate.png', 'README.md', 'QUICKSTART.md', 'CHANGELOG.md', 'CATALOG-SOURCES.md', 'RELEASE-GUIDE.md',
  'PACKAGE-DOWNLOAD-RELIABILITY.md', 'WINDOWS-RELIABILITY-TESTS.md', 'LICENSE', 'build/installer.nsh', 'scripts/ci-build.ps1',
  'scripts/verify-signatures.ps1', 'scripts/build-signed.ps1', 'scripts/make-winget-manifest.js', 'docs/WINDOWS-TRUST.md',
  'docs/RELEASE-NOTES-TEMPLATE.md', 'start-opencrate.sh'
];

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function walk(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), relative));
    else if (entry.isFile() && relative !== 'integrity.json') out.push(relative);
  }
  return out;
}

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const files = {};
for (const relative of walk(SRC).sort()) files[relative] = sha256(path.join(SRC, relative));
files['../package.json'] = sha256(path.join(ROOT, 'package.json'));
const sourceFiles = {};
const missing = [];
for (const relative of SOURCE_FILES) {
  const absolute = path.join(ROOT, relative);
  if (fs.existsSync(absolute)) sourceFiles[`../${relative}`] = sha256(absolute); else missing.push(relative);
}
fs.writeFileSync(path.join(SRC, 'integrity.json'), `${JSON.stringify({ version, algorithm: 'sha256', files, sourceFiles }, null, 2)}\n`);
console.log(`integrity.json: ${Object.keys(files).length} runtime files, ${Object.keys(sourceFiles).length} source files (version ${version}).`);
if (missing.length) { console.error(`Missing source files: ${missing.join(', ')}`); process.exitCode = 1; }
