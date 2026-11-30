'use strict';
// Shared services for the main-process feature modules.
//
// main.js fills this object before it loads the feature modules: constants and functions are
// copied in once, and state that changes over time (the settings store, the main window, the
// tray…) is exposed through accessors, so `ctx.store` always reads the current value. Feature
// modules also add their own exports here, which lets a module reach a module loaded after it
// without a circular require.

/**
 * @typedef {object} MainContext
 * @property {(channel: string, handler: (event: any, ...args: any[]) => any) => void} handleIpc Registers a renderer request handler that refuses untrusted senders.
 * @property {(channel: string, payload?: any) => void} notifyRenderer Sends an event to the main window if it is open.
 * @property {() => void} saveStore Writes the settings store atomically.
 * @property {() => any} defaultStore Returns a fresh default store.
 * @property {() => any} linuxBackend Returns the Linux backend (null on other platforms).
 * @property {any} store The current settings store.
 * @property {string} storePath Path of the settings store file.
 * @property {any} mainWindow The main BrowserWindow, or null.
 * @property {{ apps: any[], categories: any[], [key: string]: any }} catalog The active software catalogue.
 * @property {boolean} IS_LINUX True on Linux.
 */

module.exports = /** @type {MainContext & Record<string, any>} */ ({});
