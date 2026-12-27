import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

type App = ReturnType<typeof createApp>

async function signUp(app: App, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: email.split('@')[0],
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: { id: string } }
    return {
        userId: body.user.id,
        cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? '',
    }
}

describe('disabled member token rejection', () => {
    it('rejects a disabled member API key on every API and MCP route', async () => {
        const opened = await openTestDatabase()
        try {
            const publisher = createPublisherRuntime(opened.database, {
                apiOrigin: baseURL,
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: new Uint8Array(32).fill(7),
                publisherEncryptionKeyId: 'test-v1',
            })
            const access = createAccessStore(opened.database, { now: () => now })
            const auth = createAuth(opened.database, {
                baseURL,
                secret,
                access,
                allowAdditionalSignups: true,
            })
            const app = createApp({
                auth,
                access,
                database: opened.database,
                publisher,
                manualStore: { now: () => now },
                notifications: createNotificationStore(opened.database, { now: () => now + 1_000 }),
            })

            const admin = await signUp(app, 'admin@postdot.local')
            const member = await signUp(app, 'member@postdot.local')

            // Member creates an API key while enabled.
            const keyRes = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: {
                        cookie: member.cookie,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ name: 'Member key' }),
                })
            )
            expect(keyRes.status).toBe(201)
            const { token } = (await keyRes.json()) as { token: string }

            // Baseline: key works before disablement.
            const beforeRes = await app.handle(
                new Request(`${baseURL}/api/access`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(beforeRes.status).toBe(200)

            // Admin disables the member.
            const disableRes = await app.handle(
                new Request(`${baseURL}/api/access/members/${member.userId}`, {
                    method: 'PATCH',
                    headers: {
                        cookie: admin.cookie,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ state: 'disabled' }),
                })
            )
            expect(disableRes.status).toBe(200)

            // Disabled member's API key must be rejected with 401 on non-project routes and MCP.
            const afterAccess = await app.handle(
                new Request(`${baseURL}/api/access`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(afterAccess.status).toBe(401)

            const afterNotifications = await app.handle(
                new Request(`${baseURL}/api/notifications`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(afterNotifications.status).toBe(401)

            const afterKeys = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(afterKeys.status).toBe(401)

            const afterMcp = await app.handle(
                new Request(`${baseURL}/mcp`, {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${token}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: {} }),
                })
            )
            expect(afterMcp.status).toBe(401)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
