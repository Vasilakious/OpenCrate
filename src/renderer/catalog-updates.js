'use strict';
// Signed catalogue updates (1.6.2): status in Settings, live reload when a newer catalogue arrives.

let catalogUpdateState = null;

async function loadCatalogUpdateState() {
  if (!api.getCatalogUpdateState) return;
  try { catalogUpdateState = await api.getCatalogUpdateState(); } catch { catalogUpdateState = null; }
  renderCatalogUpdateState();
}

function renderCatalogUpdateState() {
  const st = catalogUpdateState; const status = $('#catalog-update-status'); if (!status) return;
  const toggle = $('#catalog-update-toggle'); const check = $('#catalog-update-check'); const reset = $('#catalog-update-reset');
  if (!st) { status.textContent = 'The catalogue status is not available.'; return; }
  const lang = state.settings?.appearance?.language || 'en';
  toggle.checked = st.enabled; toggle.disabled = !st.configured;
  check.disabled = !st.configured || !st.enabled || st.checking;
  reset.classList.toggle('hidden', st.source !== 'update');
  if (!st.configured) { status.textContent = `This build has no catalogue signing key, so it uses the catalogue it came with (${st.apps} apps).`; return; }
  const parts = [];
  if (st.source === 'update') parts.push(`Updated catalogue · ${st.apps} apps · signature verified`);
  else parts.push(`Built-in catalogue · ${st.apps} apps`);
  if (st.publishedAt) parts.push(`published ${new Date(st.publishedAt).toLocaleDateString(lang)}`);
  parts.push(st.checking ? 'checking now…' : `last checked ${relativeTime(st.lastCheckAt)}`);
  let text = parts.join(' · ');
  if (st.lastResult && !st.lastResult.ok && st.lastResult.message) text += `\n${st.lastResult.message}`;
  status.textContent = text;
}

// Swap in the new catalogue without restarting: plan entries that disappeared are dropped.
async function reloadCatalog() {
  const fresh = await api.getCatalog();
  if (!fresh?.apps?.length) return;
  state.catalog = fresh;
  const before = state.plan.length;
  state.plan = state.plan.filter((id) => appById(id));
  if (state.focus) closeFocus();
  indexInstalledCatalog();
  renderProfiles(); renderCategories(); renderApps(); renderPlan(); renderResources(); renderGuides();
  if (state.plan.length < before) notify(`${before - state.plan.length} app(s) are no longer in the catalogue and were taken off your plan.`, 'info');
  await applyCatalogTranslations();
}

async function applyCatalogTranslations() {
  if (!api.getCatalogTranslations || !window.OpenCrateI18n?.addEntries) return;
  try {
    const extra = await api.getCatalogTranslations();
    for (const [language, entries] of Object.entries(extra || {})) window.OpenCrateI18n.addEntries(language, entries);
  } catch { /* English stays */ }
}

async function onCatalogUpdated(result) {
  await reloadCatalog().catch(() => {});
  catalogUpdateState = result?.state || catalogUpdateState; renderCatalogUpdateState();
  if (result?.reset) { notify('Back to the catalogue that came with OpenCrate.', 'success'); return; }
  const added = result?.added || [];
  if (added.length) notify(`Catalogue updated: ${added.length} new app(s) — ${added.slice(0, 3).join(', ')}${added.length > 3 ? '…' : ''}.`, 'success');
  else notify('The catalogue was updated with corrections.', 'info');
}

function wireCatalogUpdates() {
  api.onCatalogUpdated?.((result) => { onCatalogUpdated(result); });
  api.onCatalogState?.((st) => { catalogUpdateState = st; renderCatalogUpdateState(); });
  $('#catalog-update-toggle')?.addEventListener('change', async (e) => {
    const r = await api.setCatalogUpdates(e.target.checked).catch((error) => ({ ok: false, message: error.message }));
    if (!r.ok) { notify(r.message || 'The setting could not be saved.', 'error'); e.target.checked = !e.target.checked; return; }
    catalogUpdateState = r.state; renderCatalogUpdateState();
  });
  $('#catalog-update-check')?.addEventListener('click', async () => {
    if (catalogUpdateState) { catalogUpdateState.checking = true; renderCatalogUpdateState(); }
    const r = await api.checkCatalogUpdate().catch((error) => ({ ok: false, message: error.message }));
    catalogUpdateState = r.state || catalogUpdateState; if (catalogUpdateState) catalogUpdateState.checking = false;
    renderCatalogUpdateState();
    if (!r.updated) notify(r.message || 'The catalogue is up to date.', r.ok ? 'info' : 'error');
  });
  $('#catalog-update-reset')?.addEventListener('click', async () => {
    const yes = await askModal({ title: 'Use the built-in catalogue?', body: 'OpenCrate goes back to the catalogue that came with this version. A newer signed catalogue is still picked up at the next check, unless you turn catalogue updates off.', confirmText: 'Use built-in', icon: '↺' });
    if (!yes) return;
    const r = await api.resetCatalog().catch((error) => ({ ok: false, message: error.message }));
    if (!r.ok) notify(r.message || 'Could not switch catalogues.', 'error');
  });
}
