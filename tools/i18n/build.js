'use strict';
// Builds src/locales/<lang>.js from strings.json + tr/*.txt ("id¦greek¦spanish").
// Validates that every translation keeps the same {n} placeholders as its source.
const fs = require('node:fs'); const path = require('node:path');
const [stringsFile, trDir, outDir] = process.argv.slice(2);
const strings = new Map(JSON.parse(fs.readFileSync(stringsFile, 'utf8')).map((e) => [e.id, e.text]));
const langs = ['el', 'es']; const maps = { el: {}, es: {} }; const problems = []; const seen = new Set();
const holes = (t) => (t.match(/\{\d+\}/g) || []).sort().join(',');
for (const file of fs.readdirSync(trDir).filter((f) => f.endsWith('.txt')).sort()) {
  for (const [n, line] of fs.readFileSync(path.join(trDir, file), 'utf8').split('\n').entries()) {
    if (!line.trim()) continue;
    const parts = line.split('¦');
    if (parts.length !== 3) { problems.push(`${file}:${n + 1} has ${parts.length} fields`); continue; }
    const id = Number(parts[0]); const source = strings.get(id);
    if (!source) { problems.push(`${file}:${n + 1} unknown id ${parts[0]}`); continue; }
    seen.add(id);
    langs.forEach((lang, i) => {
      const value = parts[i + 1].replace(/\\n/g, '\n').trim();
      if (!value || value === source) return;
      if (holes(value) !== holes(source)) { problems.push(`${file}:${n + 1} id ${id} ${lang} placeholders ${holes(value)} ≠ ${holes(source)}`); return; }
      maps[lang][source] = value;
    });
  }
}
fs.mkdirSync(outDir, { recursive: true });
for (const lang of langs) {
  const sorted = Object.fromEntries(Object.entries(maps[lang]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const header = `'use strict';\n// OpenCrate interface translations (${lang}). Generated from tools/i18n; keys are the English source text.\n`;
  fs.writeFileSync(path.join(outDir, `${lang}.js`), `${header}window.OPENCRATE_LOCALES = window.OPENCRATE_LOCALES || {};\nwindow.OPENCRATE_LOCALES.${lang} = ${JSON.stringify(sorted, null, 1)};\n`);
}
const missing = [...strings.keys()].filter((id) => !seen.has(id));
console.log(`el ${Object.keys(maps.el).length} · es ${Object.keys(maps.es).length} · covered ${seen.size}/${strings.size} · missing ${missing.length}${missing.length ? ` (first: ${missing.slice(0, 8).join(', ')})` : ''}`);
if (problems.length) { console.log(problems.join('\n')); process.exitCode = 1; }
