import { describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createInstallationLabsSettingsStore,
    createManualStore,
    type DatabaseHandle,
} from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'
import { Elysia } from 'elysia'

import { createApp } from '../../app'
import type { AssistantBrowser } from '../assistant/browser'
import type { BrowserReadiness } from '../assistant/browser-readiness'
import type { AssistantSettingsService } from '../assistant/settings'
import { createPublisherRuntime } from '../publishers/runtime'
import { isLabsFeatureEnabled, labsFeatureDisabledError, requireLabsFeature } from './gate'

const baseURL = 'http://localhost:3000'
const secret = 'labs-settings-test-secret-0123456789abcdef'

/** The sidecar credential a readiness answer must never carry back to Studio. */
const sidecarToken = 'sidecar-readiness-test-token-0123456789'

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
            body: JSON.stringify({ email, name, password: 'labs-settings-password-123' }),
        })
    )
    expect(response.status).toBe(200)
    return extractCookie(response)
}

async function readLabsPayload(response: Response) {
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).not.toContain(sidecarToken)
    return JSON.parse(text) as { browserReadiness: BrowserReadiness }
}

async function setupApp(
    database: DatabaseHandle,
    options: {
        readonly browserService?: { readonly origin: string; readonly token: string }
        readonly assistantBrowser?: AssistantBrowser
    } = {}
) {
    const access = createAccessStore(database)
    const auth = createAuth(database, {
        baseURL,
        secret,
        trustedOrigins: [baseURL],
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })
    const manualStore = createManualStore(database)
    const labsSettings = createInstallationLabsSettingsStore(database)
    const app = createApp({
        auth,
        database,
        access,
        publisher,
        labsSettings,
        browserService: options.browserService,
        accountOrigins: [baseURL],
        allowAdditionalSignups: true,
        ...(options.assistantBrowser === undefined
            ? {}
            : {
                  assistant: {
                      settings: {
                          current: () => undefined,
                      } as unknown as AssistantSettingsService,
                      people: {} as never,
                      directory: '/tmp/postdot-labs-test',
                      browser: options.assistantBrowser,
                      origin: baseURL,
                  },
              }),
    })
    const adminCookie = await signUp(app, 'admin@postdot.test', 'Labs Admin')
    const memberCookie = await signUp(app, 'member@postdot.test', 'Labs Member')
    const memberAccessResponse = await app.handle(
        new Request(`${baseURL}/api/access`, { headers: { cookie: memberCookie } })
    )
    const memberAccess = (await memberAccessResponse.json()) as {
        membership: { userId: string }
    }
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
    return { app, adminCookie, memberCookie, labsSettings, manualStore }
}

