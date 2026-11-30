#!/usr/bin/env node
// Builds the ARM64 Linux packages (AppImage, .deb, .rpm) with the file names the updater and the
// release workflow expect: OpenCrate-<version>-aarch64.AppImage, -arm64.deb and -aarch64.rpm.
//
// electron-builder fills in ${version} and ${ext} itself. Passing them inside an npm script would
// let the shell replace them with nothing first (OpenCrate--aarch64.), so the arguments are passed
// here directly, without a shell.
'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const names = {
  appImage: 'OpenCrate-${version}-aarch64.${ext}',
  deb: 'OpenCrate-${version}-arm64.${ext}',
  rpm: 'OpenCrate-${version}-aarch64.${ext}'
};
const args = ['--linux', 'AppImage', 'deb', 'rpm', '--arm64', '--publish', 'never',
  ...Object.entries(names).map(([target, name]) => `-c.${target}.artifactName=${name}`)];

if (process.argv.includes('--print')) { console.log(JSON.stringify(args)); process.exit(0); }

const pkg = require.resolve('electron-builder/package.json');
const bin = require(pkg).bin;
const cli = path.join(path.dirname(pkg), typeof bin === 'string' ? bin : bin['electron-builder']);
const r = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit', cwd: path.resolve(__dirname, '..') });
process.exit(r.status === null ? 1 : r.status);
