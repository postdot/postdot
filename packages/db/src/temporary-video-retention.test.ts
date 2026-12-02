import { expect, test } from 'bun:test'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ChannelProfileDefinition } from '@postdot/core'
import { createLocalMediaStore } from '@postdot/media'

import { createManualStore } from './manual-store'
import { createMediaAssetStore } from './media-asset-store'
import { createPublisherCredentialCipher } from './publisher-credential-crypto'
import { createPublisherCredentialStore } from './publisher-credential-store'
import { createPublisherStore } from './publisher-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'
import { createWorkflowStore } from './workflow-store'

const mastodonVideoProfile: ChannelProfileDefinition = {
    id: 'mastodon',
    version: 1,
    profileHash: 'sha256:mastodon-video-profile-v1',
    schemaHash: 'sha256:mastodon-video-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            body: { type: 'string', minLength: 1, maxLength: 500 },
            media: {
                type: 'array',
                maxItems: 1,
                items: {
                    type: 'object',
                    properties: { assetId: { type: 'string', minLength: 1, maxLength: 256 } },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
        },
        required: ['body', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'body', semantic: 'primary_text', path: '/body' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId' },
        },
    ],
    capabilities: {
        revision: 'mastodon-video-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text'],
                maxLength: 500,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['video'],
                mimeTypes: ['video/mp4'],
                maxItems: 1,
                maxBytesPerItem: 100_000_000,
                publicUrlRequired: false,
            },
        ],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'mastodon', revision: 'status-v1' },
}

