import { MediaInspectionRegistry } from '@postdot/core'

/**
 * The picture handed over from a page. Its bytes wait in the extension's own cache, out of reach of
 * pages, because the panel may still be opening.
 */

const cacheName = 'pictures'
const keyOf = (id: string) => `https://picture.invalid/${id}`

/** The largest picture read from a page. The server has its own limit, checked on upload. */
const largestPicture = 25 * 1024 * 1024
const inspectors = new MediaInspectionRegistry()

export async function keepPicture(id: string, picture: Blob): Promise<void> {
    const cache = await caches.open(cacheName)
    await cache.put(keyOf(id), new Response(picture, { headers: { 'content-type': picture.type } }))
}

export async function keptPicture(id: string): Promise<Blob | null> {
    const cache = await caches.open(cacheName)
    return (await (await cache.match(keyOf(id)))?.blob()) ?? null
}

export async function dropPicture(id: string): Promise<void> {
    await (await caches.open(cacheName)).delete(keyOf(id))
}

export async function forgetPictures(): Promise<void> {
    await caches.delete(cacheName)
}

/**
 * Runs inside the page, with the person's session on that site, so it can use nothing declared
 * outside of it. Bytes cross to the extension as text.
 */
export async function readPictureInPage(
    source: string,
    largest: number,
    allowDrawing = false
): Promise<string | null> {
    async function original(): Promise<Blob | 'size' | 'type' | null> {
        const response = await fetch(source)
        if (!response.ok || !response.body) return null
        const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
        if (type && !type.startsWith('image/') && type !== 'application/octet-stream') return 'type'
        // A page need not give a length. Stop before an oversized file crosses to the worker.
        const stream = response.body.getReader()
        const chunks: BlobPart[] = []
        let size = 0
        for (;;) {
            const { done, value } = await stream.read()
            if (done) break
            size += value.byteLength
            if (size > largest) {
                void stream.cancel().catch(() => undefined)
                return 'size'
            }
            chunks.push(value)
        }
        return new Blob(chunks, { type: 'application/octet-stream' })
    }

    try {
        let blob = await original().catch(() => null)
        if (typeof blob === 'string') return blob
        if (blob === null && allowDrawing) {
            // The address may have expired. Only draw the selected image, in the same frame.
            const image = [...document.images].find(
                item => item.currentSrc === source && item.complete
            )
            if (!image?.naturalWidth || !image.naturalHeight) return null
            // Bound the uncompressed RGBA buffer as well as the PNG.
            if (image.naturalWidth * image.naturalHeight * 4 > largest) return 'size'
            const canvas = document.createElement('canvas')
            canvas.width = image.naturalWidth
            canvas.height = image.naturalHeight
            const context = canvas.getContext('2d')
            if (!context) return null
            context.drawImage(image, 0, 0)
            // The browser refuses to export pixels the page cannot read.
            blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
        }
        if (blob === null) return null
        if (blob.size > largest) return 'size'
        return await new Promise(resolve => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result as string)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob)
        })
    } catch {
        return null
    }
}

/** The picture a page returned, or null when what came back is not one. */
export function pictureFromPage(value: unknown): Blob | null {
    const match =
        typeof value === 'string'
            ? /^data:(?:image\/[\w.+-]+|application\/octet-stream)(?:;[^,;]+)*;base64,([\w+/=]+)$/.exec(
                  value
              )
            : null
    if (match === null) return null
    const raw = atob(match[1]!)
    if (!raw.length || raw.length > largestPicture) return null
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    // Use the library’s type even when the site labels animated PNGs separately or omits it.
    const inspected = inspectors.inspect(bytes)
    return inspected?.family === 'image' ? new Blob([bytes], { type: inspected.contentType }) : null
}

/** The bytes of a picture of the page, read with the person's session on that site. */
export function readPicture(
    target: { readonly tabId: number; readonly frameIds: number[] },
    source: string,
    allowDrawing: boolean
): Promise<Blob | 'size' | 'type' | null> {
    return chrome.scripting
        .executeScript({
            target,
            func: readPictureInPage,
            args: [source, largestPicture, allowDrawing],
        })
        .then(([result]) => {
            const value = result?.result
            if (value == null || value === 'size' || value === 'type') return value ?? null
            return pictureFromPage(value) ?? 'type'
        })
        .catch(() => null)
}
