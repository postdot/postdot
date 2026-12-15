import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createManualStore, type DatabaseHandle } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { mastodonChannelProfile } from '@postdot/mastodon'
import { createLocalMediaStore, type MediaStore } from '@postdot/media'
import { nostrChannelProfile } from '@postdot/nostr'

import { createPublisherRuntime } from '../publishers/runtime'
import { OidcSettingsError } from '../sign-in/oidc-settings'
import { createDiagnosticsChecksService, type PlatformHostTarget } from './checks'

const openDatabases: DatabaseHandle[] = []
const tempDirs: string[] = []

async function createTestDb(): Promise<DatabaseHandle> {
    const opened = await openTestDatabase()
    openDatabases.push(opened.database)
    return opened.database
}

function createTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-diag-checks-'))
    tempDirs.push(dir)
    return dir
}

afterEach(async () => {
    while (openDatabases.length > 0) {
        await closeTestDatabase(openDatabases.pop()!)
    }
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
})

function findCheck(
    checks: readonly {
        readonly id: string
        readonly status: string
        readonly summary: string
        readonly detail?: string
        readonly target?: string
    }[],
    id: string
) {
    const found = checks.find(check => check.id === id)
    if (!found) throw new Error(`Expected check ${id} in [${checks.map(c => c.id).join(', ')}]`)
    return found
}

