/**
 * Receives what another app shares with an installed Studio, and nothing else.
 *
 * Its scope is `/dashboard/share` and it answers only the POST the browser sends there. It never
 * sees another request, so no page, script or API answer can come from here out of date.
 *
 * The share is kept as it came, as one entry of the `postdot-share` cache, for the page to read:
 * `src/lib/incoming-share.ts` knows the same names.
 *
 * To retire this worker, keep the file for a few releases with only this inside:
 *     self.addEventListener('activate', () => self.registration.unregister())
 */
const PAGE = '/dashboard/share'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('fetch', event => {
    if (event.request.method !== 'POST' || new URL(event.request.url).pathname !== PAGE) return
    event.respondWith(receive(event.request))
})

async function receive(request) {
    try {
        const type = request.headers.get('content-type') ?? ''
        const body = await request.blob()
        const cache = await caches.open('postdot-share')
        const headers = { 'content-type': type, 'postdot-shared-at': String(Date.now()) }
        try {
            await cache.put(PAGE, new Response(body, { headers }))
        } catch {
            // No room for the files on this device: the words still get through.
            const words = new FormData()
            let missed = 0
            for (const [name, value] of await new Response(body, { headers }).formData()) {
                if (typeof value === 'string') words.append(name, value)
                else missed += 1
            }
            await cache.put(
                PAGE,
                new Response(words, {
                    headers: {
                        'postdot-shared-at': headers['postdot-shared-at'],
                        'postdot-files-missed': String(missed),
                    },
                })
            )
        }
        return Response.redirect(PAGE, 303)
    } catch {
        return Response.redirect(`${PAGE}?missed=true`, 303)
    }
}
