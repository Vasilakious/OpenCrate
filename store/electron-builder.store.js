'use strict';
// electron-builder configuration for the Microsoft Store (MSIX/AppX) package.
// Usage, from the project folder on Windows:
//   npx electron-builder --win appx --x64 --config store/electron-builder.store.js --publish never
// It reuses the normal "build" section of package.json and adds the Store identity from
// store/identity.json. The Store signs the package itself, so no certificate is needed.
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const identity = require('./identity-check').readIdentity(path.join(__dirname, 'identity.json'));

const base = pkg.build || {};
// Store details for the app at runtime (src/main/store-package.js). They go next to app.asar as
// resources/opencrate-store.json rather than into package.json, whose checksum Repair verifies.
const metaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencrate-store-'));
const metaFile = path.join(metaDir, 'opencrate-store.json');
fs.writeFileSync(metaFile, `${JSON.stringify({ storeId: identity.storeId, unvirtualized: true }, null, 2)}\n`);

module.exports = {
  ...base,
  // The command-line helper (opencrate.cmd) lives next to OpenCrate.exe in the normal installers.
  // The Store program folder is versioned and read-only, so the Store version does not ship it.
  win: { ...(base.win || {}), extraFiles: [] },
  extraResources: [...(base.extraResources || []), { from: metaFile, to: 'opencrate-store.json' }],
  artifactName: 'OpenCrate-${version}-store-${arch}.${ext}',
  appx: {
    applicationId: 'OpenCrate',
    identityName: identity.identityName,
    publisher: identity.publisher,
    publisherDisplayName: identity.publisherDisplayName,
    displayName: 'OpenCrate',
    backgroundColor: 'transparent',
    showNameOnTiles: false,
    languages: ['en-US', 'el-GR', 'es-ES'],
    minVersion: '10.0.19041.0',
    maxVersionTested: '10.0.26100.0',
    // Our own manifest: it declares the opencrate:// links, the opencrate-app.exe alias used for
    // start-at-sign-in, and the unvirtualizedResources capability (see STORE-GUIDE.md).
    customManifestPath: path.join(__dirname, 'AppxManifest.xml')
  }
};
