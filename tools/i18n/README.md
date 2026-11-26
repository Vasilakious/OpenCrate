# OpenCrate translations

OpenCrate translates its interface with a small engine (`src/i18n.js`) and two
pre-built dictionaries (`src/locales/el.js`, `src/locales/es.js`). The dictionaries
are keyed by the English text, so the source code stays in plain English and no
translation keys are needed.

- The engine translates text nodes and the `placeholder`, `title` and `aria-label`
  attributes, and watches the page so anything rendered later is translated too.
- Strings built from templates (for example `{0} tools · {1}`) are matched as
  patterns; the values inside are translated when they are known phrases.
- Elements inside `#install-output` or marked `data-no-translate` are left alone.
  The activity log shows WinGet and PowerShell output exactly as it was produced.
- Product, publisher and brand names are intentionally not translated.

## Updating translations after changing the interface

From this folder (Node 18 or later):

```
npm install --no-save typescript
node extract.js ../../src strings.json
```

`extract.js` keeps the ids of strings that already exist, so new strings are added
at the end. List the strings that still need translating:

```
node build.js strings.json translations ../../src/locales
```

Each file in `translations/` has one line per string: `id¦Greek¦Spanish`. Leave a
field empty to keep the English (for names and acronyms). Write line breaks as `\n`.
Keep every `{0}`, `{1}` placeholder; `build.js` refuses a line whose placeholders
don't match the source. `node batch.js N` prints about 1,000 words at a time for
translating in batches.

After rebuilding the locale files, update the hashes in `src/integrity.json`, or
Health Check will report the locale files as changed.

## Adding a language

Add a column to the translation files, add the language code to `langs` in
`build.js`, add a `<script src="locales/xx.js">` tag before `i18n.js` in
`src/index.html`, add the language to the Settings language list, and add the new
file to `expectedRuntimeFiles` in `src/main.js` and to `src/integrity.json`.
