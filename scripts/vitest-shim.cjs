const path = require('node:path');
const { pathToFileURL } = require('node:url');

const cwd = process.cwd();
if (process.platform === 'win32' && /^[a-z]:/.test(cwd)) {
  process.chdir(cwd[0].toUpperCase() + cwd.slice(1));
}

const u = require('node:util');
const orig = u.styleText;
if (orig) {
  u.styleText = (f, t) => (Array.isArray(f) ? f.reduce((s, x) => orig(x, s), t) : orig(f, t));
}

import(pathToFileURL(path.resolve('node_modules/vitest/vitest.mjs')).href);
