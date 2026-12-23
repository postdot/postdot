import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createChannelConnectionLinkStore,
    createNotificationStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createConnectPageRoutes } from './routes'
import { createConnectionLinkService } from './service'

const baseURL = 'http://localhost:3000'

async function setup() {
    let now = 1_800_000_000_000
    let answer = () =>
        Response.json({
            access_token: 'access',
            refresh_token: 'refresh',
            expires_in: 7200,
            scope: 'tweet.read tweet.write users.read offline.access media.write',
            token_type: 'Bearer',
        })
    const provider = Bun.serve({ port: 0, fetch: () => answer() })
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const app = createApp({
        auth: createAuth(database, {
            baseURL,
            secret: 'postdot-test-secret-with-at-least-32-characters',
            access,
            allowAdditionalSignups: true,
        }),
        access,
        database,
        oauthIssuer: baseURL,
        publisher: createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(7),
            publisherEncryptionKeyId: 'test-v1',
            x: {
                clientId: 'client',
                clientSecret: 'secret',
                authorizationServer: {
                    issuer: provider.url.origin,
                    authorizationEndpoint: new URL('/authorize', provider.url).toString(),
                    tokenEndpoint: new URL('/token', provider.url).toString(),
                },
                publisher: {
                    getMe: async () => ({
                        kind: 'success',
                        value: { id: '42', name: 'Field Notes', username: 'fieldnotes' },
                    }),
                    uploadMedia: async () => {
                        throw new Error('not here')
                    },
                    publishTweet: async () => {
                        throw new Error('not here')
                    },
                },
            },
        }),
        manualStore: { now: () => now },
        notifications: createNotificationStore(database, { now: () => now }),
    })
    const send = (path: string, init: RequestInit = {}) =>
        app.handle(new Request(path.startsWith('http') ? path : `${baseURL}${path}`, init))
    const signUp = await send('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseURL },
        body: JSON.stringify({
            email: 'owner@example.test',
            name: 'Avery <Morgan>',
            password: 'correct-horse-battery-staple',
        }),
    })
    const cookie = signUp.headers.get('set-cookie')!.split(';', 1)[0]!
    const json = (path: string, body: unknown, headers: Record<string, string> = { cookie }) =>
        send(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        })
    const create = async <T>(path: string, body: unknown) => {
        const response = await json(path, body)
        expect(response.status).toBe(201)
        return (await response.json()) as T
    }
    const { project } = await create<{ project: { id: string } }>('/api/projects', {
        name: 'Field Notes',
    })
    const addChannel = async (profile: string) =>
        (
            await create<{ channel: { id: string } }>(`/api/projects/${project.id}/channels`, {
                name: `The ${profile} channel`,
                profile,
            })
        ).channel.id
    const key = await create<{ token: string; apiKey: { id: string } }>('/api/api-keys', {
        name: 'Agent',
        permissions: { project: ['read'], channel: ['manage'] },
    })
    const bearer = { authorization: `Bearer ${key.token}` }
    const channel = await addChannel('x')
    const links = `/api/projects/${project.id}/channels/${channel}/connection-links`

    /** A browser without any Postdot session: it only keeps the cookies it is given. */
    function browser() {
        let jar = ''
        return {
            get jar() {
                return jar
            },
            async go(path: string, form?: Record<string, string>) {
                const response = await send(path, {
                    method: form === undefined ? 'GET' : 'POST',
                    headers: {
                        ...(jar === '' ? {} : { cookie: jar }),
                        ...(form === undefined ? {} : { origin: baseURL }),
                    },
                    ...(form === undefined ? {} : { body: new URLSearchParams(form) }),
                })
                const set = response.headers.get('set-cookie')
                if (set !== null) jar = set.split(';', 1)[0]!
                return { response, html: await response.clone().text() }
            },
        }
    }
    const askLink = async () => {
        const response = await json(links, {}, bearer)
        expect(response.status, await response.clone().text()).toBe(201)
        return (await response.json()) as { link: { id: string }; url: string }
    }
    const linkState = async (id: string) =>
        (
            (await (await send(`${links}/${id}`, { headers: bearer })).json()) as {
                link: { state: string; lastOutcome: string | null }
            }
        ).link
    return {
        addChannel,
        askLink,
        bearer,
        browser,
        channel,
        cookie,
        database,
        json,
        key,
        linkState,
        links,
        project,
        send,
        advance: (ms: number) => (now += ms),
        answer: (next: () => Response) => (answer = next),
        connections: async () =>
            (
                (await (
                    await send(`/api/projects/${project.id}/publishers`, { headers: bearer })
                ).json()) as { connections: { channelId: string; state: string }[] }
            ).connections,
        close: async () => {
            await provider.stop(true)
            await closeTestDatabase(database)
        },
    }
}

