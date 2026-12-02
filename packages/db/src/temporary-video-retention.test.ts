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
    const publisherStore = createPublisherStore(database, {
        now,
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
    const credentialStore = createPublisherCredentialStore(database, {
        now,
        cipher: createPublisherCredentialCipher({
            keyId: 'test',
            key: new Uint8Array(32).fill(3),
        }),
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
        await workflow.completeExternalEffect({
            jobId: claimed.id,
            claimToken: 'custom-http-worker',
            actorId: systemActorId,
            completedAt: clock,
            outcome: {
                type: 'published',
                externalId: 'remote-video-42',
                externalUrl: 'https://receiver.example.test/videos/42',
            },
        })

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
    } finally {
        await closeTestDatabase(database)
        await rm(directory, { recursive: true, force: true })
    }
})
