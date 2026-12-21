import { describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import type { GifProvider, GifReference } from '@postdot/core'
import { createAccessStore, type DatabaseHandle } from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { GiphyError } from './giphy'
import { createGifSettingsService } from './settings'

const baseURL = 'http://localhost:3000'
const secret = 'gif-routes-test-secret-0123456789abcdef'

const giphyGif: GifReference = {
    provider: 'giphy',
    id: 'gif-1',
    url: 'https://media.giphy.example/original.gif',
    title: 'Dancing cat',
    previewUrl: 'https://media.giphy.example/small.gif',
    width: 480,
    height: 270,
}

function extractCookie(response: Response): string {
    const raw = response.headers.get('set-cookie')
    if (!raw) throw new Error('Expected set-cookie header')
    return raw.split(';')[0]!
}

async function signUp(
    app: { handle(request: Request): Response | Promise<Response> },
    email: string,
    name: string
) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name, password: 'gif-routes-password-123' }),
        })
    )
    expect(response.status).toBe(200)
    return extractCookie(response)
}

/** The encrypted settings store's one method each way, so no cipher is needed here. */
function fakeStore(initial: string | null = null) {
    let stored = initial
    return {
        read: async () => stored,
        write: async (payload: string) => {
            stored = payload
        },
        remove: async () => {
            stored = null
        },
    }
}

async function setupApp(
    database: DatabaseHandle,
    options: { readonly settings?: string | null } = {}
) {
    const access = createAccessStore(database)
    const auth = createAuth(database, {
        baseURL,
        secret,
        trustedOrigins: [baseURL],
        access,
        allowAdditionalSignups: true,
    })
    const gifSettings = await createGifSettingsService({
        store: fakeStore(options.settings ?? null),
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })
    // Every search records which provider and key the routes handed out, so the wiring is
    // proven without a request leaving the machine.
    const searches: { provider: GifProvider; apiKey: string }[] = []
    let answer: () => Promise<{ gifs: readonly GifReference[]; hasNext: boolean }> = async () => ({
        gifs: [],
        hasNext: false,
    })
    const app = createApp({
        auth,
        database,
        access,
        publisher,
        gifSettings,
        gifClient: (provider, apiKey) => {
            searches.push({ provider, apiKey })
            return { list: () => answer() }
        },
        accountOrigins: [baseURL],
        allowAdditionalSignups: true,
    })
    const adminCookie = await signUp(app, 'admin@postdot.test', 'GIF Admin')
    const memberCookie = await signUp(app, 'member@postdot.test', 'GIF Member')
    const memberAccess = (await (
        await app.handle(
            new Request(`${baseURL}/api/access`, { headers: { cookie: memberCookie } })
        )
    ).json()) as { membership: { userId: string } }
    const demote = await app.handle(
        new Request(`${baseURL}/api/access/members/${memberAccess.membership.userId}`, {
            method: 'PATCH',
            headers: {
                'content-type': 'application/json',
                cookie: adminCookie,
                origin: baseURL,
            },
            body: JSON.stringify({ role: 'member' }),
        })
    )
    expect(demote.status).toBe(200)
    return {
        app,
        adminCookie,
        memberCookie,
        searches,
        searchWith: (next: typeof answer) => {
            answer = next
        },
    }
}

function jsonBody(cookie: string, body: unknown) {
    return {
        method: 'PUT' as const,
        headers: { 'content-type': 'application/json', cookie, origin: baseURL },
        body: JSON.stringify(body),
    }
}

