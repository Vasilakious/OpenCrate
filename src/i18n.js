'use strict';
// OpenCrate interface translation.
//
// Translations live in src/locales/<language>.js as plain "English source" →
// "translation" pairs, generated ahead of time: no network access, no runtime
// translation service and no per-element wiring. Entries may contain numbered
// placeholders ({0}, {1}, …) for text built from a template, for example
// "{0} installation finished.".
//
// The engine translates the page once, then watches it with a MutationObserver
// so every later change — re-rendered cards, notifications, dialogs, messages
// from the main process — is translated automatically. The original English is
// remembered per text node and attribute, so switching back to English (or to
// another language) restores it exactly.
(function () {
  const ATTRIBUTES = ['placeholder', 'title', 'aria-label'];
  // Live installer output, file paths and similar content is never translated.
  const EXCLUDED = '#install-output, [data-no-translate], script, style, textarea';
  const locales = window.OPENCRATE_LOCALES || {};
  let language = 'en';
  let dictionary = null;
  let patterns = [];
  let cache = new Map();
  let observer = null;
  const textState = new WeakMap(); // Text node -> { source, output }
  const attributeState = new WeakMap(); // Element -> { [attribute]: { source, output } }

  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function compilePatterns(entries) {
    const compiled = [];
    for (const [source, target] of Object.entries(entries)) {
      if (!/\{\d+\}/.test(source)) continue;
      const pieces = source.split(/(\{\d+\})/);
      const order = [];
      let expression = '^';
      let anchor = '';
      for (const piece of pieces) {
        const placeholder = /^\{(\d+)\}$/.exec(piece);
        if (placeholder) { order.push(Number(placeholder[1])); expression += '([\\s\\S]*?)'; }
        else { expression += escapeRegExp(piece); if (piece.trim().length > anchor.length) anchor = piece.trim(); }
      }
      if (anchor.replace(/[^A-Za-z]/g, '').length < 2) continue; // too vague to match safely
      compiled.push({ regex: new RegExp(`${expression}$`), order, target, anchor, length: source.length });
    }
    // Prefer the most specific (longest) template when several could match.
    return compiled.sort((a, b) => b.length - a.length);
  }

  // Translate one string. Leading/trailing whitespace is kept as it was.
  function translateString(value, depth = 0) {
    if (!dictionary || typeof value !== 'string') return value;
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
    const core = match[2];
    if (!core || !/[A-Za-z]/.test(core)) return value;
    let translated = cache.get(core);
    if (translated === undefined) {
      translated = lookup(core, depth);
      if (cache.size > 20000) cache = new Map();
      cache.set(core, translated);
    }
    return translated === core ? value : `${match[1]}${translated}${match[3]}`;
  }

  function lookup(core, depth) {
    const direct = dictionary[core];
    if (typeof direct === 'string' && direct) return direct;
    // An icon or bullet in front of a known sentence ("ⓘ Use only…", "✓ Done").
    const prefixed = /^([^A-Za-z0-9\s"'“‘(]{1,3}\s+)([\s\S]+)$/.exec(core);
    if (prefixed && depth < 3) {
      const rest = translateString(prefixed[2], depth + 1);
      if (rest !== prefixed[2]) return prefixed[1] + rest;
    }
    for (const pattern of patterns) {
      if (!core.includes(pattern.anchor)) continue;
      const found = pattern.regex.exec(core);
      if (!found) continue;
      const values = {};
      pattern.order.forEach((index, position) => {
        const captured = found[position + 1];
        // Captured parts that are themselves known phrases or templates (a category
        // name, " · 3 match your search", a status) are translated as well.
        values[index] = depth < 3 && /[A-Za-z]{2}/.test(captured) ? translateString(captured, depth + 1) : captured;
      });
      return pattern.target.replace(/\{(\d+)\}/g, (all, index) => (index in values ? values[index] : all));
    }
    return core;
  }

  const isExcluded = (element) => Boolean(element && element.closest && element.closest(EXCLUDED));

  function translateTextNode(node) {
    const parent = node.parentElement;
    if (!parent || isExcluded(parent)) return;
    const record = textState.get(node);
    const source = record && node.data === record.output ? record.source : node.data;
    const output = language === 'en' ? source : translateString(source);
    textState.set(node, { source, output });
    if (node.data !== output) node.data = output;
  }

  function translateAttribute(element, attribute) {
    if (!element.hasAttribute(attribute) || isExcluded(element)) return;
    const records = attributeState.get(element) || {};
    const current = element.getAttribute(attribute);
    const record = records[attribute];
    const source = record && current === record.output ? record.source : current;
    const output = language === 'en' ? source : translateString(source);
    records[attribute] = { source, output };
    attributeState.set(element, records);
    if (current !== output) element.setAttribute(attribute, output);
  }

  function translateTree(root) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) { translateTextNode(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    if (root.nodeType === Node.ELEMENT_NODE) {
      if (isExcluded(root)) return;
      for (const attribute of ATTRIBUTES) translateAttribute(root, attribute);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.nodeType === Node.ELEMENT_NODE && node.matches(EXCLUDED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) translateTextNode(node);
      else for (const attribute of ATTRIBUTES) translateAttribute(node, attribute);
    }
  }

  function onMutations(mutations) {
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') translateTextNode(mutation.target);
      else if (mutation.type === 'attributes') translateAttribute(mutation.target, mutation.attributeName);
      else for (const node of mutation.addedNodes) translateTree(node);
    }
  }

  function setLanguage(next) {
    const requested = typeof next === 'string' ? next : 'en';
    language = requested !== 'en' && locales[requested] ? requested : 'en';
    dictionary = language === 'en' ? null : locales[language];
    patterns = dictionary ? compilePatterns(dictionary) : [];
    cache = new Map();
    document.documentElement.lang = language;
    if (!observer && document.body) {
      observer = new MutationObserver(onMutations);
      observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
    }
    if (document.body) translateTree(document.body);
    const title = document.querySelector('title');
    if (title) translateTree(title);
    return language;
  }

  // Extra entries delivered with a signed catalogue update (descriptions of newly added apps).
  // They never replace a translation that ships with the app.
  function addEntries(target, entries) {
    const dict = locales[target];
    if (!dict || !entries || typeof entries !== 'object') return 0;
    let added = 0;
    for (const [source, translated] of Object.entries(entries)) {
      if (typeof source !== 'string' || typeof translated !== 'string' || Object.prototype.hasOwnProperty.call(dict, source)) continue;
      dict[source] = translated; added++;
    }
    if (added && language === target) setLanguage(target);
    return added;
  }

  window.OpenCrateI18n = {
    setLanguage,
    addEntries,
    translate: translateString,
    get language() { return language; },
    available: () => ['en', ...Object.keys(locales)]
  };
})();
