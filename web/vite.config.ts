import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const ROOT = path.dirname(fileURLToPath(import.meta.url))

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

/** Schreibt nach dem Build einen kleinen, versionierten App-Shell-Service-Worker. */
function shellServiceWorker(): Plugin {
  return {
    name: 'festwand-shell-sw',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve(ROOT, 'dist')
      if (!fs.existsSync(dist)) return
      const files = walk(dist)
        .map((file) => path.relative(dist, file).split(path.sep).join('/'))
        .filter((file) => file !== 'sw.js' && !file.endsWith('.map'))
        .sort()
      const hash = crypto.createHash('sha256')
      for (const file of files) {
        hash.update(file)
        hash.update(fs.readFileSync(path.join(dist, file)))
      }
      const version = hash.digest('hex').slice(0, 10)
      const precache = ['/', ...files.map((file) => `/${file}`)]
      const sw = `/* FestWand App-Shell-Service-Worker (generiert beim Build) */
const CACHE = 'festwand-shell-${version}';
const PRECACHE = ${JSON.stringify(precache)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('festwand-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health' || url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request))
  );
});
`
      fs.writeFileSync(path.join(dist, 'sw.js'), sw)
      console.log(`[festwand-sw] App-Shell v${version} mit ${precache.length} Dateien geschrieben`)
    },
  }
}

export default defineConfig({
  plugins: [react(), shellServiceWorker()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8799',
      '/health': 'http://127.0.0.1:8799',
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
})
