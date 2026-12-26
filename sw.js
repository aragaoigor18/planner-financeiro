// Network-first: sempre tenta a versão mais nova; sem internet, usa o cache.
// O HTML pede os arquivos com ?v=N: o cache guarda pela URL sem a query e a busca ignora a query (ignoreSearch).
const CACHE = 'planner-v66';
// Essencial: sem estes o app não abre offline, então a instalação só vale se todos vierem
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'banks.js', 'extras.js', 'lock.js', 'sync.js', 'rcpt.js', 'assist.js', 'fila.js', 'rapido.js', 'lote.js', 'conf.js', 'fech.js', 'memoria.js', 'tempo.js'];
// Complementos: entram um por um; se algum falhar, a instalação segue e ele é guardado na próxima vez que for usado
const EXTRA = ['manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  // bibliotecas locais: importar extrato/fatura (PDF, Excel) e login com Google funcionam também sem internet
  'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/xlsx.full.min.js', 'vendor/firebase-app-compat.js', 'vendor/firebase-auth-compat.js'];
const bare = url => { const u = new URL(url); u.search = ''; return u.href; };

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL).then(() => Promise.allSettled(EXTRA.map(u => c.add(u)))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/__/')) return; // páginas de login do Firebase (/__/auth/…): sempre direto da rede, nunca do cache
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache' }).then(res => { // ignora o cache HTTP: sempre a versão mais nova
      if (res.ok && !url.searchParams.has('corrida')) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(bare(e.request.url), copy))); } // espera gravar no cache
      return res;
    }).catch(() => caches.match(bare(e.request.url), { ignoreSearch: true })
      .then(r => r || caches.match(e.request, { ignoreSearch: true }))
      .then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html', { ignoreSearch: true }) : Response.error())))
  );
});
