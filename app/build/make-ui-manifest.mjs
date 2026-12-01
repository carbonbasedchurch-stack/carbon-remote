// Writes src/renderer/ui-manifest.json: the list (and SHA-256) of screen files that installed apps may
// download as a live screen update. Run before publishing: node build/make-ui-manifest.mjs
import fs from 'fs'; import path from 'path'; import crypto from 'crypto';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const uiApi = +(/const UI_API = (\d+);/.exec(fs.readFileSync(path.join(root, 'src/main.js'), 'utf8')) || [])[1];
if (!uiApi) throw new Error('UI_API not found in src/main.js');
const files = {};
const add = rel => { files[rel] = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex'); };
for (const f of fs.readdirSync(path.join(root, 'src/renderer')).sort()) if (f !== 'ui-manifest.json') add('src/renderer/' + f);
for (const f of fs.readdirSync(path.join(root, 'assets')).sort()) if (/\.(svg|png)$/.test(f)) add('assets/' + f);
fs.writeFileSync(path.join(root, 'src/renderer/ui-manifest.json'), JSON.stringify({ version: pkg.version, uiApi, files }, null, 1) + '\n');
console.log('ui-manifest', pkg.version, 'uiApi', uiApi, Object.keys(files).length, 'files');
