// Capture the 4 screenshots from the real running app with headless Chrome.
// Usage: node shots.mjs   (serves game/ on a local port, writes screenshots/*.png)
// Chrome path: $CHROME, else /opt/meta-chromium/chrome, else google-chrome/chromium.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const gameRoot = resolve(join(here, 'game'));
const shots = JSON.parse(readFileSync(join(here, 'shots.json'), 'utf8'));
const chrome = process.env.CHROME
  || ['/opt/meta-chromium/chrome', 'google-chrome', 'chromium', 'chromium-browser']
    .find((c) => c.includes('/') ? existsSync(c) : spawnSync('which', [c]).status === 0);
if (!chrome) { console.error('no Chrome/Chromium found; set $CHROME'); process.exit(1); }

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = resolve(join(gameRoot, normalize(pathname)));
  if (!file.startsWith(gameRoot + sep) && file !== gameRoot) { res.writeHead(403).end(); return; }
  try {
    const body = readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
mkdirSync(join(here, 'screenshots'), { recursive: true });

for (const shot of shots) {
  const out = join(here, 'screenshots', shot.name);
  const url = `http://127.0.0.1:${port}/${shot.query}`;
  const args = [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--window-size=1280,800', '--virtual-time-budget=4000',
    `--screenshot=${out}`, url,
  ];
  // Async spawn: spawnSync would block this process's event loop and starve
  // the HTTP server above that Chrome is trying to load the page from.
  const status = await new Promise((resolve, reject) => {
    const child = spawn(chrome, args, { stdio: 'inherit', signal: AbortSignal.timeout(60000) });
    child.once('error', reject);
    child.once('close', resolve);
  }).catch((error) => { console.error(error.message); return null; });
  if (status !== 0 || !existsSync(out)) {
    console.error(`FAILED ${shot.name}`);
    process.exitCode = 1;
  } else {
    console.log(`${shot.name}  ${statSync(out).size} bytes  ${url}`);
  }
}
server.close();
