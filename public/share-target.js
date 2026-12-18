/*
 * Files shared to the installed app (the manifest's share_target, on Android) arrive as a POST to
 * ./share-target. Workbox's generated service worker imports this script (vite.config.ts
 * importScripts); its routes answer GET requests only, so this listener is the only one for the POST.
 * The files go into the 'cadenza-shared' cache and the app opens at ./?shared=1, where
 * src/state/launch.ts takes them out again.
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'POST') return;
  const scope = self.registration.scope;
  if (new URL(request.url).pathname !== new URL('share-target', scope).pathname) return;
  event.respondWith(
    (async () => {
      try {
        const files = (await request.formData()).getAll('files').filter((f) => typeof f !== 'string');
        const cache = await caches.open('cadenza-shared');
        const stamp = Date.now();
        await Promise.all(
          files.map((file, i) =>
            cache.put(
              new URL(`shared/${stamp}-${i}`, scope).href,
              new Response(file, {
                headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
              }),
            ),
          ),
        );
        return Response.redirect(new URL('./?shared=1', scope).href, 303);
      } catch {
        return Response.redirect(scope, 303);
      }
    })(),
  );
});
