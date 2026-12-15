'use strict';

/**
 * Node.js 24 removed the deprecated util.is* type-check helpers.
 * AntSword's bundled dependencies (notably nedb 1.5.x and old stream/form-data
 * packages) still call them, so restore them before AntSword code loads.
 */

let patched = false;

function patchNodeUtil() {
  if (patched) return;
  patched = true;

  const util = require('util');
  const types = util.types || {};

  const checks = {
    isArray: Array.isArray,
    isBoolean: (value) => typeof value === 'boolean',
    isBuffer: (value) => Buffer.isBuffer(value),
    isDate: types.isDate ? (value) => types.isDate(value) : (value) => value instanceof Date,
    isError: (value) => {
      if (types.isNativeError && types.isNativeError(value)) return true;
      return value instanceof Error;
    },
    isFunction: (value) => typeof value === 'function',
    isNull: (value) => value === null,
    isNullOrUndefined: (value) => value === null || value === undefined,
    isNumber: (value) => typeof value === 'number',
    isObject: (value) => value !== null && typeof value === 'object',
    isPrimitive: (value) =>
      value === null || (typeof value !== 'object' && typeof value !== 'function'),
    isRegExp: types.isRegExp ? (value) => types.isRegExp(value) : (value) => value instanceof RegExp,
    isString: (value) => typeof value === 'string',
    isSymbol: (value) => typeof value === 'symbol',
    isUndefined: (value) => value === undefined,
    _extend: (target, source) => Object.assign(target, source)
  };

  for (const [name, fn] of Object.entries(checks)) {
    // Override deprecated util.isArray as well to avoid Node's deprecation warning.
    if (typeof util[name] === 'function' && name !== 'isArray') continue;
    try {
      Object.defineProperty(util, name, {
        value: fn,
        writable: true,
        configurable: true,
        enumerable: false
      });
    } catch (_) {
      try {
        util[name] = fn;
      } catch (_) {
        // ignore if the built-in module object is not writable
      }
    }
  }
}

module.exports = { patchNodeUtil };
