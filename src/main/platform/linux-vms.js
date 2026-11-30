'use strict';
// OpenCrate 1.6.3 — try a distribution in a virtual machine with Quickemu.
//
// quickget downloads the distribution's installer image and writes a ready VM configuration;
// quickemu starts it with sensible defaults (KVM, SPICE display, UEFI). OpenCrate keeps these
// VMs in ~/VMs, streams quickget's progress to the activity console and lists the VMs it finds
// there so they can be started again or moved to the Trash.
//
// Quickemu is packaged in Debian 13+, Ubuntu 25.04+ (universe) and Fedora 41+; elsewhere OpenCrate
// explains how to get it instead of adding third-party repositories by itself.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Catalogue distribution id → quickget OS name and preferred edition (first match wins).
const QUICKGET = {
  'linux-mint': { os: 'linuxmint', editions: ['cinnamon'] },
  ubuntu: { os: 'ubuntu' },
  fedora: { os: 'fedora', editions: ['Workstation'] },
  'kde-fedora': { os: 'fedora', editions: ['KDE'] },
  'pop-os': { os: 'popos', editions: ['intel', 'nvidia'] },
  'zorin-os': { os: 'zorin', editions: ['core64', 'core'] },
  kubuntu: { os: 'kubuntu' },
  debian: { os: 'debian', editions: ['gnome', 'standard'] },
  bazzite: { os: 'bazzite', editions: ['gnome', 'kde'] },
  cachyos: { os: 'cachyos', editions: ['desktop'] },
  endeavouros: { os: 'endeavouros' },
  manjaro: { os: 'manjaro', editions: ['kde', 'plasma', 'gnome'] },
  'arch-linux': { os: 'archlinux' },
  'opensuse-tumbleweed': { os: 'opensuse', release: 'tumbleweed' },
  'elementary-os': { os: 'elementary' },
  'mx-linux': { os: 'mxlinux', editions: ['Xfce', 'KDE'] },
  nobara: { os: 'nobara', editions: ['official', 'kde'] },
  nixos: { os: 'nixos', editions: ['gnome', 'plasma6', 'plasma5'] }
};
// Never starts with '-', so a value can not be read as an option by quickget or quickemu.
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

/** quickget prints "- Releases: 22.04 24.04 …" and "- Editions: …" when a release is missing. */
function parseChoices(text) {
  const out = { releases: [], editions: [] };
  for (const line of String(text || '').split('\n')) {
    const r = /Releases?:\s*(.+)$/i.exec(line); if (r) out.releases = r[1].trim().split(/\s+/).filter((x) => SAFE_NAME.test(x));
    const e = /Editions?:\s*(.+)$/i.exec(line); if (e) out.editions = e[1].trim().split(/\s+/).filter((x) => SAFE_NAME.test(x));
  }
  return out;
}
/** Newest stable release: highest version number, ignoring daily/dev builds. */
function pickRelease(releases) {
  const stable = releases.filter((r) => !/daily|devel|dev$|beta|rc|alpha|unstable|testing|sid/i.test(r));
  const list = stable.length ? stable : releases;
  const numeric = list.filter((r) => /^\d+(\.\d+)*$/.test(r));
  if (numeric.length) return numeric.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  return list.includes('latest') ? 'latest' : list[list.length - 1] || null;
}
function pickEdition(available, preferred = []) {
  if (!available.length) return null;
  for (const p of preferred) { const hit = available.find((e) => e.toLowerCase() === p.toLowerCase()); if (hit) return hit; }
  return available[0];
}

