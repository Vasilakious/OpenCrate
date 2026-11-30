'use strict';
// System monitor, startup apps, services, repairs and launcher shortcuts, routed to the platform module.
const { shell, app } = require('electron');
const ctx = require('./context');
const { handleIpc, saveStore, notifyRenderer } = ctx;
const { powershellLiteral, extractPowerShellJson } = require('./util');
const { runPowerShell, runProcess } = require('./processes');
const { runOpenCrateScript } = require('./scripts');

// Linux only (the Windows installer creates its own shortcuts); the Linux backend replaces these handlers.
handleIpc('shortcuts:get', async () => ({ ok: true, supported: false }));
function windowsTools() {
  if (process.platform !== 'win32') return null;
  if (!ctx.windowsToolsInstance) {
    ctx.windowsToolsInstance = require('./platform/windows-system').createWindowsSystemTools({
      runPowerShell, runOpenCrateScript, powershellLiteral, extractPowerShellJson, runProcess, shell, app,
      getStore: () => ctx.store, saveStore, notifyRenderer
    });
  }
  return ctx.windowsToolsInstance;
}
let windowsInsightsInstance = null;
function windowsInsights() {
  if (process.platform !== 'win32') return null;
  if (!windowsInsightsInstance) windowsInsightsInstance = require('./platform/windows-insights').createWindowsInsights({ runPowerShell, runOpenCrateScript, powershellLiteral, extractPowerShellJson, shell, getStore: () => ctx.store, saveStore });
  return windowsInsightsInstance;
}
for (const channel of ['sysmon:specs', 'sysmon:sample', 'sysmon:processes', 'sysmon:end-process', 'sysmon:stop', 'startup:list', 'startup:set', 'startup:remove', 'services:list', 'services:set', 'repairs:list', 'repairs:run', 'boot:impact', 'boot:enable-recording', 'privacy:get', 'privacy:revoke', 'privacy:open-settings']) {
  handleIpc(channel, async (event, payload) => {
    const tools = windowsTools();
    if (tools?.handlers[channel]) return tools.handlers[channel](event, payload);
    const insights = windowsInsights();
    if (insights?.handlers[channel]) return insights.handlers[channel](event, payload);
    return { ok: channel === 'sysmon:stop', supported: false, items: [], message: 'This section is not available on this system.' };
  });
}
handleIpc('shortcuts:set', async () => ({ ok: false, message: 'The Windows installer manages OpenCrate\'s shortcuts.' }));

module.exports = {  };