test('temporary video retention counts any automatic video provider, not only YouTube', async () => {
    const database = (await openTestDatabase()).database
    const directory = await mkdtemp(join(tmpdir(), 'postdot-video-retention-'))
    const subjectId = 'operator'
    let clock = 1_800_000_000_000
    const now = () => clock
    const fixturePath = join(directory, 'clip.mp4')
    await copyFile(new URL('./fixtures/video-h264.mp4', import.meta.url), fixturePath)
    const videoFile = Bun.file(fixturePath)

    const media = createMediaAssetStore(
        database,
        createLocalMediaStore({
            storeId: 'test',
            rootDirectory: directory,
            maxObjectBytes: Math.max(videoFile.size * 2, 10 * 1024 * 1024),
        }),
        { now, temporaryVideoRetentionMs: 5_000, deletionGracePeriodMs: 2_000 }
    )
    const store = createManualStore(database, { now, media })
    const workflow = createWorkflowStore(database)
    const credentialStore = createPublisherCredentialStore(database, {
        now,
        cipher: createPublisherCredentialCipher({
            keyId: 'test',
            key: new Uint8Array(32).fill(3),
        }),
    })
    const publisherStore = createPublisherStore(database, {
        now,
        credentialRevoker: credentialStore,
        connectionPolicies: {
            mastodon: {
                defaultDestination: credential => ({
                    type: 'account',
                    id: credential.externalAccountId,
                    name: credential.externalAccountName,
                }),
                validateDestination: destination => destination.id.trim().length > 0,
            },
        },
    })

    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)'
            )
            .run(subjectId, 'Operator', 'operator@example.test', clock)
        const project = await store.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Multi-provider video',
            subjectId,
            displayName: 'Operator',
        })
        if (!project) throw new Error('Missing test project')
        const projectId = project.project.id

        const channel = await store.createChannel({
            projectId,
            subjectId,
            name: 'Mastodon video feed',
            profile: mastodonVideoProfile,
        })
        if (!channel) throw new Error('Missing test channel')

        const credential = await credentialStore.createPublisherCredential({
            projectId,
            connectedByActorId: project.actor.id,
            providerId: 'mastodon',
            externalAccountId: 'acct-42',
            accessToken: 'mastodon-token',
        })
        if (credential.kind !== 'created') throw new Error('Missing credential')
        const connection = await publisherStore.createPublisherConnection({
            projectId,
            channelId: channel.id,
            subjectId,
            kind: 'mastodon',
            credentialId: credential.credential.id,
        })
        expect(connection.kind).toBe('created')

        const upload = await media.reserveUpload({
            projectId,
            subjectId,
            originalFilename: 'clip.mp4',
            expectedSize: videoFile.size,
            contentType: 'video/mp4',
        })
        if (!upload) throw new Error('Missing upload')
        const uploadInput = { projectId, subjectId, intentId: upload.intent.id }
        expect((await media.upload({ ...uploadInput, source: videoFile.stream() })).kind).toBe(
            'uploaded'
        )
        expect((await media.finalizeUpload(uploadInput)).kind).toBe('ready')
        expect(await media.setVideoRetention(projectId, upload.asset.id, subjectId, true)).toEqual({
            temporary: true,
            expiresAt: null,
            retentionMs: 5_000,
        })

        const references = [{ assetId: upload.asset.id }]
        const created = await store.createPost({
            projectId,
            subjectId,
            sourceContent: {
                body: { text: 'Clip for custom HTTP', format: 'plain_text' },
                media: references,
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'automatic',
                    scheduledAt: clock,
                    targetContent: { body: 'Clip for custom HTTP', media: references },
                },
            ],
        })
        if (!created) throw new Error('Missing post')

        const systemActorId = await workflow.ensureSystemActor(projectId, clock)
        if (!systemActorId) throw new Error('Missing system actor')
        const claimed = await workflow.claimNextDueJob({
            actorId: systemActorId,
            claimToken: 'custom-http-worker',
            now: clock,
            leaseExpiresAt: clock + 60_000,
        })
        if (!claimed) throw new Error('Missing job')
        expect(await workflow.startExternalEffect(claimed.id, 'custom-http-worker', clock)).toBe(
            true
        )
        const pinnedAt = clock
        clock += 2
        const updateDraftTime = database.sql.statement(
            'update publication_working_drafts set updated_at = ? where publication_id = ?'
        )
        await updateDraftTime.run(pinnedAt + 1, claimed.publicationId)
        await workflow.completeExternalEffect({
            jobId: claimed.id,
            claimToken: 'custom-http-worker',
            completedAt: clock,
            outcome: {
                type: 'published',
                externalId: 'remote-video-42',
                externalUrl: 'https://receiver.example.test/videos/42',
            },
        })

        // A draft edited during delivery is newer than the pinned execution.
        expect(await media.getVideoRetention(projectId, upload.asset.id, subjectId)).toMatchObject({
            expiresAt: null,
        })
        await updateDraftTime.run(pinnedAt, claimed.publicationId)

        // Retention expiry is scheduled from the confirmed automatic delivery.
        const expectedExpiry = clock + 5_000
        expect(await media.getVideoRetention(projectId, upload.asset.id, subjectId)).toEqual({
            temporary: true,
            expiresAt: expectedExpiry,
            retentionMs: 5_000,
        })

        // Reconciling at expiry moves the video to trash (recoverable), never purging it immediately.
        clock = expectedExpiry
        expect((await media.reconcile()).deletedAssets).toBe(0)
        expect(await media.getAsset(projectId, upload.asset.id, subjectId)).toBeNull()

        // Duplicating the post after expiry strips the expired video for non-YouTube providers too.
        const copy = await store.duplicatePost({ projectId, subjectId, postId: created.post.id })
        if (copy.kind !== 'duplicated') throw new Error('Missing duplicated post')
        expect(copy.post.sourceContent.media).toEqual([])
        const copyEditor = await store.getPublicationEditorState(
            projectId,
            copy.publications[0]!.id,
            subjectId
        )
        expect(copyEditor?.draft.content.media).toEqual([])

        // Purging the post releases its reference without shortening the media trash period.
        const post = { projectId, postId: created.post.id, subjectId }
        expect(
            (
                await store.deletePost({
                    ...post,
                    actorRole: 'owner',
                    expectedPublishedPublicationIds: [claimed.publicationId],
                })
            ).kind
        ).toBe('deleted')
        expect((await store.purgePost(post)).kind).toBe('purged')
        expect((await media.reconcile()).deletedAssets).toBe(0)
        clock += 2_000
        expect((await media.reconcile()).deletedAssets).toBe(1)
    } finally {
        await closeTestDatabase(database)
        await rm(directory, { recursive: true, force: true })
    }
})

