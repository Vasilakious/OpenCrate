#!/usr/bin/env node
// Publishes OpenCrate's software catalogue as a signed data file, so new apps reach users
// without a new OpenCrate release. See docs/CATALOG-UPDATES.md.
//
//   node scripts/catalog.js keygen            one-time: create the signing key
//   node scripts/catalog.js publish           sign src/catalog*.json into catalog/
//   node scripts/catalog.js verify            check catalog/ against the public key
//   node scripts/catalog.js validate          check src/catalog*.json without signing
//
// Options: --key <file>        private key (default: ~/.opencrate/catalog-signing-key.pem,
//                              or the OPENCRATE_CATALOG_KEY environment variable holding the PEM)
//          --min-app <version> oldest OpenCrate allowed to use this catalogue (default 1.6.2)
//          --force             keygen: replace an existing key (old apps will reject new catalogues)
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } = require('node:crypto');
const { validateCatalogData, DATA_SECTIONS } = require('../src/main/catalog-validate');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'catalog');
const PUBLIC_KEY = path.join(SRC, 'catalog-public-key.pem');
const DEFAULT_KEY = path.join(os.homedir(), '.opencrate', 'catalog-signing-key.pem');
const PLATFORMS = [{ platform: 'windows', file: 'catalog.json' }, { platform: 'linux', file: 'catalog-linux.json' }];
const FORMAT_MIN_APP = '1.6.2';

const args = process.argv.slice(2);
const command = args[0];
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name) => args.includes(name);
const fail = (message) => { console.error(`\n✖ ${message}\n`); process.exit(1); };
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function loadPrivateKey() {
  const fromEnv = process.env.OPENCRATE_CATALOG_KEY;
  const file = option('--key') || DEFAULT_KEY;
  let pem;
  if (fromEnv && fromEnv.includes('PRIVATE KEY')) pem = fromEnv;
  else if (fs.existsSync(file)) pem = fs.readFileSync(file, 'utf8');
  else fail(`No signing key found at ${file}. Run "node scripts/catalog.js keygen" once, or pass --key <file>.`);
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') fail('The signing key must be an Ed25519 key.');
  return key;
}
function loadPublicKey() {
  if (!fs.existsSync(PUBLIC_KEY)) fail('src/catalog-public-key.pem is missing. Run "node scripts/catalog.js keygen" first.');
  return createPublicKey(fs.readFileSync(PUBLIC_KEY, 'utf8'));
}
function validateAll() {
  let ok = true;
  for (const { platform, file } of PLATFORMS) {
    const data = readJson(path.join(SRC, file));
    const result = validateCatalogData(data, platform);
    if (result.ok) console.log(`✔ ${file}: ${data.apps.length} apps, ${(data.browserExtensions || []).length} plugins — valid`);
    else { ok = false; console.error(`✖ ${file}:\n  - ${result.problems.join('\n  - ')}`); }
  }
  return ok;
}
// Serials look like 2026113001: the date plus a two-digit counter, always increasing.
function nextSerial() {
  const today = Number(new Date().toISOString().slice(0, 10).replace(/-/g, '')) * 100;
  let highest = 0;
  for (const { file, platform } of PLATFORMS) {
    highest = Math.max(highest, Number(readJson(path.join(SRC, file)).serial) || 0);
    const published = path.join(OUT, `catalog-${platform}.json`);
    if (fs.existsSync(published)) highest = Math.max(highest, Number(readJson(published).serial) || 0);
  }
  return Math.max(today + 1, highest + 1);
}
// Optional extra translations for catalogue text (catalog/translations-el.json etc.:
// { "English text": "translation" }). Only entries used by the catalogue are shipped.
function translationsFor(data) {
  const texts = new Set();
  const walk = (v) => { if (typeof v === 'string') texts.add(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(data);
  const out = {};
  for (const language of ['el', 'es']) {
    const file = path.join(OUT, `translations-${language}.json`);
    if (!fs.existsSync(file)) continue;
    const entries = Object.entries(readJson(file)).filter(([source, target]) => texts.has(source) && typeof target === 'string');
    if (entries.length) out[language] = Object.fromEntries(entries);
  }
  return out;
}
function updateIntegrity() {
  require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, 'update-integrity.js')], { stdio: 'inherit' });
}

