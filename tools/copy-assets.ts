export {};
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
// Build the public artifact served by both the static host and the local runner.
fs.rmSync(path.join(root, 'public/src'), { recursive: true, force: true });
fs.rmSync(path.join(root, 'public/vendor'), { recursive: true, force: true });
fs.cpSync(path.join(root, 'dist/src'), path.join(root, 'public/src'), { recursive: true });
console.log('Copied compiled browser assets to public/.');
