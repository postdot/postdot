import { describe, expect, it } from 'bun:test'

import {
    closeDatabase,
    createDatabase,
    createInstallationOidcSettingsStore,
    createInstallationProblemsStore,
    createSecretCipher,
    runMigrations,
    type InstallationProblemsStore,
} from '@postdot/db'

import { createOidcSettingsService } from '../sign-in/oidc-settings'
import {
    createSafeProblemRecorder,
    describeOidcDiscoveryProblem,
    describeSmtpProblem,
} from './problem-recorder'

describe('safe problem recorder', () => {
    it('maps SMTP errors to safe plain sentences without leaking addresses or credentials', () => {
        const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:587'), {
            code: 'ECONNREFUSED',
        })
        expect(describeSmtpProblem(refused)).toEqual({
            reason: 'refused',
            message: 'The SMTP server refused the connection.',
        })

        const authFailed = Object.assign(
            new Error('Invalid login: 535 user alice@example.com password=secret'),
            {
                code: 'EAUTH',
                responseCode: 535,
                response: '535 5.7.8 Authentication failed for alice@example.com',
            }
        )
        const described = describeSmtpProblem(authFailed)
        expect(described).toEqual({
            reason: 'authentication',
            message: 'The SMTP server rejected the credentials.',
        })
        expect(described.message).not.toContain('alice@example.com')
        expect(described.message).not.toContain('secret')
    })

    it('never throws or breaks the caller when recording fails', async () => {
        const attempts = Promise.withResolvers<void>()
        let recorded = 0
        const failingStore: InstallationProblemsStore = {
            record: async () => {
                recorded += 1
                if (recorded === 3) attempts.resolve()
                throw new Error('database is locked')
            },
            list: async () => ({ items: [], nextCursor: null }),
        }
        const recorder = createSafeProblemRecorder(failingStore)
        expect(() => {
            recorder.record({
                source: 'worker',
                code: 'worker_error',
                error: new Error('boom'),
            })
            recorder.recordEmailFailure({
                codePrefix: 'notification_email',
                error: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }),
            })
            recorder.recordOidcDiscoveryFailure(new Error('network error'))
        }).not.toThrow()
        await attempts.promise
    })

    it('records single sign-on discovery failures when verifying the active provider', async () => {
        const database = createDatabase(':memory:')
        try {
            await runMigrations(database)
            const problems = createInstallationProblemsStore(database)
            const recorded = Promise.withResolvers<void>()
            const recorder = createSafeProblemRecorder({
                ...problems,
                record: input => {
                    const write = problems.record(input)
                    void write.then(
                        () => recorded.resolve(),
                        error => recorded.reject(error)
                    )
                    return write
                },
            })
            const cipher = createSecretCipher({
                domain: 'postdot.installation-oidc',
                keyId: 'test',
                key: new Uint8Array(32).fill(7),
            })

            const oidc = await createOidcSettingsService({
                store: createInstallationOidcSettingsStore(database, cipher),
                authBaseURL: 'https://postdot.example.com',
                initial: {
                    issuerUrl: 'https://idp.example.com',
                    clientId: 'postdot-client',
                    buttonLabel: 'Sign in with SSO',
                    allowAutoCreate: false,
                },
                fetchDiscovery: async () => new Response('unavailable', { status: 503 }),
                onDiscoveryError: error => recorder.recordOidcDiscoveryFailure(error),
            })

            const ok = await oidc.verifyCurrent()
            expect(ok).toBe(false)
            await recorded.promise

            const listed = await problems.list()
            expect(listed.items).toHaveLength(1)
            expect(listed.items[0]?.source).toBe('sign_in')
            expect(listed.items[0]?.code).toBe('oidc_discovery_http_error')
            expect(listed.items[0]?.message).toBe(
                'The provider answered HTTP 503 for its OpenID configuration.'
            )
            expect(describeOidcDiscoveryProblem(new Error('unexpected')).code).toBe(
                'oidc_discovery_failed'
            )
        } finally {
            closeDatabase(database)
        }
    })
})
