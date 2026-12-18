'use strict';
// 1.6.8: optional donate buttons. The link comes from src/support-config.js and must be an https
// address on a known donation service, so a typo or a tampered file can never send people elsewhere.
const SUPPORT_HOSTS = ['ko-fi.com', 'buymeacoffee.com', 'paypal.me', 'paypal.com', 'liberapay.com', 'patreon.com', 'opencollective.com', 'github.com'];

function supportUrl() {
  let raw = '';
  try { raw = String((typeof OPENCRATE_SUPPORT !== 'undefined' && OPENCRATE_SUPPORT.donateUrl) || '').trim(); } catch { return ''; }
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!SUPPORT_HOSTS.includes(host)) return '';
  // GitHub only for its Sponsors pages.
  if (host === 'github.com' && !/^\/sponsors\/[A-Za-z0-9-]+\/?$/.test(url.pathname)) return '';
  return url.toString();
}

// The Microsoft Store build never shows donate buttons: Store policy does not allow sending people
// to an outside payment page from inside a Store app. Other builds show them when a link is set.
// Buttons stay hidden until the app knows which build this is, so the Store build never flashes one.
function supportAllowed() { return Boolean(state.systemStatus) && !state.systemStatus.storeBuild; }
let supportWired = false;
function wireSupport() {
  const url = supportAllowed() ? supportUrl() : '';
  for (const el of $$('[data-support]')) el.classList.toggle('hidden', !url);
  if (supportWired) return;
  supportWired = true;
  for (const btn of $$('[data-support-open]')) btn.addEventListener('click', (event) => {
    event.preventDefault();
    const target = supportAllowed() ? supportUrl() : '';
    if (target) openLink(target);
  });
}
