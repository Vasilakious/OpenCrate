'use strict';
// Installation history: recording installs and remembering the version to roll back to.
const { randomUUID } = require('node:crypto');
const ctx = require('./context');
const { saveStore, notifyRenderer } = ctx;
const { safePackageVersion } = require('./util');

const HISTORY_GROUP_LIMIT = 200;
const HISTORY_ITEMS_PER_GROUP = 500;
function recordInstallation({ groupId, groupName, item, installPath, result, installedVersion = null, source = 'winget' }) {
  let group = ctx.store.historyGroups.find((entry) => entry.id === groupId);
  if (!group) {
    group = {
      id: groupId || randomUUID(),
      name: String(groupName || 'OpenCrate installs').slice(0, 80),
      createdAt: new Date().toISOString(),
      items: []
    };
    ctx.store.historyGroups.unshift(group);
  }
  group.name = String(groupName || group.name).slice(0, 80);
  if (!Array.isArray(group.items)) group.items = [];
  group.items.unshift({
    id: randomUUID(),
    catalogId: item.id,
    name: item.name,
    publisher: item.publisher,
    packageId: item.installId,
    source: String(source || 'winget').slice(0, 40),
    version: safePackageVersion(installedVersion) || null,
    requestedInstallPath: installPath || null,
    installedAt: new Date().toISOString(),
    status: result.ok ? 'installed' : (result.cancelled ? 'cancelled' : 'failed'),
    message: result.message ? String(result.message).slice(0, 2000) : null
  });
  group.updatedAt = new Date().toISOString();
  // Keep the settings file (and the memory it takes) bounded on PCs that run OpenCrate for
  // years, including background auto-updates: newest 200 groups, newest 500 items each.
  if (group.items.length > HISTORY_ITEMS_PER_GROUP) group.items.length = HISTORY_ITEMS_PER_GROUP;
  if (ctx.store.historyGroups.length > HISTORY_GROUP_LIMIT) ctx.store.historyGroups.length = HISTORY_GROUP_LIMIT;
  // The installer has already run at this point; a history write failure
  // (disk full, locked file) must not be reported as a failed installation.
  try { saveStore(); }
  catch (error) {
    notifyRenderer('installer:log', { appId: item.id, stream: 'system', text: `\nThe installation finished, but OpenCrate could not save it to the local history: ${error.message}\n` });
  }
}

function getRollbackVersion(packageId) {
  const entries = ctx.store?.versionHistory?.[packageId] || [];
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]?.action !== 'update') continue;
    const version = entries[i]?.fromVersion;
    if (version && version !== 'Unknown') return version;
  }
  return null;
}

module.exports = { recordInstallation, getRollbackVersion };