function createLinuxVms(deps) {
  const { run, which, homePath, sys, log, shell } = deps;
  const vmDir = () => homePath('VMs');
  const present = () => Boolean(which('quickemu') && which('quickget'));

  function packageAvailability() {
    const s = sys();
    const id = String(s.id || '').toLowerCase(); const version = Number(String(s.version || '').split('.')[0]) || 0;
    if (s.family === 'fedora' && (id !== 'fedora' || version >= 41)) return { packaged: true };
    if (id === 'debian' && version >= 13) return { packaged: true };
    if (id === 'ubuntu' && Number(s.version) >= 25.04) return { packaged: true };
    if (s.family === 'debian') return { packaged: false, howTo: 'Ubuntu 24.04 and older: add the Quickemu PPA (sudo add-apt-repository ppa:flexiondotorg/quickemu), then sudo apt install quickemu qemu-system-modules-spice.', url: 'https://github.com/quickemu-project/quickemu/wiki/01-Installation' };
    if (s.family === 'arch') return { packaged: false, howTo: 'Quickemu is in the AUR: install it with your AUR helper, for example yay -S quickemu.', url: 'https://aur.archlinux.org/packages/quickemu' };
    return { packaged: false, howTo: 'See the Quickemu installation guide for your distribution.', url: 'https://github.com/quickemu-project/quickemu/wiki/01-Installation' };
  }

  function listVms() {
    let files = [];
    try { files = fs.readdirSync(vmDir()).filter((f) => f.endsWith('.conf') && SAFE_NAME.test(f)); } catch { return []; }
    return files.map((f) => {
      const conf = path.join(vmDir(), f); const name = f.replace(/\.conf$/, '');
      let size = 0;
      try { for (const x of fs.readdirSync(path.join(vmDir(), name))) { try { size += fs.statSync(path.join(vmDir(), name, x)).size; } catch { /* skip */ } } } catch { /* no disk yet */ }
      let created = null; try { created = fs.statSync(conf).mtime.toISOString(); } catch { /* ignore */ }
      return { id: name, name, size, created };
    }).sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  async function status() {
    const kvm = fs.existsSync('/dev/kvm');
    return { ok: true, supported: true, installed: present(), kvm, folder: vmDir(), vms: listVms(), distros: Object.keys(QUICKGET), ...packageAvailability() };
  }

  async function create(_event, payload = {}) {
    const def = QUICKGET[String(payload?.distroId || '')];
    if (!def) return { ok: false, message: 'OpenCrate does not know how to make a VM for this distribution.' };
    if (!present()) return { ok: false, missing: true, message: 'Quickemu is not installed.' };
    fs.mkdirSync(vmDir(), { recursive: true });
    const operationId = typeof payload.operationId === 'string' ? payload.operationId : null;
    const channel = { channel: 'installer:log', payload: { appId: 'vm' }, operationId };
    let release = def.release || null; let edition = null;
    // Ask quickget which releases and editions exist (it prints them when the release is missing).
    const probe = await run('quickget', [def.os], { timeout: 120000, cwd: vmDir(), maxOutput: 64 * 1024 });
    const choices = parseChoices(`${probe.output || ''}\n${probe.stdout || ''}\n${probe.stderr || ''}`);
    if (!release) release = pickRelease(choices.releases);
    if (!release) return { ok: false, message: `quickget did not list any ${def.os} release. Update Quickemu and try again.` };
    edition = pickEdition(choices.editions, def.editions || []);
    const args = [def.os, release, ...(edition ? [edition] : [])];
    log('vm', `▶ quickget ${args.join(' ')}  (in ${vmDir()})`);
    const r = await run('quickget', args, { ...channel, timeout: 6 * 60 * 60 * 1000, downloadIdleTimeout: 15 * 60 * 1000, cwd: vmDir(), maxOutput: 256 * 1024 });
    const confName = `${args.join('-')}.conf`;
    const conf = path.join(vmDir(), confName);
    if (!r.ok || !fs.existsSync(conf)) {
      const found = listVms().find((v) => v.id.startsWith(`${def.os}-${release}`));
      if (!found) return { ok: false, cancelled: r.cancelled, message: r.cancelled ? 'Download cancelled.' : `quickget did not finish. ${String(r.output || '').trim().split('\n').pop() || ''}`.trim() };
      return start(null, { id: found.id });
    }
    return start(null, { id: confName.replace(/\.conf$/, '') });
  }

  async function start(_event, payload = {}) {
    const id = String(payload?.id || '');
    if (!SAFE_NAME.test(id) || !fs.existsSync(path.join(vmDir(), `${id}.conf`))) return { ok: false, message: 'That VM was not found.' };
    if (!present()) return { ok: false, missing: true, message: 'Quickemu is not installed.' };
    const child = spawn('quickemu', ['--vm', `${id}.conf`], { cwd: vmDir(), detached: true, stdio: 'ignore' });
    child.on('error', () => {}); child.unref();
    log('vm', `▶ quickemu --vm ${id}.conf`);
    return { ok: true, message: `${id} is starting in its own window.`, vms: listVms() };
  }

  async function remove(_event, payload = {}) {
    const id = String(payload?.id || '');
    if (!SAFE_NAME.test(id)) return { ok: false, message: 'That VM was not found.' };
    const targets = [path.join(vmDir(), `${id}.conf`), path.join(vmDir(), id)].filter((p) => fs.existsSync(p));
    if (!targets.length) return { ok: false, message: 'That VM was not found.' };
    for (const p of targets) {
      if (path.dirname(p) !== vmDir()) continue; // never outside ~/VMs
      try { await shell.trashItem(p); } catch (error) { return { ok: false, message: `Could not move ${path.basename(p)} to the Trash: ${error.message}` }; }
    }
    return { ok: true, message: `${id} was moved to the Trash.`, vms: listVms() };
  }

  const handlers = {
    'vm:status': async () => status(),
    'vm:create': create,
    'vm:start': start,
    'vm:remove': remove
  };
  return { handlers, status, listVms, create, start, remove };
}

module.exports = { createLinuxVms, QUICKGET, parseChoices, pickRelease, pickEdition };
