// Builds the wallet PWA into public/wallet/. Run: npm run wallet:build (installs wallet deps first).
// The output is committed so deploys need no build step.

import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'wallet');
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(here, 'src', 'main.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  outfile: join(out, 'app.js'),
  nodePaths: [join(here, 'node_modules'), join(here, '..', 'node_modules')],
  legalComments: 'none',
  logLevel: 'info',
});

copyFileSync(join(here, 'src', 'wallet.css'), join(out, 'wallet.css'));
copyFileSync(join(here, 'src', 'wallet.webmanifest'), join(out, 'wallet.webmanifest'));

// Cache busting: one version for the whole shell, from the content of its files.
const files = ['app.js', 'wallet.css', 'wallet.webmanifest'];
const hash = createHash('sha256');
for (const f of files) hash.update(readFileSync(join(out, f)));
// Theme before first paint, allowed by its CSP hash (no 'unsafe-inline').
const themeJs = "try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}";
const themeHash = `sha256-${createHash('sha256').update(themeJs).digest('base64')}`;
const html = readFileSync(join(here, 'src', 'index.html'), 'utf8').replace('__THEME_JS__', themeJs).replace('__THEME_HASH__', themeHash);
hash.update(html);
hash.update(readFileSync(join(here, 'src', 'sw.js')));
const v = hash.digest('hex').slice(0, 10);
writeFileSync(join(out, 'index.html'), html.replaceAll('__V__', v));
writeFileSync(join(out, 'sw.js'), readFileSync(join(here, 'src', 'sw.js'), 'utf8').replaceAll('__V__', v));
console.log(`wallet built, version ${v}`);
