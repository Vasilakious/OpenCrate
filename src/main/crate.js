'use strict';
// 1.7.0: cosmetic preferences - the playful look, Crate the helper, and whether Crate comments on what happens. Plain booleans only.
const ctx = require('./context');
const { handleIpc, saveStore } = ctx;
const { isPlainObject } = require('./util');

function readPrefs() {
  const raw = isPlainObject(ctx.store.preferences.crate) ? ctx.store.preferences.crate : {};
  return { playful: raw.playful !== false, mascot: raw.mascot !== false, chatty: raw.chatty !== false, greeted: raw.greeted === true };
}
handleIpc('crate:get', () => ({ ok: true, prefs: readPrefs() }));
handleIpc('crate:set', (_event, payload = {}) => {
  const next = readPrefs();
  if (isPlainObject(payload)) for (const key of ['playful', 'mascot', 'chatty', 'greeted']) if (typeof payload[key] === 'boolean') next[key] = payload[key];
  ctx.store.preferences.crate = next; saveStore();
  return { ok: true, prefs: next };
});
module.exports = { readCratePrefs: readPrefs };