describe('Labs settings API, authorization, and gate helper', () => {
    test.each([
        { state: 'not_configured', status: 0, lastError: null, error: null },
        { state: 'connected', status: 400, lastError: null, error: null },
        {
            state: 'unreachable',
            status: 400,
            lastError: { code: 'invalid_response' },
            // A service that echoes the credential must not leak it through the payload.
            error: `Bearer ${sidecarToken} is not a validation response`,
        },
        {
            state: 'unreachable',
            status: 401,
            lastError: { code: 'token_rejected' },
            error: null,
        },
        {
            state: 'unreachable',
            status: 503,
            lastError: { code: 'http_error', httpStatus: 503 },
            error: null,
        },
    ])('reports browser readiness as $state (sidecar status $status)', async fixture => {
        const opened = await openTestDatabase()
        const sidecar =
            fixture.status === 0
                ? undefined
                : Bun.serve({
                      hostname: '127.0.0.1',
                      port: 0,
                      async fetch(request) {
                          if (
                              request.method !== 'POST' ||
                              new URL(request.url).pathname !== '/command' ||
                              request.headers.get('authorization') !== `Bearer ${sidecarToken}`
                          )
                              return new Response(null, { status: 404 })
                          return Response.json(
                              { error: fixture.error ?? 'Invalid browser session' },
                              { status: fixture.status }
                          )
                      },
                  })
        try {
            const { app, adminCookie } = await setupApp(opened.database, {
                browserService: sidecar && { origin: sidecar.url.origin, token: sidecarToken },
            })
            const payload = await readLabsPayload(
                await app.handle(
                    new Request(`${baseURL}/api/settings/labs`, {
                        headers: { cookie: adminCookie },
                    })
                )
            )
            expect(payload.browserReadiness).toMatchObject({
                state: fixture.state,
                lastError:
                    fixture.lastError === null
                        ? null
                        : { ...fixture.lastError, message: expect.any(String) },
                setupUrl: expect.stringContaining('#assistant-browser-sidecar-labs'),
            })
        } finally {
            await sidecar?.stop(true)
            await opened.close()
        }
    })

    test('reports a browser service that does not answer within the probe timeout', async () => {
        const opened = await openTestDatabase()
        // Accepts the request and never answers, so the probe's own two seconds decide.
        const sidecar = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: () => new Promise<Response>(() => {}),
        })
        try {
            const { app, adminCookie } = await setupApp(opened.database, {
                browserService: { origin: sidecar.url.origin, token: sidecarToken },
            })
            const payload = await readLabsPayload(
                await app.handle(
                    new Request(`${baseURL}/api/settings/labs`, {
                        headers: { cookie: adminCookie },
                    })
                )
            )
            expect(payload.browserReadiness).toMatchObject({
                state: 'unreachable',
                lastError: { code: 'timeout' },
            })
        } finally {
            await sidecar.stop(true)
            await opened.close()
        }
    }, 15_000)

    test('reports a browser service that refuses the connection', async () => {
        const opened = await openTestDatabase()
        const sidecar = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: () => new Response(null),
        })
        const origin = sidecar.url.origin
        await sidecar.stop(true)
        try {
            const { app, adminCookie } = await setupApp(opened.database, {
                browserService: { origin, token: sidecarToken },
            })
            const payload = await readLabsPayload(
                await app.handle(
                    new Request(`${baseURL}/api/settings/labs`, {
                        headers: { cookie: adminCookie },
                    })
                )
            )
            expect(payload.browserReadiness).toMatchObject({
                state: 'unreachable',
                lastError: { code: 'connection_failed' },
            })
        } finally {
            await opened.close()
        }
    })

    test('only installation admins read and toggle Labs switches, and Studio access reflects enabled features', async () => {
        const opened = await openTestDatabase()
        try {
            const { app, adminCookie, memberCookie } = await setupApp(opened.database)

            // Unauthenticated requests are rejected.
            const unauth = await app.handle(new Request(`${baseURL}/api/settings/labs`))
            expect(unauth.status).toBe(401)

            // Non-admin members cannot read or change Labs settings.
            const memberGet = await app.handle(
                new Request(`${baseURL}/api/settings/labs`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(memberGet.status).toBe(403)

            const memberPut = await app.handle(
                new Request(`${baseURL}/api/settings/labs`, {
                    method: 'PUT',
                    headers: {
                        'content-type': 'application/json',
                        cookie: memberCookie,
                        origin: baseURL,
                    },
                    body: JSON.stringify({
                        features: [{ id: 'assistant-web-search', enabled: true }],
                    }),
                })
            )
            expect(memberPut.status).toBe(403)

            // Admin reads initial state: all experimental features ship off by default.
            const initialGet = await app.handle(
                new Request(`${baseURL}/api/settings/labs`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(initialGet.status).toBe(200)
            const initialBody = (await initialGet.json()) as {
                features: { id: string; enabled: boolean; status: string; scope: string }[]
            }
            expect(initialBody.features).toContainEqual(
                expect.objectContaining({ id: 'shared-assistant-conversations', enabled: false })
            )
            expect(initialBody.features.every(feature => feature.enabled === false)).toBe(true)
            expect(initialBody.features[0]).toMatchObject({
                id: 'assistant-web-search',
                status: 'experimental',
                scope: 'installation',
            })

            // Non-admin Studio access sees no enabled Labs features yet.
            const memberAccessBefore = (await (
                await app.handle(
                    new Request(`${baseURL}/api/access`, { headers: { cookie: memberCookie } })
                )
            ).json()) as { enabledLabsFeatures: string[] }
            expect(memberAccessBefore.enabledLabsFeatures).toEqual([])

            // Admin enables one feature at runtime.
            const enableResponse = await app.handle(
                new Request(`${baseURL}/api/settings/labs`, {
                    method: 'PUT',
                    headers: {
                        'content-type': 'application/json',
                        cookie: adminCookie,
                        origin: baseURL,
                    },
                    body: JSON.stringify({
                        features: [{ id: 'assistant-web-search', enabled: true }],
                    }),
                })
            )
            expect(enableResponse.status).toBe(200)
            const enabledBody = (await enableResponse.json()) as {
                features: { id: string; enabled: boolean; updatedAt: number | null }[]
            }
            expect(
                enabledBody.features.find(feature => feature.id === 'assistant-web-search')
            ).toMatchObject({ enabled: true })
            expect(
                enabledBody.features.find(
                    feature => feature.id === 'shared-assistant-conversations'
                )
            ).toMatchObject({ enabled: false, updatedAt: null })

            // Non-admin Studio access immediately reflects the enabled feature so UI can show/hide gated surfaces.
            const memberAccessAfter = (await (
                await app.handle(
                    new Request(`${baseURL}/api/access`, { headers: { cookie: memberCookie } })
                )
            ).json()) as { enabledLabsFeatures: string[] }
            expect(memberAccessAfter.enabledLabsFeatures).toEqual(['assistant-web-search'])

            // Unknown feature ids are rejected cleanly.
            const unknownResponse = await app.handle(
                new Request(`${baseURL}/api/settings/labs`, {
                    method: 'PUT',
                    headers: {
                        'content-type': 'application/json',
                        cookie: adminCookie,
                        origin: baseURL,
                    },
                    body: JSON.stringify({
                        features: [{ id: 'does-not-exist', enabled: true }],
                    }),
                })
            )
            expect(unknownResponse.status).toBe(422)
            const unknownBody = (await unknownResponse.json()) as {
                error: { code: string }
            }
            expect(unknownBody.error.code).toBe('unknown_labs_feature')
        } finally {
            await opened.close()
        }
    })

    test('gate helper blocks a gated API route when off and allows it when toggled on', async () => {
        const opened = await openTestDatabase()
        try {
            const { labsSettings } = await setupApp(opened.database)

            expect(await isLabsFeatureEnabled(labsSettings, 'assistant-web-search')).toBe(false)
            expect(await requireLabsFeature(labsSettings, 'assistant-web-search')).toEqual(
                labsFeatureDisabledError('assistant-web-search')
            )

            const gatedRouteApp = new Elysia().get('/api/labs-demo', async ({ status }) => {
                const blocked = await requireLabsFeature(labsSettings, 'assistant-web-search')
                if (blocked !== null) return status(403, blocked)
                return { ok: true }
            })

            const offResponse = await gatedRouteApp.handle(new Request(`${baseURL}/api/labs-demo`))
            expect(offResponse.status).toBe(403)
            expect(await offResponse.json()).toEqual({
                error: {
                    code: 'labs_feature_disabled',
                    message:
                        'The experimental feature "assistant-web-search" is turned off. An installation administrator can turn it on in Settings > General > Labs.',
                    featureId: 'assistant-web-search',
                },
            })

            await labsSettings.write([{ id: 'assistant-web-search', enabled: true }])
            expect(await isLabsFeatureEnabled(labsSettings, 'assistant-web-search')).toBe(true)

            const onResponse = await gatedRouteApp.handle(new Request(`${baseURL}/api/labs-demo`))
            expect(onResponse.status).toBe(200)
            expect(await onResponse.json()).toEqual({ ok: true })
        } finally {
            await opened.close()
        }
    })

    test('a person can drive the browser panel before any model is configured', async () => {
        const opened = await openTestDatabase()
        // The readiness probe answers connected; no model settings are saved.
        const sidecar = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            async fetch(request) {
                if (
                    request.method !== 'POST' ||
                    new URL(request.url).pathname !== '/command' ||
                    request.headers.get('authorization') !== `Bearer ${sidecarToken}`
                )
                    return new Response(null, { status: 404 })
                return Response.json({ error: 'Invalid browser session' }, { status: 400 })
            },
        })
        const browserCalls: string[] = []
        const assistantBrowser = (async (
            _projectId: string,
            _profile: string,
            _actor: string,
            action: string
        ) => {
            browserCalls.push(action)
            return { title: 'Fixture page', url: 'about:blank' }
        }) as AssistantBrowser
        try {
            const { app, adminCookie, labsSettings } = await setupApp(opened.database, {
                browserService: { origin: sidecar.url.origin, token: sidecarToken },
                assistantBrowser,
            })
            await labsSettings.write([{ id: 'assistant-browser', enabled: true }])
            const created = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    method: 'POST',
                    headers: {
                        cookie: adminCookie,
                        'content-type': 'application/json',
                        origin: baseURL,
                    },
                    body: JSON.stringify({ name: 'Panel project', timeZone: 'UTC' }),
                })
            )
            expect(created.status).toBe(201)
            const { project } = (await created.json()) as { project: { id: string } }

            const status = await app.handle(
                new Request(`${baseURL}/api/assistant`, { headers: { cookie: adminCookie } })
            )
            expect(status.status).toBe(200)
            const statusBody = (await status.json()) as { browserEnabled?: boolean }
            expect(statusBody.browserEnabled).toBe(true)

            const command = await app.handle(
                new Request(`${baseURL}/api/assistant/browser`, {
                    method: 'POST',
                    headers: {
                        cookie: adminCookie,
                        'content-type': 'application/json',
                        origin: baseURL,
                    },
                    body: JSON.stringify({
                        profile: 'default',
                        projectId: project.id,
                        action: 'open',
                    }),
                })
            )
            expect(command.status).toBe(200)
            expect(browserCalls).toEqual(['open'])
        } finally {
            await sidecar.stop(true)
            await opened.close()
        }
    })
})
