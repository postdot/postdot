import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    createInstallationProblemsStore,
    createInstallationSecuritySettingsStore,
    createManualStore,
    createWebhookSecretCipher,
    createWebhookStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { mastodonChannelProfile } from '@postdot/mastodon'
import { createLocalMediaStore } from '@postdot/media'

import { createPublisherRuntime } from '../publishers/runtime'
import { createDiagnosticsChecksService } from './checks'
import { createDiagnosticsReportService } from './report'

const openDatabases: DatabaseHandle[] = []
const tempDirs: string[] = []

async function createTestDb(): Promise<DatabaseHandle> {
    const opened = await openTestDatabase()
    openDatabases.push(opened.database)
    return opened.database
}

function createTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-diag-report-'))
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

describe('createDiagnosticsReportService', () => {
    test('builds a clean plain-text report without leaking secrets, emails, URLs, project names, or IDs', async () => {
        const database = await createTestDb()
        const mediaDir = createTempDir()
        const mediaStore = createLocalMediaStore({
            rootDirectory: mediaDir,
            storeId: 'local-report-test',
            maxObjectBytes: 1024 * 1024,
        })

        const fixedNow = Date.UTC(2026, 10, 19, 14, 30, 0)
        const manual = createManualStore(database)
        const workspaceId = await seedTestWorkspace(database)
        const project = await manual.createProject({
            workspaceId,
            name: 'Acme Secret Launch 2026',
            subjectId: 'owner-secret-user',
            displayName: 'Alice Secret',
        })
        const channel = await manual.createChannel({
            projectId: project.project.id,
            subjectId: 'owner-secret-user',
            name: 'Private Mastodon Channel',
            profile: mastodonChannelProfile,
        })
        if (channel === null) throw new Error('Expected channel')

        const post = await manual.createPost({
            projectId: project.project.id,
            subjectId: 'owner-secret-user',
            title: 'Confidential Q4 Product Launch',
            sourceContent: {
                body: {
                    text: 'Top secret unreleased roadmap details.',
                    format: 'plain_text',
                },
                media: [],
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: {
                        text: 'Top secret unreleased roadmap details.',
                        media: [],
                        visibility: 'public',
                    },
                },
            ],
        })
        if (post === null || post.publications.length === 0) throw new Error('Expected post')
        const publication = post.publications[0]!

        const publisher = createPublisherRuntime(database, {
            apiOrigin: 'http://127.0.0.1:3000',
            webOrigin: 'http://127.0.0.1:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(4),
            publisherEncryptionKeyId: 'test',
            linkedin: {
                clientId: 'linkedin-prod-client-id',
                clientSecret: 'linkedin-super-secret-777',
            },
            x: {
                clientId: 'x-prod-client-id',
                clientSecret: 'x-super-secret-666',
            },
        })
        const cred = await publisher.credentialStore.createPublisherCredential({
            projectId: project.project.id,
            connectedByActorId: project.actor.id,
            providerId: 'mastodon',
            externalAccountId: 'acct_secret_99',
            accessToken: 'mastodon-access-token-secret',
        })
        if (cred.kind !== 'created') throw new Error('Expected credential')
        const conn = await publisher.publisherStore.createPublisherConnection({
            projectId: project.project.id,
            channelId: channel.id,
            subjectId: 'owner-secret-user',
            kind: 'mastodon',
            credentialId: cred.credential.id,
            endpointUrl: 'https://internal-mastodon.acme.example',
        })
        if (conn.kind !== 'created') throw new Error('Expected connection')

        const webhooks = createWebhookStore(database, {
            cipher: createWebhookSecretCipher({
                keyId: 'webhook-v1',
                key: new Uint8Array(32).fill(7),
            }),
            now: () => fixedNow,
        })
        const createdWebhook = await webhooks.create({
            projectId: project.project.id,
            subjectId: 'owner-secret-user',
            url: 'https://hooks.acme.example/secret-receiver',
            events: ['publication.published'],
        })
        if (createdWebhook === null) throw new Error('Expected webhook')

        const securityStore = createInstallationSecuritySettingsStore(database, {
            now: () => fixedNow,
        })
        await securityStore.write({ requireTwoFactor: true })

        const problemsStore = createInstallationProblemsStore(database, {
            now: () => fixedNow - 60_000,
        })
        await problemsStore.record({
            source: 'publication',
            code: 'rate_limited',
            message: 'The provider rejected the request due to rate limiting.',
            projectId: project.project.id,
            subjectType: 'publication',
            subjectId: publication.id,
        })
        await problemsStore.record({
            source: 'webhook',
            code: 'webhook_paused',
            message: 'A webhook was paused after 3 days of delivery failures.',
            projectId: project.project.id,
            subjectType: 'webhook',
            subjectId: createdWebhook.subscription.id,
        })
        // Simulate a legacy or manually inserted unsafe row to verify defense-in-depth redaction.
        await database.sql
            .statement(
                `insert into installation_problems (id, occurred_at, source, code, message, project_id, subject_type, subject_id)
                 values (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                'prb_unsafe_row',
                fixedNow - 120_000,
                'email',
                'smtp_rejected',
                'Rejected mail for alice.secret@acme.example via https://smtp.acme.example',
                project.project.id,
                'email',
                'email-secret-id'
            )

        const checksService = createDiagnosticsChecksService({
            database,
            runtime: {
                recovery: { held: () => false },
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
                    host: 'smtp.acme.example',
                    port: 587,
                    secure: false,
                    from: 'alerts@acme.example',
                    username: 'smtp-acme-user',
                    password: 'smtp_secret_password_999',
                }),
            },
            telemetry: {
                enabled: true,
                endpointOrigin: 'https://collector.secret.internal:4318',
                protocol: 'http/protobuf',
                serviceName: 'postdot',
            },
            oidcSettings: {
                current: () => ({
                    issuerUrl: 'https://id.acme.example/realms/prod',
                    clientId: 'postdot-prod-client-id',
                    clientSecret: 'oidc_secret_value_888',
                    buttonLabel: 'Acme SSO',
                    allowAutoCreate: false,
                }),
                checkDiscovery: async () => {},
            },
            listConfiguredApplicationProviders: () =>
                publisher.listConfiguredApplicationProviders(),
            verifySmtp: async () => {},
            probePlatformHost: async () => {},
            readDiskSpace: async () => ({
                bavail: 12 * 1024 * 1024,
                bsize: 4096,
            }),
            now: () => fixedNow,
        })

        const reportService = createDiagnosticsReportService({
            database,
            checks: checksService,
            installationProblems: problemsStore,
            mediaDriver: 'local',
            emailSettings: {
                current: () => ({
                    host: 'smtp.acme.example',
                    port: 587,
                    secure: false,
                    from: 'alerts@acme.example',
                }),
            },
            telemetry: {
                enabled: true,
                endpointOrigin: 'https://collector.secret.internal:4318',
                protocol: 'http/protobuf',
                serviceName: 'postdot',
            },
            oidcSettings: {
                current: () => ({
                    issuerUrl: 'https://id.acme.example/realms/prod',
                    clientId: 'postdot-prod-client-id',
                    buttonLabel: 'Acme SSO',
                    allowAutoCreate: false,
                }),
            },
            listConfiguredApplicationProviders: () =>
                publisher.listConfiguredApplicationProviders(),
            readRelease: () => ({
                version: '0.10.0',
                revision: '0123456789abcdef0123456789abcdef01234567',
            }),
            readImageDigest: () =>
                'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
            now: () => fixedNow,
        })

        const report = await reportService.buildReport()

        expect(report.filename).toBe('postdot-diagnostics-2026-11-19.txt')
        expect(report.text).toContain('Postdot Diagnostics Report')
        expect(report.text).toContain('Generated at: 2026-11-19T14:30:00.000Z')
        expect(report.text).toContain('Version: 0.10.0')
        expect(report.text).toContain('Revision: 0123456789abcdef0123456789abcdef01234567')
        expect(report.text).toContain(
            'Image digest: sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789'
        )
        expect(report.text).toContain(`Database: ${database.sql.dialect}`)
        expect(report.text).toContain('Media storage: local')
        expect(report.text).toContain('E-mail: on')
        expect(report.text).toContain('Single sign-on: on')
        expect(report.text).toContain('OpenTelemetry export: on (http/protobuf)')
        expect(report.text).toContain('- [ok] telemetry: OpenTelemetry export is on as postdot')
        expect(report.text).not.toContain('collector.secret.internal')
        expect(report.text).toContain('Two-factor required: yes')
        expect(report.text).toContain('Platform applications: linkedin, x')
        expect(report.text).toContain(
            `- [ok] database: ${database.sql.dialect === 'postgres' ? 'PostgreSQL' : 'SQLite'} answered in`
        )
        expect(report.text).toContain('- [ok] media_storage:')
        expect(report.text).toContain('- [ok] platform:linkedin:')
        expect(report.text).toContain('- [ok] platform:mastodon:')
        expect(report.text).toContain('- [ok] platform:x:')
        expect(report.text).toContain('Projects: 1')
        expect(report.text).toContain('Channels: 1')
        expect(report.text).toContain('Publications: 1 (draft: 1)')
        expect(report.text).toContain('Webhooks: 1 (active: 1)')
        expect(report.text).toContain('Recent problems (3)')
        expect(report.text).toContain(
            '[publication] rate_limited: The provider rejected the request due to rate limiting.'
        )
        expect(report.text).toContain(
            '[webhook] webhook_paused: A webhook was paused after 3 days of delivery failures.'
        )
        expect(report.text).toContain('[email] smtp_rejected: An e-mail could not be sent.')

        // Strict leak checks: no secrets, emails, private hostnames, URLs, project names, IDs, or content.
        const forbidden = [
            'Acme Secret Launch 2026',
            'Private Mastodon Channel',
            'Confidential Q4 Product Launch',
            'Top secret unreleased roadmap details',
            project.project.id,
            channel.id,
            publication.id,
            createdWebhook.subscription.id,
            createdWebhook.secret,
            'hooks.acme.example',
            'internal-mastodon.acme.example',
            'smtp.acme.example',
            'alerts@acme.example',
            'alice.secret@acme.example',
            'smtp-acme-user',
            'smtp_secret_password_999',
            'id.acme.example',
            'postdot-prod-client-id',
            'oidc_secret_value_888',
            'linkedin-prod-client-id',
            'linkedin-super-secret-777',
            'x-prod-client-id',
            'x-super-secret-666',
            'mastodon-access-token-secret',
            'email-secret-id',
            mediaDir,
            '—',
        ]
        for (const secret of forbidden) {
            expect(report.text).not.toContain(secret)
        }
    })

    test('renders empty counts and no-problems message on a fresh installation', async () => {
        const database = await createTestDb()
        const fixedNow = Date.UTC(2026, 10, 19, 15, 0, 0)
        const problemsStore = createInstallationProblemsStore(database, { now: () => fixedNow })
        const checksService = createDiagnosticsChecksService({
            database,
            listConfiguredApplicationProviders: async () => [],
            now: () => fixedNow,
        })
        const reportService = createDiagnosticsReportService({
            database,
            checks: checksService,
            installationProblems: problemsStore,
            listConfiguredApplicationProviders: async () => [],
            readRelease: () => ({ version: null, revision: null }),
            readImageDigest: () => null,
            now: () => fixedNow,
        })

        const report = await reportService.buildReport()
        expect(report.text).toContain('Version: unversioned')
        expect(report.text).toContain('Revision: unknown')
        expect(report.text).toContain('Image digest: unknown')
        expect(report.text).toContain('E-mail: off')
        expect(report.text).toContain('Single sign-on: off')
        expect(report.text).toContain('OpenTelemetry export: off')
        expect(report.text).toContain('Two-factor required: no')
        expect(report.text).toContain('Platform applications: none')
        expect(report.text).toContain('Projects: 0')
        expect(report.text).toContain('Channels: 0')
        expect(report.text).toContain('Publications: 0')
        expect(report.text).toContain('Webhooks: 0')
        expect(report.text).toContain('Recent problems (0)')
        expect(report.text).toContain('None recorded in the last 14 days.')
    })
})