describe('GIF picker routes and provider wiring', () => {
    test('an installation with no saved setting reads as Klipy, off and unready', async () => {
        const opened = await openTestDatabase()
        try {
            const { app, adminCookie } = await setupApp(opened.database)
            const response = await app.handle(
                new Request(`${baseURL}/api/settings/gif`, { headers: { cookie: adminCookie } })
            )
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                enabled: false,
                provider: 'klipy',
                hasApiKey: false,
                ready: false,
                attributionUrl: 'https://klipy.com',
            })
        } finally {
            await opened.close()
        }
    })

    test('saving GIPHY with a key routes searches to GIPHY and returns its attribution', async () => {
        const opened = await openTestDatabase()
        try {
            const { app, adminCookie, searches, searchWith } = await setupApp(opened.database)
            searchWith(async () => ({ gifs: [giphyGif], hasNext: true }))

            const saved = await app.handle(
                new Request(
                    `${baseURL}/api/settings/gif`,
                    jsonBody(adminCookie, { enabled: true, provider: 'giphy', apiKey: 'giphy-key' })
                )
            )
            expect(saved.status).toBe(200)
            expect(await saved.json()).toEqual({
                enabled: true,
                provider: 'giphy',
                hasApiKey: true,
                ready: true,
                attributionUrl: 'https://giphy.com',
            })

            const search = await app.handle(
                new Request(`${baseURL}/api/gif/search?query=dancing%20cat&page=2`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(search.status).toBe(200)
            const payload = (await search.json()) as {
                gifs: GifReference[]
                hasNext: boolean
                attribution: { searchPlaceholder: string; siteName: string; siteUrl: string }
            }
            expect(payload.gifs).toEqual([giphyGif])
            expect(payload.hasNext).toBe(true)
            expect(payload.attribution).toEqual({
                searchPlaceholder: 'Search GIPHY',
                siteName: 'GIPHY',
                siteUrl: 'https://giphy.com',
            })
            // The stored provider and its key are what reaches the provider client.
            expect(searches.at(-1)).toEqual({ provider: 'giphy', apiKey: 'giphy-key' })
        } finally {
            await opened.close()
        }
    })

    test('the stored provider answers trending too, and the key never leaves the server', async () => {
        const opened = await openTestDatabase()
        try {
            const stored = JSON.stringify({ enabled: true, provider: 'giphy', apiKey: 'giphy-key' })
            const { app, adminCookie, searches, searchWith } = await setupApp(opened.database, {
                settings: stored,
            })
            searchWith(async () => ({ gifs: [giphyGif], hasNext: false }))

            const trending = await app.handle(
                new Request(`${baseURL}/api/gif/trending`, { headers: { cookie: adminCookie } })
            )
            expect(trending.status).toBe(200)
            const text = await trending.text()
            expect(text).not.toContain('giphy-key')
            expect(JSON.parse(text)).toMatchObject({
                gifs: [{ provider: 'giphy' }],
                attribution: { siteName: 'GIPHY' },
            })
            expect(searches).toEqual([{ provider: 'giphy', apiKey: 'giphy-key' }])

            const availability = await app.handle(
                new Request(`${baseURL}/api/gif/availability`, { headers: { cookie: adminCookie } })
            )
            expect(await availability.json()).toEqual({ enabled: true })
        } finally {
            await opened.close()
        }
    })

    test('a provider failure reads as that provider, so a surface can explain it', async () => {
        const opened = await openTestDatabase()
        try {
            const stored = JSON.stringify({ enabled: true, provider: 'giphy', apiKey: 'giphy-key' })
            const { app, adminCookie, searchWith } = await setupApp(opened.database, {
                settings: stored,
            })
            searchWith(async () => {
                throw new GiphyError('rate_limited', 'The GIPHY limit is reached. Try again later.')
            })
            const response = await app.handle(
                new Request(`${baseURL}/api/gif/trending`, { headers: { cookie: adminCookie } })
            )
            expect(response.status).toBe(502)
            expect(await response.json()).toEqual({
                error: {
                    code: 'giphy_rate_limited',
                    message: 'The GIPHY limit is reached. Try again later.',
                },
            })
        } finally {
            await opened.close()
        }
    })

    test('a picker that is off answers 403 instead of searching', async () => {
        const opened = await openTestDatabase()
        try {
            const stored = JSON.stringify({
                enabled: false,
                provider: 'giphy',
                apiKey: 'giphy-key',
            })
            const { app, adminCookie, searches } = await setupApp(opened.database, {
                settings: stored,
            })
            const response = await app.handle(
                new Request(`${baseURL}/api/gif/search?query=cats`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(response.status).toBe(403)
            expect(await response.json()).toEqual({
                error: {
                    code: 'gif_picker_disabled',
                    message: 'The GIF picker is turned off for this installation',
                },
            })
            expect(searches).toEqual([])
        } finally {
            await opened.close()
        }
    })

    test('only an installation administrator reads or changes the provider and key', async () => {
        const opened = await openTestDatabase()
        try {
            const { app, memberCookie } = await setupApp(opened.database)
            expect(
                (
                    await app.handle(
                        new Request(`${baseURL}/api/settings/gif`, {
                            headers: { cookie: memberCookie },
                        })
                    )
                ).status
            ).toBe(403)
            expect(
                (
                    await app.handle(
                        new Request(
                            `${baseURL}/api/settings/gif`,
                            jsonBody(memberCookie, {
                                enabled: true,
                                provider: 'giphy',
                                apiKey: 'giphy-key',
                            })
                        )
                    )
                ).status
            ).toBe(403)
        } finally {
            await opened.close()
        }
    })
})
