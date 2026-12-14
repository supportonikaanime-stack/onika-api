const PREFIX = 'onika-player-static-';
const CACHE = PREFIX + 'continue-fixed-2';
const WORKER = new URL('player-preview-worker.js', self.registration.scope).href;
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
    try {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    } finally { await self.clients.claim(); }
})()));
self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET' || request.url !== WORKER || request.headers.has('Range')) return;
    event.respondWith((async () => {
        const cache = await caches.open(CACHE).catch(() => null);
        try {
            const response = await fetch(request);
            if (response.ok && cache) await cache.put(request, response.clone()).catch(() => {});
            return response;
        } catch (error) {
            const cached = cache && await cache.match(request);
            if (cached) return cached;
            throw error;
        }
    })());
});
