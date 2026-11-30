'use strict';
// Child-process runner: spawning with timeouts and output limits, cancellation, process-tree cleanup and the PowerShell wrapper.
const path = require('node:path');
const { spawn } = require('node:child_process');
const ctx = require('./context');
const { notifyRenderer, handleIpc } = ctx;
const { describeWinGetExitCode } = require('./util');

const activeProcesses = new Map();
function changesInstalledSoftware(command, args) {
  const name = path.basename(String(command || '')).toLowerCase();
  if (name === 'winget.exe') return ['install', 'uninstall', 'upgrade', 'repair'].includes(String(args?.[0] || '').toLowerCase());
  if (process.platform === 'linux') {
    // Linux: only installs, removals and updates change the inventory; queries do not.
    if (name === 'flatpak') return ['install', 'uninstall', 'update'].includes(String(args?.[0] || ''));
    return name === 'pkexec';
  }
  return !['powershell.exe', 'taskkill.exe'].includes(name);
}
const activeDownloads = new Map();
const cancelledOperations = new Set();
// Upper bound for remembered cancellations. Entries are normally removed by
// process:finish, but a renderer reload or an unknown ID must not grow the set forever.
const MAX_CANCELLED_OPERATIONS = 200;
const OPERATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
function normalizeOperationId(value) {
  return typeof value === 'string' && OPERATION_ID_PATTERN.test(value) ? value : null;
}
function rememberCancelledOperation(operationId) {
  cancelledOperations.delete(operationId);
  cancelledOperations.add(operationId);
  while (cancelledOperations.size > MAX_CANCELLED_OPERATIONS) {
    const oldest = cancelledOperations.values().next().value;
    if (oldest === undefined || activeProcesses.has(oldest) || activeDownloads.has(oldest)) break;
    cancelledOperations.delete(oldest);
  }
}
// Kills a process tree. The taskkill helper gets its own error listener: an
// unhandled 'error' event on a ChildProcess would crash the main process.
function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => { try { child.kill(); } catch { /* already exited */ } });
      killer.unref();
    } catch { try { child.kill(); } catch { /* already exited */ } }
  } else {
    try { child.kill('SIGTERM'); } catch { /* process already exited */ }
  }
}