if (command === 'keygen') {
  const file = option('--key') || DEFAULT_KEY;
  if (fs.existsSync(file) && !flag('--force')) fail(`A signing key already exists at ${file}. Keep using it. (--force replaces it, but OpenCrate versions built with the old public key will then reject your catalogues.)`);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(PUBLIC_KEY, publicKey.export({ type: 'spki', format: 'pem' }));
  updateIntegrity();
  console.log(`\n✔ Private key: ${file}\n  Keep it OFF GitHub and back it up (password manager or an encrypted USB stick).\n  Anyone with this file can publish catalogues that OpenCrate trusts.\n✔ Public key:  src/catalog-public-key.pem (commit this; it is built into OpenCrate)\n\nNext: release an OpenCrate version that contains this public key. From then on, run\n"node scripts/catalog.js publish" after editing the catalogue and push the catalog/ folder.\n`);
} else if (command === 'validate') {
  if (!validateAll()) process.exit(1);
} else if (command === 'publish') {
  if (!validateAll()) fail('Fix the problems above, then publish again.');
  const key = loadPrivateKey();
  const pub = loadPublicKey();
  const minAppVersion = option('--min-app') || FORMAT_MIN_APP;
  const serial = nextSerial();
  const publishedAt = new Date().toISOString();
  fs.mkdirSync(OUT, { recursive: true });
  for (const { platform, file } of PLATFORMS) {
    const sourceFile = path.join(SRC, file);
    const data = readJson(sourceFile);
    const target = path.join(OUT, `catalog-${platform}.json`);
    const previous = fs.existsSync(target) ? readJson(target) : null;
    const catalog = Object.fromEntries(DATA_SECTIONS.filter((s) => data[s] !== undefined).map((s) => [s, data[s]]));
    const envelope = { kind: 'opencrate-catalog', format: 1, platform, serial, publishedAt, minAppVersion, catalog, translations: translationsFor(catalog) };
    const bytes = Buffer.from(JSON.stringify(envelope));
    const signature = sign(null, bytes, key);
    if (!verify(null, bytes, pub, signature)) fail('The private key does not match src/catalog-public-key.pem. Use the key created with keygen.');
    fs.writeFileSync(target, bytes);
    fs.writeFileSync(`${target}.sig`, `${signature.toString('base64')}\n`);
    // The bundled copy carries the same serial, so the next release does not re-download it.
    data.serial = serial;
    writeJson(sourceFile, data);
    const before = new Set((previous?.catalog?.apps || []).map((a) => a.id));
    const after = new Set(catalog.apps.map((a) => a.id));
    const added = catalog.apps.filter((a) => !before.has(a.id)).map((a) => a.name);
    const removed = [...before].filter((id) => !after.has(id));
    console.log(`✔ catalog/catalog-${platform}.json — serial ${serial}, ${catalog.apps.length} apps (${(bytes.length / 1024).toFixed(0)} KB)${previous ? `, +${added.length}/−${removed.length} since the last publish` : ''}${added.length && previous ? `: ${added.slice(0, 10).join(', ')}${added.length > 10 ? '…' : ''}` : ''}`);
  }
  updateIntegrity();
  console.log('\nCommit and push the catalog/ folder (and src/catalog*.json, src/integrity.json).\nOpenCrate checks for it within 12 hours, or right away with Settings → Catalogue → Check now.\n');
} else if (command === 'verify') {
  const pub = loadPublicKey();
  let ok = true;
  for (const { platform } of PLATFORMS) {
    const target = path.join(OUT, `catalog-${platform}.json`);
    if (!fs.existsSync(target)) { console.log(`– catalog/catalog-${platform}.json not published yet`); continue; }
    const bytes = fs.readFileSync(target);
    const signature = Buffer.from(fs.readFileSync(`${target}.sig`, 'utf8').trim(), 'base64');
    const envelope = JSON.parse(bytes.toString('utf8'));
    const signed = verify(null, bytes, pub, signature);
    const valid = validateCatalogData(envelope.catalog, platform);
    ok = ok && signed && valid.ok && envelope.platform === platform;
    console.log(`${signed && valid.ok ? '✔' : '✖'} catalog/catalog-${platform}.json — serial ${envelope.serial}, signature ${signed ? 'valid' : 'INVALID'}, data ${valid.ok ? 'valid' : `invalid: ${valid.problems.slice(0, 3).join('; ')}`}`);
  }
  if (!ok) process.exit(1);
} else {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 15).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(command ? 1 : 0);
}
