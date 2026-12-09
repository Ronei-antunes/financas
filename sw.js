// Service worker mínimo: permite instalar o app; dados sempre vêm do Supabase (sem cache de API).
// Página (index.html) sempre buscada de novo no servidor: versão publicada aparece na hora.
// Arquivos de assets têm hash no nome, então o cache do navegador não atrapalha.
const CACHE = 'financas-v3';
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.hostname.endsWith('supabase.co') || url.origin !== location.origin) return;
  const pagina = e.request.mode === 'navigate';
  const busca = pagina ? fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(e.request);
  e.respondWith(
    busca
      .then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((k) => k.put(pagina ? './' : e.request, c)); } return r; })
      .catch(() => caches.match(pagina ? './' : e.request).then((r) => r || caches.match('./'))),
  );
});