function runProcess(command, args, options = {}) {
  const { timeout = 5 * 60 * 1000, downloadIdleTimeout = 0, channel = null, payload = {}, operationId = null, maxOutput = 30000, visible = false, env = null, cwd = null } = options;
  return new Promise((resolve) => {
    let output = '';
    let stdoutOutput = '';
    let stderrOutput = '';
    let settled = false;
    let timedOut = false;
    let downloadStalled = false;
    let downloadPhase = false;
    let child;
    let timer = null;
    let downloadIdleTimer = null;
    const stopDownloadWatch = () => { downloadPhase = false; if (downloadIdleTimer) clearTimeout(downloadIdleTimer); downloadIdleTimer = null; };
    const armDownloadWatch = () => {
      if (!downloadIdleTimeout || !downloadPhase || settled) return;
      if (downloadIdleTimer) clearTimeout(downloadIdleTimer);
      downloadIdleTimer = setTimeout(() => {
        downloadStalled = true;
        killProcessTree(child);
      }, downloadIdleTimeout);
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      stopDownloadWatch();
      if (changesInstalledSoftware(command, args)) ctx.inventoryGeneration++;
      if (operationId && activeProcesses.get(operationId) === child) activeProcesses.delete(operationId);
      const cancelled = Boolean(operationId && cancelledOperations.has(operationId));
      resolve({ ...result, cancelled, stalled: downloadStalled, output, stdout: stdoutOutput, stderr: stderrOutput });
    };

    if (operationId && cancelledOperations.has(operationId)) {
      finish({ ok: false, code: null, message: 'Cancelled before the process started.' });
      return;
    }

    try {
      // Publisher uninstallers are GUI programs: starting them hidden made their wizard (or Windows
      // Installer's prompts) invisible, so the uninstall seemed to hang forever.
      child = spawn(command, args, { windowsHide: !visible, shell: false, ...(env ? { env } : {}), ...(cwd ? { cwd } : {}) });
      if (operationId) activeProcesses.set(operationId, child);
    } catch (error) {
      finish({ ok: false, code: null, message: error.message });
      return;
    }

    const push = (stream, chunk) => {
      const text = String(chunk);
      output += text;
      if (stream === 'stdout') stdoutOutput += text;
      else if (stream === 'stderr') stderrOutput += text;
      if (output.length > maxOutput) output = output.slice(-maxOutput);
      if (stdoutOutput.length > maxOutput) stdoutOutput = stdoutOutput.slice(-maxOutput);
      if (stderrOutput.length > maxOutput) stderrOutput = stderrOutput.slice(-maxOutput);
      if (downloadIdleTimeout) {
        if (/\bDownloading\s+\[/i.test(text)) { downloadPhase = true; armDownloadWatch(); }
        if (/Starting package install|Successfully installed|Installer successfully completed|Installation completed/i.test(text)) stopDownloadWatch();
        else if (downloadPhase) armDownloadWatch();
      }
      if (channel) notifyRenderer(channel, { ...payload, stream, text });
    };

    // Decode as streams so a multi-byte UTF-8 character split across two
    // chunks is not turned into replacement characters.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => push('stdout', chunk));
    child.stderr?.on('data', (chunk) => push('stderr', chunk));
    child.on('error', (error) => finish({ ok: false, code: null, message: error.message }));
    child.on('close', (code) => {
      const cancelled = Boolean(operationId && cancelledOperations.has(operationId));
      finish({
        ok: code === 0 && !timedOut && !cancelled,
        code,
        message: downloadStalled ? `The installer download stopped producing output for ${Math.round(downloadIdleTimeout / 60000)} minutes. The download source may be slow or unresponsive. Check your connection or use the publisher download page, then retry.` : (timedOut ? 'The process timed out.' : (cancelled ? 'Cancellation requested; the process was stopped.' : (code === 0 ? 'Completed.' : (path.basename(String(command)).toLowerCase() === 'winget.exe' ? describeWinGetExitCode(code) : `Process exited with code ${code}.`))))
      });
    });

    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeout);
  });
}

function finishOperation(operationId) {
  if (!operationId) return;
  cancelledOperations.delete(operationId);
  activeProcesses.delete(operationId);
  activeDownloads.delete(operationId);
}

function cancelOperation(operationId) {
  if (!normalizeOperationId(operationId)) {
    return { ok: false, message: 'Invalid operation reference.' };
  }
  rememberCancelledOperation(operationId);
  const download = activeDownloads.get(operationId);
  if (download) { download.cancel(); return { ok: true, message: 'Download cancellation requested. The partial installer will be deleted.' }; }
  const child = activeProcesses.get(operationId);
  if (!child || !child.pid) return { ok: true, message: 'Cancellation recorded. The queue will stop before its next item.' };
  killProcessTree(child);
  return { ok: true, message: 'Cancellation requested. The current installer may have partially changed the application.' };
}

function runPowerShell(script, timeout = 60000, maxOutput = 30000, operationId = null) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, code: null, message: 'Windows PowerShell is required.', output: '' });
  // Suppress PowerShell progress records: Windows PowerShell can otherwise emit
  // CLIXML diagnostic blocks into redirected output, corrupting JSON protocols.
  const safeScript = `$ProgressPreference = 'SilentlyContinue'\r\n$VerbosePreference = 'SilentlyContinue'\r\n$DebugPreference = 'SilentlyContinue'\r\n$__openCrateUtf8 = [System.Text.UTF8Encoding]::new($false)\r\n[Console]::OutputEncoding = $__openCrateUtf8\r\n$OutputEncoding = $__openCrateUtf8\r\n${script}`;
  const encoded = Buffer.from(safeScript, 'utf16le').toString('base64');
  return runProcess('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout, maxOutput, operationId });
}

handleIpc('process:cancel', (_event, payload = {}) => cancelOperation(payload.operationId));
handleIpc('process:finish', (_event, payload = {}) => { finishOperation(payload.operationId); return { ok: true }; });

module.exports = { activeProcesses, activeDownloads, cancelledOperations, normalizeOperationId, rememberCancelledOperation, killProcessTree, runProcess, cancelOperation, runPowerShell };
