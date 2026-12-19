import { describe, expect, it } from 'bun:test'

import type { DatabaseHandle } from '@postdot/db'
import {
    createManualStore,
    createPublisherCredentialCipher,
    createPublisherCredentialStore,
    createPublisherStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { createLinkedInTextPublisher, linkedinChannelProfile } from '@postdot/linkedin'

import { linkedInPublisherConnectionPolicy } from '../../providers/linkedin/connection-policy'
import { createLinkedInProviderAdapter } from '../../providers/linkedin/worker'
import { createBuiltInProviderRegistry } from './providers/registry'
import { createPublicationWorker } from './worker'

const now = 1_800_000_000_000
const encryptionKey = new Uint8Array(32).fill(11)
const retryDelayMs = 60_000

type ManualStore = ReturnType<typeof createManualStore>

interface Fixture {
    readonly database: DatabaseHandle
    readonly manualStore: ManualStore
    readonly projectId: string
    readonly channelId: string
}

async function seedFixture(): Promise<Fixture> {
    const database = (await openTestDatabase()).database
    const manualStore = createManualStore(database, { now: () => now })
    const credentialStore = createPublisherCredentialStore(database, {
        cipher: createPublisherCredentialCipher({ keyId: 'test-v1', key: encryptionKey }),
        now: () => now,
    })
    const publisherStore = createPublisherStore(database, {
        credentialRevoker: credentialStore,
        connectionPolicies: { linkedin: linkedInPublisherConnectionPolicy },
        now: () => now,
    })
    const project = await manualStore.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Marketing Worker Project',
        subjectId: 'user-1',
        displayName: 'Postdot Operator',
    })
    const channel = await manualStore.createChannel({
        projectId: project.project.id,
        subjectId: 'user-1',
        name: 'LinkedIn Member',
        profile: linkedinChannelProfile,
    })
    if (channel === null) throw new Error('The test channel was not created')
    const credential = await credentialStore.createPublisherCredential({
        projectId: project.project.id,
        connectedByActorId: project.actor.id,
        providerId: 'linkedin',
        externalAccountId: 'member-42',
        scopes: ['openid', 'profile', 'w_organization_social', 'rw_organization_admin'],
        accessToken: 'linkedin-access-token',
    })
    if (credential.kind !== 'created') throw new Error('The test credential was not created')
    const connection = await publisherStore.createPublisherConnection({
        projectId: project.project.id,
        channelId: channel.id,
        subjectId: 'user-1',
        kind: 'linkedin',
        credentialId: credential.credential.id,
        destination: { type: 'organization', id: '12345', name: 'Tala Web' },
    })
    if (connection.kind !== 'created') throw new Error('The test connection was not created')
    return { database, manualStore, projectId: project.project.id, channelId: channel.id }
}

function createTestWorker(fixture: Fixture, commentaries: string[]) {
    const credentialStore = createPublisherCredentialStore(fixture.database, {
        cipher: createPublisherCredentialCipher({ keyId: 'test-v1', key: encryptionKey }),
        now: () => now,
    })
    const publisherStore = createPublisherStore(fixture.database, {
        credentialRevoker: credentialStore,
        connectionPolicies: { linkedin: linkedInPublisherConnectionPolicy },
        now: () => now,
    })
    const responses = [
        new Response(JSON.stringify({ message: 'slow down' }), { status: 429 }),
        new Response(null, {
            status: 201,
            headers: { 'x-restli-id': 'urn:li:post:published' },
        }),
    ]
    const publisher = createLinkedInTextPublisher({
        baseUrl: 'https://linkedin.test',
        fetcher: async (_input, init) => {
            const body = typeof init?.body === 'string' ? init.body : ''
            commentaries.push((JSON.parse(body) as { commentary?: string }).commentary ?? '')
            const response = responses.shift()
            if (response === undefined) throw new Error('The test response queue is empty')
            return response
        },
    })
    let sequence = 0
    return createPublicationWorker({
        database: fixture.database,
        publisherStore,
        publisherCredentialStore: credentialStore,
        createClaimToken: () => `worker-claim-${++sequence}`,
        builtInProviderRegistry: createBuiltInProviderRegistry([
            createLinkedInProviderAdapter({ textPublisher: publisher }),
        ]),
        retryPolicy: {
            nextRunAt: ({ attempts, failedAt }) =>
                attempts === 1 ? failedAt + retryDelayMs : null,
        },
    })
}

