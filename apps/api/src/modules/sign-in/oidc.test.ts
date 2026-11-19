import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { createAuth, type PostdotOidcProvider } from '@postdot/auth'
import { startFakeOidcProvider, type FakeOidcProvider } from '@postdot/auth/testing'
import { createAccessStore, createTaxonomyStore, type DatabaseHandle } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const password = 'correct-horse-battery-staple'

let provider: FakeOidcProvider
beforeAll(async () => {
    provider = await startFakeOidcProvider()
})
afterAll(async () => {
    await provider.close()
})

function cookiesFrom(response: Response, jar = new Map<string, string>()) {
    for (const raw of response.headers.getSetCookie()) {
        const pair = raw.split(';', 1)[0] ?? ''
        const eq = pair.indexOf('=')
        if (eq <= 0) continue
        const value = pair.slice(eq + 1)
        if (value) jar.set(pair.slice(0, eq), value)
        else jar.delete(pair.slice(0, eq))
    }
    return jar
}

function header(jar: Map<string, string>) {
    return [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
}

async function createFixture(database: DatabaseHandle, oidc: PostdotOidcProvider) {
    const access = createAccessStore(database)
    const auth = createAuth(database, { baseURL, secret, access, trustedOrigins: [baseURL], oidc })
    const app = createApp({
        auth,
        access,
        database,
        publisher: createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: baseURL,
            publisherEncryptionKey: new Uint8Array(32).fill(9),
            publisherEncryptionKeyId: 'test-v1',
        }),
        taxonomy: createTaxonomyStore(database),
    })
    return app
}

type App = Awaited<ReturnType<typeof createFixture>>

async function signUp(app: App, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name: 'Admin', password }),
        })
    )
    expect(response.status).toBe(200)
    return header(cookiesFrom(response))
}

/** Runs the browser's part: start, provider redirect, callback. Returns where Postdot sends. */
async function signInWithProvider(app: App) {
    const jar = new Map<string, string>()
    const start = await app.handle(
        new Request(`${baseURL}/api/auth/sign-in/social`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                provider: 'postdot-oidc',
                callbackURL: '/dashboard',
                errorCallbackURL: '/login',
            }),
        })
    )
    expect(start.status).toBe(200)
    cookiesFrom(start, jar)
    const { url } = (await start.json()) as { url: string }
    const authorize = await fetch(url, { redirect: 'manual' })
    expect(authorize.status).toBe(302)
    const callback = await app.handle(
        new Request(authorize.headers.get('location')!, { headers: { cookie: header(jar) } })
    )
    cookiesFrom(callback, jar)
    return { location: callback.headers.get('location') ?? '', cookie: header(jar) }
}

async function accessSummary(app: App, cookie: string) {
    const response = await app.handle(new Request(`${baseURL}/api/access`, { headers: { cookie } }))
    return { status: response.status, body: (await response.json()) as { membership: unknown } }
}

describe('single sign-on with the installation identity provider', () => {
    const oidc = () => ({
        issuerUrl: provider.issuer,
        clientId: provider.clientId,
        clientSecret: provider.clientSecret,
        allowAutoCreate: false,
    })

    it('signs in an existing account whose verified email matches', async () => {
        const database = (await openTestDatabase()).database
        try {
            const app = await createFixture(database, oidc())
            await signUp(app, 'admin@example.test')
            provider.setUser({ sub: 'admin-sub', email: 'admin@example.test', name: 'Admin' })
            const { location, cookie } = await signInWithProvider(app)
            expect(location).toBe('/dashboard')
            expect((await accessSummary(app, cookie)).status).toBe(200)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a person with no account and no invitation', async () => {
        const database = (await openTestDatabase()).database
        try {
            const app = await createFixture(database, oidc())
            await signUp(app, 'admin@example.test')
            provider.setUser({ sub: 'stranger', email: 'stranger@example.test', name: 'S' })
            const { location } = await signInWithProvider(app)
            expect(location.startsWith('/login')).toBe(true)
            expect(new URL(location, baseURL).searchParams.get('error')).not.toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('does not link an account when the provider has not verified the email', async () => {
        const database = (await openTestDatabase()).database
        try {
            const app = await createFixture(database, oidc())
            await signUp(app, 'admin@example.test')
            provider.setUser({
                sub: 'impostor',
                email: 'admin@example.test',
                name: 'Impostor',
                emailVerified: false,
            })
            const { location } = await signInWithProvider(app)
            expect(location.startsWith('/login')).toBe(true)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lets an invited person in', async () => {
        const database = (await openTestDatabase()).database
        try {
            const app = await createFixture(database, oidc())
            const admin = await signUp(app, 'admin@example.test')
            const invite = await app.handle(
                new Request(`${baseURL}/api/access/invitations`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: admin },
                    body: JSON.stringify({ targetEmail: 'invited@example.test' }),
                })
            )
            expect(invite.status).toBe(201)
            provider.setUser({ sub: 'invited', email: 'invited@example.test', name: 'Invited' })
            const { location } = await signInWithProvider(app)
            expect(location).toBe('/dashboard')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('creates a member account when automatic accounts are on', async () => {
        const database = (await openTestDatabase()).database
        try {
            const app = await createFixture(database, { ...oidc(), allowAutoCreate: true })
            await signUp(app, 'admin@example.test')
            provider.setUser({ sub: 'newcomer', email: 'newcomer@example.test', name: 'New' })
            const { location, cookie } = await signInWithProvider(app)
            expect(location).toBe('/dashboard')
            const summary = await accessSummary(app, cookie)
            expect(summary.status).toBe(200)
            expect(summary.body.membership).toMatchObject({ role: 'member' })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