describe('createDiagnosticsChecksService', () => {
    test('runs all checks and succeeds on a healthy SQLite and local media installation', async () => {
        const database = await createTestDb()
        const mediaDir = createTempDir()
        const mediaStore = createLocalMediaStore({
            rootDirectory: mediaDir,
            storeId: 'local-test',
            maxObjectBytes: 1024 * 1024,
        })

        const manual = createManualStore(database)
        const workspaceId = await seedTestWorkspace(database)
        const project = await manual.createProject({
            workspaceId,
            name: 'Secret Project Name',
            subjectId: 'owner',
            displayName: 'Owner',
        })
        const publisher = createPublisherRuntime(database, {
            apiOrigin: 'http://127.0.0.1:3000',
            webOrigin: 'http://127.0.0.1:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(1),
            publisherEncryptionKeyId: 'test',
            linkedin: {
                clientId: 'linkedin-client-id',
                clientSecret: 'linkedin-client-secret',
            },
        })

        // Connect 3 Mastodon channels across 2 distinct hosts (testing deduplication + custom port).
        const endpoints = [
            'https://mastodon.example.org',
            'https://social.example.net:8443',
            'https://mastodon.example.org',
        ]
        for (let index = 0; index < endpoints.length; index += 1) {
            const channel = await manual.createChannel({
                projectId: project.project.id,
                subjectId: 'owner',
                name: `Mastodon ${index + 1}`,
                profile: mastodonChannelProfile,
            })
            if (channel === null) throw new Error('Expected channel to be created')
            const cred = await publisher.credentialStore.createPublisherCredential({
                projectId: project.project.id,
                connectedByActorId: project.actor.id,
                providerId: 'mastodon',
                externalAccountId: `acct_${index + 1}`,
                accessToken: `token_${index + 1}`,
            })
            if (cred.kind !== 'created') throw new Error('Expected credential to be created')
            const conn = await publisher.publisherStore.createPublisherConnection({
                projectId: project.project.id,
                channelId: channel.id,
                subjectId: 'owner',
                kind: 'mastodon',
                credentialId: cred.credential.id,
                endpointUrl: endpoints[index]!,
            })
            if (conn.kind !== 'created') throw new Error('Expected connection to be created')
        }

        // A Nostr connection stores its relay set in one column, and a `ws:`
        // relay without an explicit port listens on 80, not on 443: the probe
        // must not test a TLS port a plain socket never opens.
        const nostrChannel = await manual.createChannel({
            projectId: project.project.id,
            subjectId: 'owner',
            name: 'Nostr',
            profile: nostrChannelProfile,
        })
        if (nostrChannel === null) throw new Error('Expected a Nostr channel')
        const nostrCredential = await publisher.credentialStore.createPublisherCredential({
            projectId: project.project.id,
            connectedByActorId: project.actor.id,
            providerId: 'nostr',
            externalAccountId: `npub1${'q'.repeat(58)}`,
            externalAccountName: 'Postdot test identity',
            accessToken: '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c',
        })
        if (nostrCredential.kind !== 'created') throw new Error('Expected a Nostr credential')
        const nostrConnection = await publisher.publisherStore.createPublisherConnection({
            projectId: project.project.id,
            channelId: nostrChannel.id,
            subjectId: 'owner',
            kind: 'nostr',
            credentialId: nostrCredential.credential.id,
            endpointUrl: 'ws://relay.localhost',
        })
        if (nostrConnection.kind !== 'created') throw new Error('Expected a Nostr connection')

        const probedTargets: PlatformHostTarget[] = []
        let smtpVerifiedCount = 0
        const oidcCheckedIssuers: string[] = []

        const service = createDiagnosticsChecksService({
            database,
            runtime: {
                recovery: { held: () => false },
                topology: () => ({
                    engine: 'sqlite',
                    media: 'local',
                    instances: 'single',
                    role: 'leader',
                }),
                scheduler: { state: 'running' },
                mediaMaintenance: { state: 'started' },
                notifications: { state: 'running' },
            },
            mediaStore,
            mediaDriver: 'local',
            diskPaths: {
                sqliteFileName: join(mediaDir, 'postdot.sqlite'),
                localMediaDirectory: mediaDir,
            },
            emailSettings: {
                current: () => ({
                    host: 'smtp.secret.internal',
                    port: 587,
                    secure: false,
                    from: 'ops@secret.internal',
                    username: 'smtp-user',
                    password: 'super-secret-password',
                }),
            },
            oidcSettings: {
                current: () => ({
                    issuerUrl: 'https://sso.secret.internal',
                    clientId: 'postdot-client',
                    buttonLabel: 'Sign in with SSO',
                    allowAutoCreate: false,
                }),
                checkDiscovery: async issuerUrl => {
                    oidcCheckedIssuers.push(issuerUrl)
                },
            },
            listConfiguredApplicationProviders: () =>
                publisher.listConfiguredApplicationProviders(),
            verifySmtp: async () => {
                smtpVerifiedCount += 1
            },
            probePlatformHost: async target => {
                probedTargets.push(target)
            },
            readDiskSpace: async () => ({
                bavail: 10 * 1024 * 1024,
                bsize: 4096,
            }),
            createProbeId: () => 'fixed-probe',
        })

        const result = await service.runChecks()
        expect(typeof result.checkedAt).toBe('number')

        expect(findCheck(result.checks, 'database').status).toBe('ok')
        expect(findCheck(result.checks, 'runtimes').status).toBe('ok')
        expect(findCheck(result.checks, 'recovery_hold').status).toBe('ok')
        expect(findCheck(result.checks, 'media_storage').status).toBe('ok')
        expect(await mediaStore.stat('diagnostics/probe-fixed-probe.txt')).toBeNull()

        expect(findCheck(result.checks, 'email').status).toBe('ok')
        expect(smtpVerifiedCount).toBe(1)

        expect(findCheck(result.checks, 'single_sign_on').status).toBe('ok')
        expect(oidcCheckedIssuers).toEqual(['https://sso.secret.internal'])

        expect(findCheck(result.checks, 'platform:linkedin').status).toBe('ok')
        expect(findCheck(result.checks, 'platform:mastodon').status).toBe('ok')
        expect(findCheck(result.checks, 'platform:mastodon').summary).toContain('2 Mastodon')
        expect(probedTargets).toEqual([
            { host: 'api.linkedin.com', port: 443 },
            { host: 'mastodon.example.org', port: 443 },
            { host: 'social.example.net', port: 8443 },
            { host: 'relay.localhost', port: 80 },
        ])
        expect(findCheck(result.checks, 'platform:nostr').status).toBe('ok')
        expect(findCheck(result.checks, 'platform:nostr').summary).toContain('1 Nostr')

        // The clock check runs only on PostgreSQL, which the PostgreSQL CI job uses for test databases.
        expect(findCheck(result.checks, 'clock').status).toBe(
            database.sql.dialect === 'postgres' ? 'ok' : 'skipped'
        )
        expect(findCheck(result.checks, 'disk_space').status).toBe('ok')

        // Ensure secrets and private hosts are not echoed in any check output.
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('super-secret-password')
        expect(serialized).not.toContain('linkedin-client-secret')
        expect(serialized).not.toContain('smtp.secret.internal')
        expect(serialized).not.toContain('sso.secret.internal')
        expect(serialized).not.toContain('mastodon.example.org')
        expect(serialized).not.toContain('—')
    })

    test('reports skipped checks when optional subsystems are not configured', async () => {
        const database = await createTestDb()
        const service = createDiagnosticsChecksService({
            database,
            listConfiguredApplicationProviders: async () => [],
        })

        const result = await service.runChecks()
        expect(findCheck(result.checks, 'database').status).toBe('ok')
        expect(findCheck(result.checks, 'runtimes').status).toBe('skipped')
        expect(findCheck(result.checks, 'recovery_hold').status).toBe('skipped')
        expect(findCheck(result.checks, 'media_storage').status).toBe('skipped')
        expect(findCheck(result.checks, 'email').status).toBe('skipped')
        expect(findCheck(result.checks, 'single_sign_on').status).toBe('skipped')
        expect(findCheck(result.checks, 'platforms').status).toBe('skipped')
        // The clock check runs only on PostgreSQL, which the PostgreSQL CI job uses for test databases.
        expect(findCheck(result.checks, 'clock').status).toBe(
            database.sql.dialect === 'postgres' ? 'ok' : 'skipped'
        )
        expect(findCheck(result.checks, 'disk_space').status).toBe('skipped')
        expect(findCheck(result.checks, 'telemetry').status).toBe('skipped')
    })

    test('shows where OpenTelemetry export goes, for administrators only', async () => {
        const database = await createTestDb()
        const service = createDiagnosticsChecksService({
            database,
            listConfiguredApplicationProviders: async () => [],
            telemetry: {
                enabled: true,
                endpointOrigin: 'http://collector:4318',
                protocol: 'http/json',
                serviceName: 'postdot-eu',
            },
        })

        const telemetry = findCheck((await service.runChecks()).checks, 'telemetry')
        expect(telemetry.status).toBe('ok')
        expect(telemetry.summary).toBe('OpenTelemetry export is on as postdot-eu (http/json).')
        expect(telemetry.target).toBe('http://collector:4318')
    })

    test('reports recovery hold warning, paused runtimes ok, and follower topology ok', async () => {
        const database = await createTestDb()
        const heldService = createDiagnosticsChecksService({
            database,
            runtime: {
                recovery: { held: () => true },
                scheduler: { state: 'idle' },
                mediaMaintenance: { state: 'idle' },
                notifications: { state: 'running' },
            },
            listConfiguredApplicationProviders: async () => [],
        })

        const heldResult = await heldService.runChecks()
        expect(findCheck(heldResult.checks, 'recovery_hold').status).toBe('warning')
        expect(findCheck(heldResult.checks, 'runtimes').status).toBe('ok')

        const followerService = createDiagnosticsChecksService({
            database,
            runtime: {
                topology: () => ({
                    engine: 'postgres',
                    media: 's3',
                    instances: 'multiple',
                    role: 'follower',
                }),
                scheduler: { state: 'idle' },
                mediaMaintenance: { state: 'idle' },
                notifications: { state: 'idle' },
            },
            listConfiguredApplicationProviders: async () => [],
        })

        const followerResult = await followerService.runChecks()
        expect(findCheck(followerResult.checks, 'runtimes').status).toBe('ok')

        const failedService = createDiagnosticsChecksService({
            database,
            runtime: {
                scheduler: { state: 'failed' },
                mediaMaintenance: { state: 'running' },
                notifications: { state: 'running' },
            },
            listConfiguredApplicationProviders: async () => [],
        })

        const failedResult = await failedService.runChecks()
        expect(findCheck(failedResult.checks, 'runtimes').status).toBe('failed')
    })

    test('reports a conversation close failure for a configured Assistant', async () => {
        const database = await createTestDb()
        const service = createDiagnosticsChecksService({
            database,
            assistantState: async () => ({
                configured: true,
                ready: false,
                reason: 'runtime_unavailable',
                host: 'local',
                lastError: 'close',
            }),
            listConfiguredApplicationProviders: async () => [],
        })
        const assistant = findCheck((await service.runChecks()).checks, 'assistant')
        expect(assistant.status).toBe('failed')
        expect(assistant.detail).toContain(
            'A conversation database failed to close. Restart this server to restore the Assistant.'
        )
    })

    test('reports media storage probe failures across write, verify, and delete steps', async () => {
        const database = await createTestDb()

        const corruptedStore: MediaStore = {
            storeId: 's3-test',
            maxObjectBytes: 1024,
            put: async key => ({ key, size: 26, lastModified: new Date() }),
            stat: async () => null,
            open: async key => ({
                metadata: { key, size: 3, lastModified: new Date() },
                range: null,
                stream: new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode('bad'))
                        controller.close()
                    },
                }),
            }),
            delete: async () => {},
        }

        const verifyFailResult = await createDiagnosticsChecksService({
            database,
            mediaStore: corruptedStore,
            mediaDriver: 's3',
            listConfiguredApplicationProviders: async () => [],
        }).runChecks()
        const verifyCheck = findCheck(verifyFailResult.checks, 'media_storage')
        expect(verifyCheck.status).toBe('failed')
        expect(verifyCheck.summary).toContain('S3 media storage')
        expect(verifyCheck.detail).toBe('Step: verify')

        const deleteFailStore: MediaStore = {
            ...corruptedStore,
            open: async key => ({
                metadata: { key, size: 26, lastModified: new Date() },
                range: null,
                stream: new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode('postdot-diagnostics-probe\n'))
                        controller.close()
                    },
                }),
            }),
            delete: async () => {
                throw new Error('AccessDenied')
            },
        }

        const deleteFailResult = await createDiagnosticsChecksService({
            database,
            mediaStore: deleteFailStore,
            mediaDriver: 's3',
            listConfiguredApplicationProviders: async () => [],
        }).runChecks()
        const deleteCheck = findCheck(deleteFailResult.checks, 'media_storage')
        expect(deleteCheck.status).toBe('failed')
        expect(deleteCheck.detail).toBe('Step: delete')
    })

    test('maps SMTP, OIDC, platform, and low disk space failures cleanly', async () => {
        const database = await createTestDb()
        const service = createDiagnosticsChecksService({
            database,
            mediaDriver: 'local',
            diskPaths: {
                localMediaDirectory: '/tmp/postdot-fake-media',
            },
            emailSettings: {
                current: () => ({
                    host: 'smtp.example.org',
                    port: 587,
                    secure: false,
                    from: 'ops@example.org',
                    username: 'user',
                    password: 'secret',
                }),
            },
            oidcSettings: {
                current: () => ({
                    issuerUrl: 'https://id.example.org',
                    clientId: 'client',
                    buttonLabel: 'SSO',
                    allowAutoCreate: false,
                }),
                checkDiscovery: async () => {
                    throw new OidcSettingsError(
                        'discovery_failed',
                        'The provider answered HTTP 503 for its OpenID configuration'
                    )
                },
            },
            listConfiguredApplicationProviders: async () => ['bluesky'],
            verifySmtp: async () => {
                const error = new Error('Invalid login') as Error & { code: string }
                error.code = 'EAUTH'
                throw error
            },
            probePlatformHost: async target => {
                if (target.host === 'bsky.social') {
                    throw new Error('TLS failure')
                }
            },
            readDiskSpace: async () => ({
                bavail: 100 * 1024,
                bsize: 4096, // 400 MiB < 1 GiB
            }),
        })

        const result = await service.runChecks()
        const email = findCheck(result.checks, 'email')
        expect(email.status).toBe('failed')
        expect(email.detail).toBe('Step: authentication')

        const sso = findCheck(result.checks, 'single_sign_on')
        expect(sso.status).toBe('failed')
        expect(sso.detail).toBe('Code: oidc_discovery_http_error')

        const bluesky = findCheck(result.checks, 'platform:bluesky')
        expect(bluesky.status).toBe('failed')
        expect(bluesky.detail).toBe('bsky.social')

        const disk = findCheck(result.checks, 'disk_space')
        expect(disk.status).toBe('warning')
        expect(disk.summary).toContain('400 MiB')
        expect(disk.detail).not.toContain('/tmp/postdot-fake-media')
    })

    test('evaluates clock skew on PostgreSQL for ok, warning, and failed thresholds', async () => {
        const fixedNow = 1_700_000_000_000

        const makeFakePostgres = (dbNowMs: number): DatabaseHandle =>
            ({
                sql: {
                    dialect: 'postgres',
                    statement: (query: string) => ({
                        get: async () => {
                            if (query.includes('extract(epoch')) {
                                return { now_ms: String(dbNowMs) }
                            }
                            return { ok: 1 }
                        },
                        all: async () => [],
                        run: async () => ({ changes: 0 }),
                    }),
                    transaction: async <T>(fn: () => Promise<T>) => fn(),
                },
            }) as unknown as DatabaseHandle

        const okResult = await createDiagnosticsChecksService({
            database: makeFakePostgres(fixedNow + 120),
            now: () => fixedNow,
            listConfiguredApplicationProviders: async () => [],
        }).runChecks()
        expect(findCheck(okResult.checks, 'clock').status).toBe('ok')

        const warnResult = await createDiagnosticsChecksService({
            database: makeFakePostgres(fixedNow + 12_000),
            now: () => fixedNow,
            listConfiguredApplicationProviders: async () => [],
        }).runChecks()
        expect(findCheck(warnResult.checks, 'clock').status).toBe('warning')

        const failResult = await createDiagnosticsChecksService({
            database: makeFakePostgres(fixedNow + 90_000),
            now: () => fixedNow,
            listConfiguredApplicationProviders: async () => [],
        }).runChecks()
        expect(findCheck(failResult.checks, 'clock').status).toBe('failed')
    })

    test('enforces per-check timeouts so stalled external probes do not block the run', async () => {
        const database = await createTestDb()
        const neverSettles = () => new Promise<void>(() => {})
        const startedAt = Date.now()

        const service = createDiagnosticsChecksService({
            database,
            emailSettings: {
                current: () => ({
                    host: 'smtp.example.org',
                    port: 587,
                    secure: false,
                    from: 'ops@example.org',
                }),
            },
            oidcSettings: {
                current: () => ({
                    issuerUrl: 'https://id.example.org',
                    clientId: 'client',
                    buttonLabel: 'SSO',
                    allowAutoCreate: false,
                }),
                checkDiscovery: neverSettles,
            },
            listConfiguredApplicationProviders: async () => ['x'],
            verifySmtp: neverSettles,
            probePlatformHost: neverSettles,
            timeouts: {
                totalMs: 500,
                emailMs: 60,
                ssoMs: 60,
                platformHostMs: 60,
            },
        })

        const result = await service.runChecks()
        const elapsedMs = Date.now() - startedAt

        expect(elapsedMs).toBeLessThan(400)
        expect(findCheck(result.checks, 'email').status).toBe('failed')
        expect(findCheck(result.checks, 'email').detail).toBe('Step: timeout')
        expect(findCheck(result.checks, 'single_sign_on').status).toBe('failed')
        expect(findCheck(result.checks, 'platform:x').status).toBe('failed')
        expect(findCheck(result.checks, 'platform:x').summary).toContain('timeout')
    })
})

describe('free disk space on a folder not created yet', () => {
    test('measures the nearest existing parent instead of failing', async () => {
        const { statfsNearestExisting } = await import('./checks')
        const stats = await statfsNearestExisting(
            `${tmpdir()}/postdot-missing-${crypto.randomUUID()}/media/originals`
        )
        expect(Number(stats.bavail)).toBeGreaterThan(0)
    })
})