async function createDraftPost(fixture: Fixture, text: string) {
    const created = await fixture.manualStore.createPost({
        projectId: fixture.projectId,
        subjectId: 'user-1',
        sourceContent: { body: { text, format: 'plain_text' }, media: [] },
        publications: [{ channelId: fixture.channelId, deliveryMode: 'automatic' }],
    })
    if (created === null || created.publications[0] === undefined) {
        throw new Error('The draft post was not created')
    }
    return created
}

async function draftRevision(fixture: Fixture, publicationId: string): Promise<number> {
    const editor = await fixture.manualStore.getPublicationEditorState(
        fixture.projectId,
        publicationId,
        'user-1'
    )
    if (editor === null) throw new Error('The publication editor state is unavailable')
    return editor.draft.revision
}

describe('publication worker link tracking', () => {
    it('freezes tracking at scheduling: a retry after disabling the mode resends the identical payload', async () => {
        const fixture = await seedFixture()
        try {
            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            const created = await fixture.manualStore.createPost({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                sourceContent: {
                    body: {
                        text: 'Launch https://example.test/launch',
                        format: 'plain_text',
                    },
                    media: [],
                },
                publications: [
                    {
                        channelId: fixture.channelId,
                        deliveryMode: 'automatic',
                        scheduledAt: now,
                    },
                ],
            })
            expect(created).not.toBeNull()

            const commentaries: string[] = []
            const worker = createTestWorker(fixture, commentaries)
            await worker.processDueEvents(now)
            expect(commentaries).toHaveLength(1)
            expect(commentaries[0]).toContain(
                'https://example.test/launch?utm_source=linkedin&utm_medium=social'
            )

            // Turning the mode off after approval must not rewrite the
            // already-approved payload on retry.
            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: false,
            })
            await worker.processDueEvents(now + retryDelayMs)
            expect(commentaries).toHaveLength(2)
            expect(commentaries[1]).toBe(commentaries[0])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('freezes the campaign at approval request: renames and toggles after approval cannot drift the payload', async () => {
        const fixture = await seedFixture()
        try {
            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            const created = await createDraftPost(
                fixture,
                'Approval https://example.test/approved'
            )
            const publicationId = created.publications[0]!.id
            const campaign = await fixture.manualStore.createCampaign({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                name: 'Spring launch',
            })
            if (campaign.kind !== 'written') throw new Error('The campaign was not created')
            await fixture.manualStore.setPostMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                postId: created.post.id,
                campaignId: campaign.campaign.id,
                utmOptOut: false,
            })
            const revision = await draftRevision(fixture, publicationId)
            await fixture.manualStore.promotePublicationDraft({
                projectId: fixture.projectId,
                publicationId,
                subjectId: 'user-1',
                expectedRevision: revision,
                approvalRequest: { id: 'approval-1', proposedScheduledAt: now + 3_600_000 },
            })

            // Renaming after the approval request must not leak into the
            // payload the approver is about to approve.
            await fixture.manualStore.updateCampaign({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                campaignId: campaign.campaign.id,
                name: 'Renamed campaign',
            })
            await fixture.manualStore.promotePublicationDraft({
                projectId: fixture.projectId,
                publicationId,
                subjectId: 'user-1',
                expectedRevision: revision,
                approvalRequestId: 'approval-1',
                scheduledAt: now,
            })

            const commentaries: string[] = []
            const worker = createTestWorker(fixture, commentaries)
            await worker.processDueEvents(now)
            expect(commentaries).toHaveLength(1)
            expect(commentaries[0]).toContain('utm_campaign=Spring+launch')
            expect(commentaries[0]).not.toContain('Renamed')

            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: false,
            })
            await worker.processDueEvents(now + retryDelayMs)
            expect(commentaries).toHaveLength(2)
            expect(commentaries[1]).toBe(commentaries[0])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('sends no tracking when the mode is off at pin time, even if it is enabled before the retry', async () => {
        const fixture = await seedFixture()
        try {
            const created = await fixture.manualStore.createPost({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                sourceContent: {
                    body: {
                        text: 'Quiet https://example.test/quiet',
                        format: 'plain_text',
                    },
                    media: [],
                },
                publications: [
                    {
                        channelId: fixture.channelId,
                        deliveryMode: 'automatic',
                        scheduledAt: now,
                    },
                ],
            })
            expect(created).not.toBeNull()

            const commentaries: string[] = []
            const worker = createTestWorker(fixture, commentaries)
            await worker.processDueEvents(now)
            expect(commentaries).toHaveLength(1)
            expect(commentaries[0]).toBe('Quiet https://example.test/quiet')

            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            await worker.processDueEvents(now + retryDelayMs)
            expect(commentaries).toHaveLength(2)
            expect(commentaries[1]).toBe(commentaries[0])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('honours the opt-out frozen at scheduling on every retry', async () => {
        const fixture = await seedFixture()
        try {
            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            const created = await createDraftPost(
                fixture,
                'Opted out https://example.test/optout'
            )
            const publicationId = created.publications[0]!.id
            await fixture.manualStore.setPostMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                postId: created.post.id,
                campaignId: null,
                utmOptOut: true,
            })
            await fixture.manualStore.promotePublicationDraft({
                projectId: fixture.projectId,
                publicationId,
                subjectId: 'user-1',
                expectedRevision: await draftRevision(fixture, publicationId),
                scheduledAt: now,
            })

            const commentaries: string[] = []
            const worker = createTestWorker(fixture, commentaries)
            await worker.processDueEvents(now)
            expect(commentaries).toHaveLength(1)
            expect(commentaries[0]).toBe('Opted out https://example.test/optout')

            await fixture.manualStore.setPostMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                postId: created.post.id,
                campaignId: null,
                utmOptOut: false,
            })
            await worker.processDueEvents(now + retryDelayMs)
            expect(commentaries).toHaveLength(2)
            expect(commentaries[1]).toBe(commentaries[0])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('refuses scheduling when the tracked form would break the channel limit', async () => {
        const fixture = await seedFixture()
        try {
            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            // Clean text fits the 3000-character commentary limit; the
            // tracked form (39 more characters) does not.
            const text = `${'x'.repeat(2946)} https://example.test/a`
            await expect(
                fixture.manualStore.createPost({
                    projectId: fixture.projectId,
                    subjectId: 'user-1',
                    sourceContent: { body: { text, format: 'plain_text' }, media: [] },
                    publications: [
                        {
                            channelId: fixture.channelId,
                            deliveryMode: 'automatic',
                            scheduledAt: now,
                        },
                    ],
                })
            ).rejects.toThrow('after link tracking')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('refuses an approval request when the tracked form would break the channel limit', async () => {
        const fixture = await seedFixture()
        try {
            await fixture.manualStore.setProjectMarketing({
                projectId: fixture.projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            const text = `${'x'.repeat(2946)} https://example.test/a`
            const created = await createDraftPost(fixture, text)
            const publicationId = created.publications[0]!.id
            await expect(
                fixture.manualStore.promotePublicationDraft({
                    projectId: fixture.projectId,
                    publicationId,
                    subjectId: 'user-1',
                    expectedRevision: await draftRevision(fixture, publicationId),
                    approvalRequest: { id: 'approval-over', proposedScheduledAt: now + 3_600_000 },
                })
            ).rejects.toThrow('after link tracking')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