test('ADR-108: retention is off by default, adjustable per project and per video, and budget never deletes', async () => {
    const database = (await openTestDatabase()).database
    const directory = await mkdtemp(join(tmpdir(), 'postdot-adr108-retention-'))
    const subjectId = 'operator'
    let clock = 1_800_000_000_000
    const now = () => clock
    const fixturePath = join(directory, 'clip.mp4')
    await copyFile(new URL('./fixtures/video-h264.mp4', import.meta.url), fixturePath)
    const videoFile = Bun.file(fixturePath)

    const media = createMediaAssetStore(
        database,
        createLocalMediaStore({
            storeId: 'test',
            rootDirectory: directory,
            maxObjectBytes: Math.max(videoFile.size * 4, 10 * 1024 * 1024),
        }),
        { now, deletionGracePeriodMs: 2_000 }
    )
    const store = createManualStore(database, { now, media })
    const workflow = createWorkflowStore(database)
    const credentialStore = createPublisherCredentialStore(database, {
        now,
        cipher: createPublisherCredentialCipher({
            keyId: 'test',
            key: new Uint8Array(32).fill(4),
        }),
    })
    const publisherStore = createPublisherStore(database, {
        now,
        credentialRevoker: credentialStore,
        connectionPolicies: {
            mastodon: {
                defaultDestination: credential => ({
                    type: 'account',
                    id: credential.externalAccountId,
                    name: credential.externalAccountName,
                }),
                validateDestination: destination => destination.id.trim().length > 0,
            },
        },
    })

    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)'
            )
            .run(subjectId, 'Operator', 'operator@example.test', clock)
        const project = await store.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'ADR-108 project',
            subjectId,
            displayName: 'Operator',
        })
        if (!project) throw new Error('Missing project')
        const projectId = project.project.id

        // Off by default at the project level.
        expect(await media.getProjectVideoRetention(projectId, subjectId)).toEqual({
            videoRetentionDays: null,
            defaultRetentionDays: 7,
        })

        const uploadVideo = async (name: string) => {
            const upload = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: name,
                expectedSize: videoFile.size,
                contentType: 'video/mp4',
            })
            if (!upload) throw new Error('Missing upload')
            const input = { projectId, subjectId, intentId: upload.intent.id }
            expect((await media.upload({ ...input, source: videoFile.stream() })).kind).toBe(
                'uploaded'
            )
            expect((await media.finalizeUpload(input)).kind).toBe('ready')
            return upload.asset.id
        }

        const keptAssetId = await uploadVideo('kept.mp4')
        const trashedAssetId = await uploadVideo('trashed.mp4')

        // Off by default per video.
        expect(await media.getVideoRetention(projectId, keptAssetId, subjectId)).toEqual({
            temporary: false,
            retentionMs: 7 * 86_400_000,
            expiresAt: null,
        })

        // Enable project-level retention (2 days).
        expect(await media.setProjectVideoRetention(projectId, subjectId, 2)).toEqual({
            videoRetentionDays: 2,
            defaultRetentionDays: 7,
        })
        expect(await media.getVideoRetention(projectId, trashedAssetId, subjectId)).toEqual({
            temporary: true,
            retentionMs: 2 * 86_400_000,
            expiresAt: null,
        })

        // Cancel retention on one video while project-level retention remains enabled.
        expect(await media.setVideoRetention(projectId, keptAssetId, subjectId, false)).toEqual({
            temporary: false,
            retentionMs: 2 * 86_400_000,
            expiresAt: null,
        })

        // Publish both videos via an automatic channel.
        const channel = await store.createChannel({
            projectId,
            subjectId,
            name: 'Mastodon video feed',
            profile: mastodonVideoProfile,
        })
        if (!channel) throw new Error('Missing channel')
        const credential = await credentialStore.createPublisherCredential({
            projectId,
            connectedByActorId: project.actor.id,
            providerId: 'mastodon',
            externalAccountId: 'acct-108',
            accessToken: 'token',
        })
        if (credential.kind !== 'created') throw new Error('Missing credential')
        await publisherStore.createPublisherConnection({
            projectId,
            channelId: channel.id,
            subjectId,
            kind: 'mastodon',
            credentialId: credential.credential.id,
        })

        const systemActorId = await workflow.ensureSystemActor(projectId, clock)
        if (!systemActorId) throw new Error('Missing system actor')

        for (const [index, assetId] of [keptAssetId, trashedAssetId].entries()) {
            const references = [{ assetId }]
            await store.createPost({
                projectId,
                subjectId,
                sourceContent: {
                    body: { text: `Video post ${index}`, format: 'plain_text' },
                    media: references,
                },
                publications: [
                    {
                        channelId: channel.id,
                        deliveryMode: 'automatic',
                        scheduledAt: clock,
                        targetContent: { body: `Video post ${index}`, media: references },
                    },
                ],
            })
            const claimToken = `worker-${index}`
            const claimed = await workflow.claimNextDueJob({
                actorId: systemActorId,
                claimToken,
                now: clock,
                leaseExpiresAt: clock + 60_000,
            })
            if (!claimed) throw new Error('Missing job')
            expect(await workflow.startExternalEffect(claimed.id, claimToken, clock)).toBe(true)
            await workflow.completeExternalEffect({
                jobId: claimed.id,
                claimToken,
                completedAt: clock,
                outcome: {
                    type: 'published',
                    externalId: `remote-${index}`,
                    externalUrl: `https://example.test/status/${index}`,
                },
            })
        }

        // Advance past the 2-day project retention deadline.
        clock += 2 * 86_400_000
        // Moves the eligible video to media trash (0 permanent deletions right away).
        expect((await media.reconcile()).deletedAssets).toBe(0)
        // Cancelled video stays in the library.
        expect(await media.getAsset(projectId, keptAssetId, subjectId)).not.toBeNull()
        // Project-retained video moved to trash and is recoverable.
        expect(await media.getAsset(projectId, trashedAssetId, subjectId)).toBeNull()
        expect((await media.restoreDeletion(projectId, trashedAssetId, subjectId)).kind).toBe(
            'restored'
        )
        // Restoring cancels automatic retention so it stays in the library.
        expect(await media.getVideoRetention(projectId, trashedAssetId, subjectId)).toEqual({
            temporary: false,
            retentionMs: 2 * 86_400_000,
            expiresAt: null,
        })
        expect((await media.reconcile()).deletedAssets).toBe(0)
        expect(await media.getAsset(projectId, trashedAssetId, subjectId)).not.toBeNull()

        // Lowering the installation budget below current usage never deletes existing media,
        // and refuses new uploads.
        await media.writeMediaSettings({ maxSourceBytes: 1, temporaryVideoRetentionDays: 7 })
        expect((await media.reconcile()).deletedAssets).toBe(0)
        expect(await media.getAsset(projectId, keptAssetId, subjectId)).not.toBeNull()
        expect(await media.getAsset(projectId, trashedAssetId, subjectId)).not.toBeNull()
        await expect(
            media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'blocked.mp4',
                expectedSize: videoFile.size,
                contentType: 'video/mp4',
            })
        ).rejects.toThrow()
    } finally {
        await closeTestDatabase(database)
        await rm(directory, { recursive: true, force: true })
    }
})
