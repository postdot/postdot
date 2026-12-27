import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createInstallationSecuritySettingsStore,
    createNotificationStore,
} from '@postdot/db'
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

describe('assistant two-factor setup enforcement', () => {
    it('blocks assistant and composer-assist routes when mandatory 2FA setup is pending', async () => {
        const opened = await openTestDatabase()
        try {
            const publisher = createPublisherRuntime(opened.database, {
                apiOrigin: baseURL,
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: new Uint8Array(32).fill(7),
                publisherEncryptionKeyId: 'test-v1',
            })
            const access = createAccessStore(opened.database, { now: () => now })
            const securitySettings = createInstallationSecuritySettingsStore(opened.database, {
                now: () => now,
            })
            const auth = createAuth(opened.database, {
                baseURL,
                secret,
                access,
                allowAdditionalSignups: true,
            })
            const app = createApp({
                auth,
                access,
                securitySettings,
                database: opened.database,
                publisher,
                manualStore: { now: () => now },
                notifications: createNotificationStore(opened.database, { now: () => now + 1_000 }),
            })

            await signUp(app, 'admin@postdot.local')
            const member = await signUp(app, 'member@postdot.local')

            // Require two-factor authentication for all members.
            await securitySettings.write({ requireTwoFactor: true })

            // Verify baseline: normal API route blocks member with 403 two_factor_setup_required.
            const projectsRes = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    headers: { cookie: member.cookie },
                })
            )
            expect(projectsRes.status).toBe(403)

            // Assistant root, conversations, and composer-assist must also enforce the same 403 gate.
            const assistantRes = await app.handle(
                new Request(`${baseURL}/api/assistant`, {
                    headers: { cookie: member.cookie },
                })
            )
            expect(assistantRes.status).toBe(403)

            const conversationsRes = await app.handle(
                new Request(`${baseURL}/api/assistant/conversations`, {
                    headers: { cookie: member.cookie },
                })
            )
            expect(conversationsRes.status).toBe(403)

            const composerStatusRes = await app.handle(
                new Request(`${baseURL}/api/assistant/composer-assist/status`, {
                    headers: { cookie: member.cookie },
                })
            )
            expect(composerStatusRes.status).toBe(403)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
