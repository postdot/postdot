import { refusesScripts } from '@postdot/core/assistant-browser'

import { webAddress } from './capture'

/**
 * The pictures of the post being written. Their bytes wait in the extension's own cache, out of
 * reach of pages, because the panel can close at any time.
 */

const cacheName = 'pictures'
const keyOf = (id: string) => `https://picture.invalid/${id}`

/** The largest picture read from a page. The server has its own limit, checked on upload. */
export const largestPicture = 25 * 1024 * 1024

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
export async function readPictureInPage(source: string, largest: number): Promise<string | null> {
    try {
        const response = await fetch(source)
        const blob = await response.blob()
        if (!response.ok || !blob.type.startsWith('image/') || blob.size > largest) return null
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
            ? /^data:(image\/[\w.+-]+)(?:;[^,;]+)*;base64,([\w+/=]+)$/.exec(value)
            : null
    if (match === null) return null
    const bytes = Uint8Array.from(atob(match[2]!), character => character.charCodeAt(0))
    return bytes.length > 0 && bytes.length <= largestPicture
        ? new Blob([bytes], { type: match[1]! })
        : null
}

/** Reads a picture of a page: its bytes when the page may read them, else its address. */
export async function takePicture(input: {
    readonly tabId: number
    readonly frameId: number
    readonly source: string
}): Promise<{ readonly bytes: Blob } | { readonly remote: string } | null> {
    const site = await chrome.tabs.get(input.tabId).catch(() => undefined)
    const fromPage = refusesScripts(site?.url) ? null : await readFromPage(input)
    if (fromPage !== null) return { bytes: fromPage }
    const remote = webAddress(input.source)
    return remote === '' ? null : { remote }
}

/** Its bytes, read with the person's session on that site. */
function readFromPage(input: {
    readonly tabId: number
    readonly frameId: number
    readonly source: string
}): Promise<Blob | null> {
    return chrome.scripting
        .executeScript({
            target: { tabId: input.tabId, frameIds: [input.frameId] },
            func: readPictureInPage,
            args: [input.source, largestPicture],
        })
        .then(([result]) => pictureFromPage(result?.result))
        .catch(() => null)
}

/** A file name the media library can show. */
export function pictureName(type: string): string {
    const extension = /^image\/(\w+)/.exec(type)?.[1]?.replace('jpeg', 'jpg') ?? 'png'
    return `picture.${extension}`
}
