'use strict';
// Collects every user-facing English string in OpenCrate: HTML text, attributes,
// renderer/main-process string and template literals (with ${…} turned into {0},
// {1}…), and catalog content. Output: strings.json (deduplicated, stable order).
let ts;
try { ts = require('typescript'); } catch { console.error('This tool needs TypeScript: run "npm install --no-save typescript" in tools/i18n first.'); process.exit(1); }
const fs = require('node:fs'); const path = require('node:path');
const src = path.resolve(process.argv[2]);
const out = new Map(); // text -> origin
const add = (text, origin) => {
  if (typeof text !== 'string') return;
  const t = text.replace(/\s+/g, (m) => (m.includes('\n') ? m : ' ')).trim();
  if (!t || out.has(t)) return;
  const letters = t.replace(/\{\d+\}/g, '');
  if (!/[A-Za-z]{2,}/.test(letters)) return;
  out.set(t, origin);
};
const prose = (t) => {
  const s = t.trim();
  if (!s || s.length > 900) return false;
  if (/^(https?:|file:|ms-settings:|discord:|stremio:|data:)/i.test(s)) return false;
  if (/[`$]|=>|\b(?:const|function|return|document|window)\b|\\[nrt]|^[.#\[:]|^\w+[-_]\w+(?:[-_]\w+)*$|^[a-z]+$|^[A-Za-z]+\.[a-z]+|[{}](?!\d+\})|\(\)|^\/|^[\w.-]+\.(?:exe|json|js|html|css|ps1|bat|png|ico|asc)$/.test(s.replace(/\{\d+\}/g, '0'))) return false;
  if (/^[A-Z][A-Za-z]+(?:\.[A-Z][A-Za-z0-9]+)+$/.test(s)) return false; // package IDs
  if (/^(?:HKCU|HKLM)|OPENCRATE_|^--|^\/[A-Z]/.test(s)) return false;
  if (/^use strict$|^\w+:\w|^-|[=\[\]"\\]|^[0-9A-F]{16,}$|\b[A-Z][a-z]+[A-Z]\w*[A-Z]\w*\b/.test(s)) return false;
  const words = s.replace(/\{\d+\}/g, '').match(/[A-Za-z][A-Za-z'’]+/g) || [];
  if (!words.length) return false;
  if (words.length === 1) {
    const w = s.replace(/\{\d+\}/g, '').trim();
    if (/^(?:GET|HEAD|POST|UTF|JSON|SHA|HTTPS?|PGP|OK|PSPath|WinGet|OpenCrate|GitHub|Discord|SourceForge|Windows|Electron|PowerShell|Escape|Enter|Tab)\W*$/.test(w)) return false;
    return /^[A-Z][a-z]+[.…:!?]?$|^[A-Z]{3,}(?: [A-Z]+)*[.…:]?$/.test(w) || /^[A-Z][a-z]+(?: [a-z]+)+[.…:!?]?$/.test(w);
  }
  return true;
};
function fromCode(file, splitHtml) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const emit = (value) => {
    const parts = splitHtml ? value.split(/<[^>]*>/) : [value];
    // Translatable attributes inside HTML templates (title, aria-label, placeholder).
    if (splitHtml) for (const m of value.matchAll(/\b(?:title|aria-label|placeholder)="([^"]*)"/g)) {
      const v = m[1].replace(/&amp;/g, '&');
      if (/[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(v.replace(/\{\d+\}/g, ''))) add(v, path.basename(file));
    }
    for (let part of parts) {
      part = part.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
      // A segment that is only placeholders and punctuation would match anything: skip it.
      if (prose(part) && (splitHtml || /\s/.test(part.trim()))) add(part, path.basename(file));
    }
  };
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) emit(node.text);
    else if (ts.isTemplateExpression(node)) {
      let value = node.head.text;
      node.templateSpans.forEach((span, index) => { value += `{${index}}` + span.literal.text; });
      if (!/\$[A-Za-z_]|\[Console\]|ConvertFrom-Json/.test(value)) emit(value); // skip PowerShell scripts
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
// 1. HTML
const html = fs.readFileSync(path.join(src, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
for (const m of html.matchAll(/\b(?:title|aria-label|placeholder)="([^"]*)"/g)) if (/[A-Za-z]{3,}/.test(m[1])) add(m[1].replace(/&amp;/g, '&'), 'index.html');
for (const m of html.matchAll(/>([^<>]+)</g)) { const t = m[1].replace(/&amp;/g, '&').replace(/&nbsp;/g, ' '); if (/[A-Za-z]{2,}/.test(t)) add(t, 'index.html'); }
for (const m of html.matchAll(/\b(?:placeholder|title|aria-label)="([^"]+)"/g)) add(m[1].replace(/&amp;/g, '&'), 'index.html');
// Linux wording (1.6.0): data-linux / -title / -aria / -placeholder hold plain text, data-linux-html
// holds markup whose text segments are translated like any other HTML text.
const unescapeAttr = (v) => v.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
for (const m of html.matchAll(/\bdata-linux(?:-title|-aria|-placeholder)?="([^"]+)"/g)) add(unescapeAttr(m[1]), 'index.html');
for (const m of html.matchAll(/\bdata-linux-html="([^"]+)"/g)) for (const seg of unescapeAttr(m[1]).split(/<[^>]+>/)) if (/[A-Za-z]{2,}/.test(seg)) add(seg, 'index.html');
// 2. Code
const jsIn = (dir) => fs.readdirSync(path.join(src, dir)).filter((f) => f.endsWith('.js')).sort().map((f) => path.join(src, dir, f));
for (const file of jsIn('renderer')) fromCode(file, true);
fromCode(path.join(src, 'main.js'), false);
for (const file of [...jsIn('main'), ...jsIn('main/platform')]) fromCode(file, false);
// 3. Catalog content (product, publisher and resource names stay in their original form)
for (const catalogFile of ['catalog.json', 'catalog-linux.json']) {
const c = JSON.parse(fs.readFileSync(path.join(src, catalogFile), 'utf8'));
const pick = (o, keys) => keys.forEach((k) => add(o?.[k], 'catalog'));
c.categories.forEach((x) => pick(x, ['label']));
c.profiles.forEach((x) => pick(x, ['name', 'description']));
c.apps.forEach((x) => { pick(x, ['kind', 'description', 'strength', 'notice']); (x.tags || []).forEach((t) => add(t, 'catalog')); });
(c.browserExtensions || []).forEach((x) => { pick(x, ['kind', 'description', 'notice']); (x.tags || []).forEach((t) => add(t, 'catalog')); });
Object.values(c.recommendations || {}).flat().forEach((x) => { pick(x, ['description', 'badge']); if (x.type === 'link') add(x.name, 'catalog'); });
c.resources.forEach((x) => pick(x, ['category', 'description', 'kind', 'badge', 'name']));
c.guides.forEach((x) => { pick(x, ['title', 'summary', 'time']); (x.steps || []).forEach((t) => add(t, 'catalog')); });
c.debloat.forEach((x) => pick(x, ['title', 'description', 'category', 'risk']));
}
add('BY {0}', 'renderer.js'); // card publisher line
// Short template fragments the prose filter cannot recognise on its own.
['Updating {0}…', '{0} h ago', 'Delete “{0}”?', '{0} cores', '{0} threads', 'swap {0}', '{0} VRAM', 'driver {0}', 'removable', 'health {0}%', '{0} cycles', 'Drive {0}', 'Battery {0}', 'Graphics {0}', 'page file {0}', 'saved {0}', 'Flatpak', 'package', 'service', 'app', 'driver', 'device', 'network-facing', 'background task', 'blocked', 'app removed'].forEach((t) => add(t, 'renderer.js'));
// Catalog tags are lowercase single words; they were added above regardless of the prose filter.
// Keep the ids of strings already in the output file so existing translations stay aligned.
let previous = []; try { previous = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')); } catch { /* first run */ }
const known = new Map(previous.map((e) => [e.text, e.id])); let next = previous.reduce((m, e) => Math.max(m, e.id), 0);
const list = [...out.entries()].map(([text, origin]) => ({ id: known.get(text) || ++next, origin, text })).sort((a, b) => a.id - b.id);
fs.writeFileSync(process.argv[3], JSON.stringify(list, null, 1));
const by = {}; for (const e of list) by[e.origin] = (by[e.origin] || 0) + 1;
console.log(list.length, 'strings', by, 'words', list.reduce((n, e) => n + e.text.split(/\s+/).length, 0));
