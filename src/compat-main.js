'use strict';

/**
 * Compatibility layer that lets AntSword's Electron 4-era main process code run
 * on a modern arm64 Electron build.
 *
 * AntSword expects:
 *  - electron.remote in the renderer (now provided by @electron/remote)
 *  - protocol.registerStandardSchemes / protocol.registerFileProtocol
 *  - webContents.on('new-window', ...)
 *  - contextIsolation disabled + nodeIntegration enabled for the main window
 */

require('./util-compat').patchNodeUtil();

const Module = require('module');
const { pathToFileURL } = require('url');

let installed = false;
let electronProxy = null;

function patchWebContents(wc) {
  if (wc.__antswordLoaderPatched) return;
  wc.__antswordLoaderPatched = true;

  // AntSword wires application menu items as
  //   event.sender.send.bind(event.sender, 'menubar', 'settings-language')
  // Electron calls menu click handlers with (menuItem, focusedWindow, event),
  // which those bound sends append to the IPC arguments. Modern Electron's
  // structured clone rejects the trailing objects ("An object could not be
  // cloned"), so the menu command is silently dropped. AntSword's 'menubar'
  // channel only ever carries the single command string.
  const originalSend = wc.send.bind(wc);
  wc.send = function send(channel, ...args) {
    if (channel === 'menubar' && args.length > 1) {
      args = args.slice(0, 1);
    }
    return originalSend(channel, ...args);
  };

  const originalOn = wc.on.bind(wc);
  const windowOpenListeners = [];
  let openHandlerInstalled = false;

  wc.on = function on(eventName, listener) {
    if (eventName === 'new-window') {
      windowOpenListeners.push(listener);
      if (!openHandlerInstalled) {
        openHandlerInstalled = true;
        wc.setWindowOpenHandler(({ url }) => {
          let prevented = false;
          const event = {
            preventDefault() {
              prevented = true;
            }
          };
          for (const fn of windowOpenListeners) {
            try {
              fn(event, url);
            } catch (err) {
              console.error('[antSword-loader] new-window listener failed:', err);
            }
          }
          return { action: prevented ? 'deny' : 'allow' };
        });
      }
      return wc;
    }
    return originalOn(eventName, listener);
  };
}

function sanitizeForIpc(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === 'string' || type === 'number' || type === 'boolean') return value;
  if (type === 'bigint') return value.toString();
  if (type === 'function' || type === 'symbol') return String(value);
  if (type !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (Object.prototype.toString.call(value) === '[object Arguments]') {
    return Array.from(value, (item) => sanitizeForIpc(item, depth + 1, seen));
  }
  if (seen.has(value)) return '[Circular]';
  if (depth > 6) return '[Object]';
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForIpc(item, depth + 1, seen));
  }
  if (Buffer.isBuffer(value)) return value.toString();
  const out = {};
  for (const key of Object.keys(value)) {
    try {
      out[key] = sanitizeForIpc(value[key], depth + 1, seen);
    } catch (_) {
      out[key] = String(value[key]);
    }
  }
  return out;
}

function patchWindowSend(win) {
  if (typeof win.send !== 'function') return;
  const originalSend = win.send.bind(win);
  win.send = (channel, ...args) => {
    if (typeof channel === 'string' && channel.startsWith('logger-')) {
      try {
        args = args.map((arg) => sanitizeForIpc(arg));
      } catch (_) {
        // fall back to the raw payload
      }
    }
    return originalSend(channel, ...args);
  };
}

function installAntSwordCompat({ electron, workdir, preloadPath }) {
  if (installed) return electronProxy;
  installed = true;

  const remoteMain = require('@electron/remote/main');
  remoteMain.initialize();

  const OriginalBrowserWindow = electron.BrowserWindow;
  const { app, protocol, net } = electron;

  // --- BrowserWindow: force the renderer flags AntSword's main window needs ---
  function PatchedBrowserWindow(options) {
    const opts = Object.assign({}, options);
    const prefs = Object.assign({}, opts.webPreferences);
    if (prefs.nodeIntegration) {
      prefs.contextIsolation = false;
      prefs.sandbox = false;
      if (!prefs.preload) prefs.preload = preloadPath;
    }
    opts.webPreferences = prefs;
    const win = new OriginalBrowserWindow(opts);
    patchWindowSend(win);
    return win;
  }
  PatchedBrowserWindow.prototype = OriginalBrowserWindow.prototype;
  for (const key of Object.getOwnPropertyNames(OriginalBrowserWindow)) {
    if (key === 'length' || key === 'name' || key === 'prototype') continue;
    try {
      PatchedBrowserWindow[key] = OriginalBrowserWindow[key];
    } catch (_) {
      // ignore non-copyable static properties
    }
  }
  for (const method of ['getAllWindows', 'fromId', 'fromWebContents', 'getFocusedWindow']) {
    if (typeof OriginalBrowserWindow[method] === 'function') {
      PatchedBrowserWindow[method] = OriginalBrowserWindow[method].bind(OriginalBrowserWindow);
    }
  }

  // --- protocol: map Electron 4 APIs onto current APIs ---
  const patchedProtocol = new Proxy(Object.create(null), {
    get(_, prop) {
      if (prop === 'registerStandardSchemes') {
        return (schemes) => {
          const list = (Array.isArray(schemes) ? schemes : [schemes]).map((scheme) => ({
            scheme,
            privileges: {
              standard: true,
              secure: true,
              supportFetchAPI: true,
              corsEnabled: true,
              stream: true
            }
          }));
          protocol.registerSchemesAsPrivileged(list);
        };
      }
      if (prop === 'registerFileProtocol') {
        return (scheme, handler) => {
          protocol.handle(scheme, async (request) => {
            const compatReq = {
              url: request.url,
              method: request.method,
              referrer: request.referrer,
              headers: request.headers
            };
            let filePath = null;
            await new Promise((resolve, reject) => {
              try {
                handler(compatReq, (result) => {
                  if (typeof result === 'string') {
                    filePath = result;
                  } else if (result && typeof result.path === 'string') {
                    filePath = result.path;
                  }
                  resolve();
                });
              } catch (err) {
                reject(err);
              }
            });
            if (!filePath) {
              return new Response('Not Found', { status: 404 });
            }
            try {
              return await net.fetch(pathToFileURL(filePath).toString());
            } catch (err) {
              console.error('[antSword-loader] failed to serve', filePath, err);
              return new Response('Not Found', { status: 404 });
            }
          });
        };
      }
      const value = protocol[prop];
      return typeof value === 'function' ? value.bind(protocol) : value;
    }
  });

  // --- enable @electron/remote + patch every webContents ---
  app.on('web-contents-created', (_event, wc) => {
    try {
      remoteMain.enable(wc);
    } catch (err) {
      console.error('[antSword-loader] remote enable failed:', err);
    }
    patchWebContents(wc);
  });

  // --- electron module facade for AntSword's main process modules ---
  const extras = Object.create(null);
  electronProxy = new Proxy(Object.create(null), {
    get(_, prop) {
      if (prop === 'BrowserWindow') return PatchedBrowserWindow;
      if (prop === 'protocol') return patchedProtocol;
      if (prop in extras) return extras[prop];
      return electron[prop];
    },
    set(_, prop, value) {
      extras[prop] = value;
      return true;
    },
    has(_, prop) {
      return prop in extras || prop in electron;
    }
  });

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return electronProxy;
    }
    return originalLoad.apply(this, arguments);
  };

  // Ensure AS_WORKDIR is available to both processes.
  process.env.AS_WORKDIR = workdir;

  return electronProxy;
}

module.exports = { installAntSwordCompat };
