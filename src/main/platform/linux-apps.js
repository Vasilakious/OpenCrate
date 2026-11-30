'use strict';
// OpenCrate 1.6.3 — Linux: pin apps to their version, release notes before an update, and
// app usage for the “not opened in months” hint.
//
// Pins use each tool's own lock, so system updates respect them too: `flatpak mask`, `snap refresh
// --hold`, `apt-mark hold`, `dnf versionlock` and `zypper addlock`. Arch has no command-line lock
// (it is IgnorePkg in pacman.conf), so there OpenCrate only skips the app in its own updates.
// Release notes for Flatpak apps come from Flathub's AppStream data. App usage comes from GNOME
// Shell's application_state file, which records when each app was last used.
const fs = require('node:fs');
const https = require('node:https');

const FLATPAK_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/;

function stripHtml(html) {
  return String(html || '').replace(/<\/(p|li|ul|ol)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();
}
function parseGnomeAppState(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<application\s+([^>]*)\/?>/g)) {
    const attrs = Object.fromEntries([...m[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    if (!attrs.id) continue;
    const seen = Number(attrs['last-seen']);
    out.push({ desktopId: attrs.id, score: Number(attrs.score) || 0, lastRun: Number.isFinite(seen) && seen > 0 ? seen * 1000 : null });
  }
  return out;
}

function createLinuxApps(deps) {
  const { run, runRoot, sys, homePath, parsePackageId, getStore, saveStore, stepResults } = deps;

  function getJson(url, limit = 2 * 1024 * 1024) {
    return new Promise((resolve) => {
      const u = new URL(url);
      if (u.protocol !== 'https:' || u.hostname !== 'flathub.org') { resolve(null); return; }
      const req = https.get(u, { headers: { 'User-Agent': 'OpenCrate (release notes)', Accept: 'application/json' }, timeout: 20000 }, (res) => {
        if (res.statusCode !== 200) { res.resume(); resolve(null); return; }
        let body = ''; res.setEncoding('utf8');
        res.on('data', (c) => { body += c; if (body.length > limit) req.destroy(); });
        res.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve(null); } });
      });
      req.on('timeout', () => req.destroy()); req.on('error', () => resolve(null));
    });
  }

  async function setPin(_event, payload = {}) {
    const ref = parsePackageId(payload?.packageId);
    if (!ref || ref.kind === 'system') return { ok: false, message: 'This app cannot be pinned.' };
    const pinned = payload.pinned !== false;
    const s = sys(); let ok = false; let lockedBy = null; let note = '';
    if (ref.kind === 'flatpak') {
      const args = ['mask', ...(pinned ? [] : ['--remove']), `--${ref.scope}`, ref.app];
      const r = ref.scope === 'system' ? await runRoot(`flatpak ${args.join(' ')}; echo "OPENCRATE_STEP:mask:$?"`) : await run('flatpak', args, { timeout: 30000 });
      ok = ref.scope === 'system' ? stepResults(r.output).mask === 0 : (r.ok || (!pinned && /no current masked|not masked/i.test(r.output || '')));
      lockedBy = 'flatpak mask';
      if (r.declined) return { ok: false, declined: true, message: r.message };
    } else if (ref.kind === 'snap') {
      const r = await runRoot(`snap refresh ${pinned ? '--hold=forever' : '--unhold'} '${ref.name}'; echo "OPENCRATE_STEP:hold:$?"`);
      if (r.declined) return { ok: false, declined: true, message: r.message };
      ok = stepResults(r.output).hold === 0; lockedBy = 'snap hold';
    } else if (ref.kind === 'pkg') {
      const cmd = { debian: pinned ? `apt-mark hold '${ref.name}'` : `apt-mark unhold '${ref.name}'`, fedora: pinned ? `dnf versionlock add '${ref.name}'` : `dnf versionlock delete '${ref.name}'`, suse: pinned ? `zypper --non-interactive addlock '${ref.name}'` : `zypper --non-interactive removelock '${ref.name}'` }[s.family];
      if (cmd) {
        const r = await runRoot(`${cmd}; echo "OPENCRATE_STEP:lock:$?"`);
        if (r.declined) return { ok: false, declined: true, message: r.message };
        ok = stepResults(r.output).lock === 0; lockedBy = cmd.split(' ').slice(0, 2).join(' ');
        if (!ok && s.family === 'fedora') note = ' Install the dnf versionlock plugin (python3-dnf-plugin-versionlock) so dnf respects the pin too.';
      } else note = ' pacman has no command for this: add the package to IgnorePkg in /etc/pacman.conf to stop pacman updating it too.';
    }
    const store = getStore();
    if (!store.pins || typeof store.pins !== 'object') store.pins = {};
    if (pinned) store.pins[payload.packageId] = { version: String(payload.version || '').slice(0, 60), name: String(payload.name || payload.packageId).slice(0, 120), at: new Date().toISOString(), lockedBy: ok ? lockedBy : null };
    else delete store.pins[payload.packageId];
    saveStore();
    const name = payload.name || ref.app || ref.name;
    return { ok: true, pinned, pins: store.pins, message: pinned ? `${name} stays on its current version${ok ? '' : ' in OpenCrate.'}${note}` : `${name} will be offered updates again.${note && !ok ? note : ''}` };
  }

  async function releaseNotes(_event, payload = {}) {
    const ref = parsePackageId(payload?.packageId);
    if (ref?.kind !== 'flatpak' || !FLATPAK_ID.test(ref.app)) return { ok: true, notes: '', url: '', message: 'Release notes are shown for Flatpak apps. Distribution packages list their changes in your package manager.' };
    const data = await getJson(`https://flathub.org/api/v2/appstream/${encodeURIComponent(ref.app)}`);
    const releases = Array.isArray(data?.releases) ? data.releases : [];
    const wanted = String(payload.version || '');
    const release = releases.find((r) => String(r.version) === wanted) || releases[0];
    if (!release) return { ok: true, notes: '', url: `https://flathub.org/apps/${ref.app}`, message: 'Flathub has no release notes for this app.' };
    return { ok: true, version: String(release.version || ''), notes: stripHtml(release.description).slice(0, 6000), url: release.url?.details || `https://flathub.org/apps/${ref.app}` };
  }

  async function usage() {
    const file = homePath('.local', 'share', 'gnome-shell', 'application_state');
    let xml = null; try { xml = fs.readFileSync(file, 'utf8'); } catch { /* not GNOME */ }
    if (!xml) return { ok: true, supported: false, items: [], message: 'App usage is recorded by GNOME; other desktops do not keep it.' };
    return { ok: true, supported: true, items: parseGnomeAppState(xml), unusedDays: 180 };
  }

  const handlers = {
    'package:pin': setPin,
    'package:release-notes': releaseNotes,
    'installed:usage': async () => usage()
  };
  return { handlers, setPin, releaseNotes, usage };
}

module.exports = { createLinuxApps, parseGnomeAppState, stripHtml };
