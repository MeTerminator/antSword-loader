'use strict';

/**
 * Renderer preload shim for AntSword.
 *
 * Runs in the main window with nodeIntegration enabled and contextIsolation
 * disabled, so it can patch the shared Node module loader before AntSword's
 * scripts execute.
 */

require('./util-compat').patchNodeUtil();

const Module = require('module');
const path = require('path');
const { execFileSync } = require('child_process');
const rawElectron = require('electron');
const rawRemote = require('@electron/remote');

// ---------------------------------------------------------------------------
// Dialog: AntSword uses the old synchronous API with callback support.
// ---------------------------------------------------------------------------
const rawDialog = rawRemote.dialog;

function normalizeDialogArgs(args) {
  // AntSword calls: showOpenDialog(options) / showOpenDialog(options, cb)
  // Also tolerate modern (browserWindow, options, cb) calls.
  const first = args[0];
  if (typeof first === 'function') {
    return { options: {}, callback: first };
  }
  if (first && typeof first === 'object' && typeof first.getBounds !== 'function') {
    return { options: first, callback: typeof args[1] === 'function' ? args[1] : null };
  }
  if (first && typeof first === 'object') {
    return {
      options: (args[1] && typeof args[1] === 'object') ? args[1] : {},
      callback: typeof args[2] === 'function' ? args[2] : null
    };
  }
  return { options: {}, callback: null };
}

const dialogCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'showOpenDialog') {
      return function showOpenDialog() {
        const { options, callback } = normalizeDialogArgs(arguments);
        let result;
        try {
          result = rawDialog.showOpenDialogSync(options);
        } catch (err) {
          console.error('[antSword-loader] showOpenDialogSync failed:', err);
          result = undefined;
        }
        if (!Array.isArray(result) || result.length === 0) result = undefined;
        if (callback) {
          callback(result);
          return undefined;
        }
        return result;
      };
    }
    if (prop === 'showSaveDialog') {
      return function showSaveDialog() {
        const { options, callback } = normalizeDialogArgs(arguments);
        let result;
        try {
          result = rawDialog.showSaveDialogSync(options);
        } catch (err) {
          console.error('[antSword-loader] showSaveDialogSync failed:', err);
          result = undefined;
        }
        if (callback) {
          callback(result);
          return undefined;
        }
        return result;
      };
    }
    const value = rawDialog[prop];
    return typeof value === 'function' ? (...args) => value(...args) : value;
  }
});

// ---------------------------------------------------------------------------
// Session cookies: AntSword uses the callback form of cookies.get(filter, cb).
// ---------------------------------------------------------------------------
const rawSessionModule = rawRemote.session;

function wrapCookies(rawCookies) {
  return new Proxy(Object.create(null), {
    get(_, prop) {
      if (prop === 'get') {
        return function get(filter, callback) {
          const promise = Promise.resolve().then(() => rawCookies.get(filter));
          if (typeof callback === 'function') {
            promise.then(
              (cookies) => callback(null, cookies),
              (err) => callback(err)
            );
            return undefined;
          }
          return promise;
        };
      }
      const value = rawCookies[prop];
      return typeof value === 'function' ? (...args) => value(...args) : value;
    }
  });
}

const rawDefaultSession = rawSessionModule.defaultSession;
const defaultSessionCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'cookies') {
      return wrapCookies(rawDefaultSession.cookies);
    }
    const value = rawDefaultSession[prop];
    return typeof value === 'function' ? (...args) => value(...args) : value;
  }
});

const sessionCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'defaultSession') return defaultSessionCompat;
    const value = rawSessionModule[prop];
    return typeof value === 'function' ? (...args) => value(...args) : value;
  }
});

// ---------------------------------------------------------------------------
// Remote facade
// ---------------------------------------------------------------------------
const remoteCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'dialog') return dialogCompat;
    if (prop === 'session') return sessionCompat;
    const value = rawRemote[prop];
    if (typeof value === 'function' && prop === 'require') {
      return (...args) => value(...args);
    }
    return value;
  }
});

// ---------------------------------------------------------------------------
// Renderer electron facade: add remote/shell/clipboard back.
// ---------------------------------------------------------------------------
const shellCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'openExternal') {
      return (url, options) => rawRemote.shell.openExternal(url, options);
    }
    const value = rawRemote.shell[prop];
    return typeof value === 'function' ? (...args) => value(...args) : value;
  }
});

// Electron >= 45 made clipboard methods asynchronous. AntSword relies on the
// old synchronous writeText/readText contract (write then read back to verify),
// so on macOS use the native pbcopy/pbpaste utilities synchronously.
let clipboardCache = '';
const clipboardCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'readText') {
      return (type) => {
        if (process.platform === 'darwin' && (!type || type === 'selection')) {
          try {
            return execFileSync('/usr/bin/pbpaste', [], { timeout: 2000 }).toString();
          } catch (err) {
            console.error('[antSword-loader] pbpaste failed:', err);
            return clipboardCache;
          }
        }
        return clipboardCache;
      };
    }
    if (prop === 'writeText') {
      return (text, type) => {
        clipboardCache = text === undefined || text === null ? '' : String(text);
        if (process.platform === 'darwin' && (!type || type === 'selection')) {
          try {
            execFileSync('/usr/bin/pbcopy', [], {
              input: clipboardCache,
              timeout: 2000
            });
          } catch (err) {
            console.error('[antSword-loader] pbcopy failed:', err);
          }
        }
      };
    }
    const value = rawElectron.clipboard && rawElectron.clipboard[prop];
    if (typeof value === 'function') {
      return (...args) => value(...args);
    }
    const remoteValue = rawRemote.clipboard[prop];
    return typeof remoteValue === 'function' ? (...args) => remoteValue(...args) : remoteValue;
  }
});

const electronCompat = new Proxy(Object.create(null), {
  get(_, prop) {
    if (prop === 'remote') return remoteCompat;
    if (prop === 'shell') return shellCompat;
    if (prop === 'clipboard') return clipboardCompat;
    return rawElectron[prop];
  }
});

// Make sure direct process.env access in AntSword's renderer code works too.
try {
  if (!process.env.AS_WORKDIR) {
    process.env.AS_WORKDIR = remoteCompat.process.env.AS_WORKDIR;
  }
} catch (err) {
  console.error('[antSword-loader] failed to resolve AS_WORKDIR in renderer:', err);
}

// Node >= 24 no longer honors Module.globalPaths for top-level lookups, so
// AntSword's `Module.globalPaths.push(.../source); require('app.entry')` needs
// an explicit fallback into the AntSword source directory.
const sourceDir = path.join(process.env.AS_WORKDIR || '', 'source');
const originalLoad = Module._load;
Module._load = function patchedRendererLoad(request, parent, isMain) {
  if (request === 'electron') {
    return electronCompat;
  }
  try {
    return originalLoad.apply(this, arguments);
  } catch (err) {
    if (
      err &&
      err.code === 'MODULE_NOT_FOUND' &&
      typeof request === 'string' &&
      request.length > 0 &&
      !request.startsWith('.') &&
      !path.isAbsolute(request) &&
      process.env.AS_WORKDIR
    ) {
      const candidate = path.join(sourceDir, request);
      try {
        return originalLoad.call(this, candidate, parent, isMain);
      } catch (_) {
        // Fall through to the original error.
      }
    }
    throw err;
  }
};
