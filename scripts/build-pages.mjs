// Builds the offline, static version of Chess Arena into docs/ for GitHub Pages.
// Bots, pass & play and Chaos abilities work; online play needs the Node server.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
const out = root + 'docs/';
rmSync(out, { recursive: true, force: true });
cpSync(root + 'public', out, { recursive: true });
mkdirSync(out + 'vendor', { recursive: true });
cpSync(root + 'node_modules/chess.js/dist/esm/chess.js', out + 'vendor/chess.js');
// No Socket.IO server on Pages: dropping the client script is what switches the app into offline mode.
const html = readFileSync(out + 'index.html', 'utf8').replace(/\s*<script src="socket\.io\/socket\.io\.js"><\/script>/, '');
writeFileSync(out + 'index.html', html);
writeFileSync(out + '.nojekyll', '');
console.log('Static site written to docs/');
