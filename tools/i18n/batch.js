// Prints translation batch N (about 1,000 words each) as "id<TAB>text" with newlines escaped.
const list = require('./strings.json'); const n = Number(process.argv[2]);
const batches = []; let cur = []; let words = 0;
for (const e of list) { const w = e.text.split(/\s+/).length; if (cur.length && (words + w > 1000 || cur.length >= 150)) { batches.push(cur); cur = []; words = 0; } cur.push(e); words += w; }
if (cur.length) batches.push(cur);
if (Number.isNaN(n)) { console.log(batches.length, 'batches'); process.exit(0); }
for (const e of batches[n - 1]) console.log(`${e.id}\t${e.text.replace(/\n/g, '\\n')}`);
