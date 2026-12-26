import { afterEach, beforeEach, expect, test } from 'bun:test'

import {
    approvedCode,
    callAsPerson,
    connect,
    connectionKey,
    disconnect,
    lentTabKey,
    type ConnectionError,
    permissionFor,
    serverOrigin,
    settingsKey,
    type Connection,
} from './connection'

const origin = 'https://postdot.example.com'
const realFetch = globalThis.fetch

interface Call {
    readonly url: string
    readonly init: RequestInit
}

let calls: Call[]
let removed: object[]
let stored: Record<string, unknown>
let sessionStored: Record<string, unknown>
let answer: (url: string, init: RequestInit) => Response | Promise<Response>

/** The browser as far as a connection sees it: storage, locks and the approval window. */
beforeEach(() => {
    calls = []
    removed = []
    stored = {}
    sessionStored = {}
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        calls.push({ url, init })
        return answer(url, init)
    }) as unknown as typeof fetch
    let queue: Promise<unknown> = Promise.resolve()
    Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
            request: (_name: string, run: () => Promise<unknown>) => {
                const turn = queue.then(run)
                queue = turn.catch(() => undefined)
                return turn
            },
        },
    })
    Object.assign(globalThis, {
        chrome: {
            permissions: {
                getAll: async () => ({ origins: [`${origin}/*`, 'https://forum.example/*'] }),
                remove: async (given: object) => {
                    removed.push(given)
                    return true
                },
            },
            storage: {
                local: {
                    get: async (key: string) => ({ [key]: stored[key] }),
                    set: async (values: object) => void Object.assign(stored, values),
                    remove: async (keys: string | string[]) => {
                        for (const key of [keys].flat()) delete stored[key]
                    },
                },
                session: {
                    get: async (keys: string | null) =>
                        keys === null ? { ...sessionStored } : { [keys]: sessionStored[keys] },
                    remove: async (keys: string | string[]) => {
                        for (const key of Array.isArray(keys) ? keys : [keys])
                            delete sessionStored[key]
                    },
                },
            },
            identity: {
                getRedirectURL: () => 'https://abc.chromiumapp.org/',
                launchWebAuthFlow: async () => undefined,
            },
        },
    })
})

afterEach(() => {
    globalThis.fetch = realFetch
    Reflect.deleteProperty(globalThis, 'chrome')
})

const connection = (expiresIn: number): Connection => ({
    origin,
    studio: origin,
    clientId: 'client',
    registrationToken: 'registration',
    accessToken: 'old',
    refreshToken: 'refresh-old',
    expiresAt: Date.now() + expiresIn,
})

const tokens = () =>
    Response.json({ access_token: 'new', refresh_token: 'refresh-new', expires_in: 3_600 })

const problem = (run: () => unknown) =>
    Promise.resolve()
        .then(run)
        .then(
            () => null,
            error => (error as ConnectionError).problem
        )

test('an address is https, or on a private network, and asks for that host alone', () => {
    expect(serverOrigin('postdot.example.com')).toBe(origin)
    expect(serverOrigin('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000')
    expect(permissionFor('http://192.168.1.20:3000').origins).toEqual(['http://192.168.1.20/*'])
    expect(() => serverOrigin('http://postdot.example.com')).toThrow('pair_https')
    expect(() => serverOrigin('not an address')).toThrow('pair_invalid')
})

test('an approval counts only for this request and from this server', () => {
    const expected = { state: 'mine', origin }
    const back = (query: string) => () =>
        approvedCode(`https://abc.chromiumapp.org/?${query}`, expected)
    const iss = encodeURIComponent(origin)
    expect(back(`code=yes&state=mine&iss=${iss}`)()).toBe('yes')
    expect(back(`code=yes&state=other&iss=${iss}`)).toThrow('pair_failed')
    const elsewhere = encodeURIComponent('https://other.example')
    expect(back(`code=yes&state=mine&iss=${elsewhere}`)).toThrow('pair_failed')
    expect(back('code=yes&state=mine')).toThrow('pair_failed')
    expect(back(`error=access_denied&state=mine&iss=${iss}`)).toThrow('pair_cancelled')
})

test('a server that gives another address is not followed there', async () => {
    answer = () => Response.json({ issuer: 'https://other.example' })
    expect(await problem(() => connect(origin))).toBe('pair_elsewhere')
    expect(calls.map(({ url }) => new URL(url).origin)).toEqual([origin])
})

test('a closed approval window leaves no registration behind', async () => {
    answer = url =>
        url.endsWith('/oauth/register')
            ? Response.json({ client_id: 'client', registration_access_token: 'registration' })
            : Response.json({ issuer: origin })
    expect(await problem(() => connect(origin))).toBe('pair_cancelled')
    expect(calls.at(-1)).toMatchObject({
        url: `${origin}/oauth/register/client`,
        init: { method: 'DELETE' },
    })
    expect(stored).toEqual({})
})

test('two windows renew the connection once, and send no cookie nor follow a redirect', async () => {
    stored[connectionKey] = connection(0)
    answer = url => (url.endsWith('/oauth/token') ? tokens() : Response.json({}))
    await Promise.all([callAsPerson('/api/projects'), callAsPerson('/api/projects')])
    expect(calls.filter(({ url }) => url.endsWith('/oauth/token'))).toHaveLength(1)
    for (const { init } of calls)
        expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(calls.at(-1)?.init.headers).toMatchObject({ authorization: 'Bearer new' })
})

test('a revoked connection is forgotten, one whose server restarts is kept', async () => {
    stored[connectionKey] = connection(0)
    answer = () => new Response('', { status: 503 })
    expect(await problem(() => callAsPerson('/api/projects'))).toBe('offline')
    expect(stored[connectionKey]).toBeDefined()

    stored[connectionKey] = connection(3_600_000)
    stored[settingsKey] = { sites: ['https://forum.example'] }
    sessionStored[lentTabKey] = {
        id: 'loan-1',
        tabId: 7,
        origin: 'https://forum.example',
        title: 'Forum',
    }
    answer = url =>
        url.endsWith('/oauth/token')
            ? Response.json({ error: 'invalid_grant' }, { status: 400 })
            : new Response('', { status: 401 })
    expect(await problem(() => callAsPerson('/api/projects'))).toBe('session_ended')
    expect(stored[connectionKey]).toBeUndefined()
    expect(stored[settingsKey]).toBeUndefined()
    expect(sessionStored[lentTabKey]).toBeUndefined()
})

test('disconnecting forgets everything and gives every site back to the browser', async () => {
    stored[connectionKey] = connection(3_600_000)
    stored[settingsKey] = { sites: ['https://forum.example'] }
    sessionStored['handover:1'] = { id: 'h', to: 'post', text: 'Bread' }
    answer = () => new Response('', { status: 204 })
    await disconnect()
    expect(stored).toEqual({})
    expect(sessionStored).toEqual({})
    expect(removed).toEqual([{ origins: [`${origin}/*`, 'https://forum.example/*'] }])
})