/** Where the page sends the browser, with the state the provider must give back. */
function authorization(html: string) {
    const address = /http-equiv="refresh" content="0;url=([^"]+)"/.exec(html)?.[1]
    expect(address).toBeString()
    return new URL(address!.replaceAll('&amp;', '&'))
}
const callback = (html: string, query = 'code=code') =>
    `/api/oauth/x/callback?${query}&state=${encodeURIComponent(authorization(html).searchParams.get('state')!)}`

describe('connection links', () => {
    let f: Awaited<ReturnType<typeof setup>>
    beforeEach(async () => {
        f = await setup()
    })
    afterEach(async () => {
        await f.close()
    })

    test('an API key asks, a person without a session connects the account', async () => {
        const { link, url } = await f.askLink()
        const person = f.browser()
        const opened = await person.go(url)
        expect(opened.response.status).toBe(200)
        expect(opened.html).toContain('Avery &lt;Morgan&gt;')
        expect(opened.html).toContain('The x channel')
        // Reading the page, as a chat preview does, spends nothing.
        expect(person.jar).toBe('')
        expect(await f.linkState(link.id)).toMatchObject({ state: 'waiting', lastOutcome: null })

        const started = await person.go(url, {})
        const answered = await person.go(callback(started.html))
        expect(answered.response.status).toBe(303)
        const result = answered.response.headers.get('location')!
        expect(result).toBe(`${baseURL}/connect/result/${link.id}`)
        expect((await person.go(result)).html).toContain('The account is connected')

        expect(await f.linkState(link.id)).toMatchObject({ state: 'connected' })
        expect(await f.connections()).toMatchObject([{ channelId: f.channel, state: 'active' }])
        // It connected one account and does nothing more.
        expect((await person.go(url, {})).response.status).toBe(404)
        expect((await f.json(f.links, {}, f.bearer)).status).toBe(409)
    })

    test('a refusal at the provider can be tried again with the same link', async () => {
        const { link, url } = await f.askLink()
        const person = f.browser()
        const started = await person.go(url, {})
        const refused = await person.go(callback(started.html, 'error=access_denied'))
        const page = await person.go(refused.response.headers.get('location')!)
        expect(page.html).toContain('The connection was not approved')
        expect((await f.linkState(link.id)).state).toBe('waiting')

        const again = await person.go(`/connect/result/${link.id}`, {})
        await person.go(callback(again.html))
        expect((await f.linkState(link.id)).state).toBe('connected')
    })

    test('only the browser that began can finish, and only its own authorization', async () => {
        const { link, url } = await f.askLink()
        const person = f.browser()
        const started = await person.go(url, {})
        const stranger = f.browser()
        expect((await stranger.go(callback(started.html))).response.status).toBe(401)
        expect((await stranger.go(`/connect/result/${link.id}`)).response.status).toBe(404)

        // An authorization the web app began on the same channel is not the link's to finish.
        const own = (await (
            await f.json(
                `/api/projects/${f.project.id}/channels/${f.channel}/publisher/x/connect`,
                {}
            )
        ).json()) as { authorizationUrl: string }
        const state = new URL(own.authorizationUrl).searchParams.get('state')!
        expect(
            (await person.go(`/api/oauth/x/callback?code=code&state=${state}`)).response.status
        ).toBe(401)
        expect(await f.connections()).toEqual([])
    })

    test('the link opens no other door', async () => {
        const { url } = await f.askLink()
        const person = f.browser()
        await person.go(url, {})
        for (const path of [
            '/api/projects',
            `/api/projects/${f.project.id}/channels`,
            `/api/projects/${f.project.id}/publishers`,
            `${f.links}/any`,
        ])
            expect((await person.go(path)).response.status).toBe(401)
        const token = url.split('/').at(-1)!
        expect(
            (
                await f.send(
                    `/api/projects/${f.project.id}/channels/${f.channel}/publisher/x/connect`,
                    {
                        method: 'POST',
                        headers: { 'x-postdot-connection-link': `${token}.${token}` },
                    }
                )
            ).status
        ).toBe(401)
        // Another site cannot press the button.
        const forced = await f.send(url, {
            method: 'POST',
            headers: { origin: 'https://elsewhere.test', 'sec-fetch-site': 'cross-site' },
        })
        expect(forced.status).toBe(403)
    })

    test('it ends with its time, its key and the rights of whoever asked', async () => {
        const late = await f.askLink()
        f.advance(15 * 60 * 1000 + 1)
        expect((await f.browser().go(late.url, {})).response.status).toBe(404)
        expect((await f.linkState(late.link.id)).state).toBe('expired')

        const started = await f.askLink()
        const person = f.browser()
        const page = await person.go(started.url, {})
        await f.database.sql.statement('update apikey set enabled = 0').run()
        expect((await person.go(callback(page.html))).response.status).toBe(401)
        await f.database.sql.statement('update apikey set enabled = 1').run()

        const orphan = await f.askLink()
        await f.database.sql.statement('delete from apikey').run()
        expect((await f.browser().go(orphan.url)).response.status).toBe(404)
    })

    test('a provider out of reach is said on the page, and the link stays usable', async () => {
        const { link, url } = await f.askLink()
        const person = f.browser()
        const started = await person.go(url, {})
        f.answer(() => new Response('down', { status: 503 }))
        const answered = await person.go(callback(started.html))
        const page = await person.go(answered.response.headers.get('location')!)
        expect(page.html).toContain('role="alert"')
        expect((await f.linkState(link.id)).state).toBe('waiting')
    })

    test('asking says what a channel needs', async () => {
        const mastodon = `/api/projects/${f.project.id}/channels/${await f.addChannel('mastodon')}/connection-links`
        const missing = await f.json(mastodon, {}, f.bearer)
        expect(missing.status).toBe(400)
        expect(await missing.text()).toContain('instanceUrl')
        const ready = await f.json(
            mastodon,
            { instanceUrl: 'https://mastodon.example.test' },
            f.bearer
        )
        expect(ready.status).toBe(201)
        const byHand = `/api/projects/${f.project.id}/channels/${await f.addChannel('manual-message')}/connection-links`
        expect((await f.json(byHand, {}, f.bearer)).status).toBe(400)
    })

    test('a provider with several Pages asks which one before anything is connected', async () => {
        const store = createChannelConnectionLinkStore(f.database)
        const service = createConnectionLinkService({ store, publicOrigin: baseURL })
        const chosen: unknown[] = []
        const pages = createConnectPageRoutes({
            links: service,
            dispatch: async request => {
                // The same check the server makes before it lets the link through.
                expect(await service.pass(request)).toMatchObject({ providerId: 'facebook' })
                const { pathname, searchParams } = new URL(request.url)
                if (pathname.endsWith('/pages')) {
                    expect(searchParams.get('selection')).toBe('choice')
                    return Response.json({
                        pages: [
                            { id: '11', name: 'Harbour <Desk>', hasPublishTask: true },
                            { id: '12', name: 'Read only', hasPublishTask: false },
                        ],
                        nextCursor: null,
                    })
                }
                chosen.push(await request.json())
                return Response.json({ connection: {} })
            },
        })
        const { userId } = (await f.database.sql
            .statement<{ userId: string }, []>('select id as userId from "user"')
            .get())!
        const { link } = await store.create({
            projectId: f.project.id,
            channelId: f.channel,
            providerId: 'facebook',
            input: {},
            createdByUserId: userId,
        })
        const cookie = (await service.bindBrowser(link)).split(';', 1)[0]!
        const visit = (init: RequestInit = {}, query = '') =>
            pages.handle(
                new Request(`${baseURL}/connect/result/${link.id}${query}`, {
                    ...init,
                    headers: { cookie, origin: baseURL },
                })
            )

        const html = await (await visit({}, '?selection=choice')).text()
        expect(html).toContain('Harbour &lt;Desk&gt;')
        expect(html).not.toContain('Read only')
        expect((await store.get(f.project.id, f.channel, link.id))?.connectedAt).toBeNull()

        const sent = await visit({
            method: 'POST',
            body: new URLSearchParams({ selection: 'choice', page: '11' }),
        })
        expect(sent.status).toBe(303)
        expect(chosen).toEqual([{ selection: 'choice', pageId: '11' }])
        expect(await (await visit()).text()).toContain('The account is connected')
    })
})
