import { expect, test } from 'bun:test'
import { copyFile, mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ChannelProfileCompiler } from '@postdot/core'
import { createManualStore, createMediaAssetStore, createWorkflowStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'
import {
    youtubeChannelProfile,
    youtubeChannelProfileValidationAdapter,
    youtubePublishingScopes,
    youtubeUploadChunkBytes,
    youtubeUploadConsent,
} from '@postdot/youtube'

import { createYouTubeProviderAdapter } from '../../providers/youtube/worker'
import { createPublisherRuntime } from '../publishers/runtime'
import { createBuiltInProviderRegistry } from './providers/registry'
import { createPublicationWorker } from './worker'

test('YouTube worker probes a durable upload after a lost response and an expired claim', async () => {
    const database = (await openTestDatabase()).database
    const directory = await mkdtemp(join(tmpdir(), 'postdot-youtube-worker-'))
    const subjectId = 'operator'
    const youtubeChannelId = 'UC1111111111111111111111'
    const videoId = 'abcdefghijk'
    const sessionUrl = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test-session'
    let clock = 1_800_000_000_000
    const now = () => clock
    let starts = 0
    let uploads = 0
    let probes = 0
    let statusChecks = 0
    const videoBytes = youtubeUploadChunkBytes + 1024
    const runtime = createPublisherRuntime(database, {
        now,
        apiOrigin: 'https://postdot.example.test',
        webOrigin: 'https://postdot.example.test',
        publisherEncryptionKey: new Uint8Array(32).fill(5),
        publisherEncryptionKeyId: 'test',
        youtube: {
            fetcher: async (target, init) => {
                const url = new URL(String(target))
                if (url.pathname === '/youtube/v3/channels') {
                    return Response.json({
                        items: [{ id: youtubeChannelId, snippet: { title: 'Release notes' } }],
                    })
                }
                if (init?.method === 'POST') {
                    starts++
                    return new Response(null, { headers: { location: sessionUrl } })
                }
                if (url.href === sessionUrl) {
                    const range = new Headers(init?.headers).get('content-range')
                    if (range?.startsWith('bytes */')) {
                        probes++
                        return Response.json(
                            { id: videoId, snippet: { channelId: youtubeChannelId } },
                            { status: 201 }
                        )
                    }
                    uploads++
                    if (uploads === 1) {
                        expect(range).toBe(`bytes 0-${youtubeUploadChunkBytes - 1}/${videoBytes}`)
                        return new Response(null, {
                            status: 308,
                            headers: { range: `bytes=0-${youtubeUploadChunkBytes - 1}` },
                        })
                    }
                    expect(range).toBe(
                        `bytes ${youtubeUploadChunkBytes}-${videoBytes - 1}/${videoBytes}`
                    )
                    throw new Error('The final upload response was lost')
                }
                expect(url.pathname).toBe('/youtube/v3/videos')
                expect(url.searchParams.get('id')).toBe(videoId)
                return Response.json({
                    items: [
                        {
                            id: videoId,
                            snippet: { channelId: youtubeChannelId },
                            status: {
                                uploadStatus: ++statusChecks === 1 ? 'uploaded' : 'processed',
                                privacyStatus: 'private',
                            },
                        },
                    ],
                })
            },
        },
    })
    const media = createMediaAssetStore(
        database,
        createLocalMediaStore({
            storeId: 'test',
            rootDirectory: directory,
            maxObjectBytes: videoBytes,
        }),
        { now, temporaryVideoRetentionMs: 2000, deletionGracePeriodMs: 1000 }
    )
    const store = createManualStore(database, {
        now,
        media,
        profileCompiler: new ChannelProfileCompiler({
            validationAdapters: [youtubeChannelProfileValidationAdapter],
        }),
    })
    const makeWorker = () =>
        createPublicationWorker({
            database,
            publisherStore: runtime.publisherStore,
            publisherCredentialStore: runtime.credentialStore,
            now,
            media,
            builtInProviderRegistry: createBuiltInProviderRegistry([
                createYouTubeProviderAdapter(runtime),
            ]),
        })
    let worker = makeWorker()

    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)'
            )
            .run(subjectId, 'Operator', 'operator@example.test', clock)
        const application = await runtime.providerApplicationStore.createProviderApplication({
            providerId: 'youtube',
            name: 'YouTube',
            clientId: 'test-client',
            clientSecret: 'test-secret',
            createdByUserId: subjectId,
        })
        if (application.kind !== 'created') throw new Error('Missing test application')
        const project = await store.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Video releases',
            subjectId,
            displayName: 'Operator',
        })
        if (!project) throw new Error('Missing test project')
        const projectId = project.project.id
        const channel = await store.createChannel({
            projectId,
            subjectId,
            name: 'YouTube',
            profile: youtubeChannelProfile,
        })
        if (!channel) throw new Error('Missing test channel')
        const credential = await runtime.credentialStore.createPublisherCredential({
            projectId,
            connectedByActorId: project.actor.id,
            providerId: 'youtube',
            providerApplicationId: application.configuration.id,
            externalAccountId: youtubeChannelId,
            accessToken: 'test-access-token',
            refreshToken: 'test-refresh-token',
            expiresAt: clock + 3_600_000,
            scopes: youtubePublishingScopes,
        })
        if (credential.kind !== 'created') throw new Error('Missing test credential')
        expect(
            (
                await runtime.publisherStore.createPublisherConnection({
                    projectId,
                    channelId: channel.id,
                    subjectId,
                    kind: 'youtube',
                    credentialId: credential.credential.id,
                })
            ).kind
        ).toBe('created')
        const fixturePath = join(directory, 'fixture.mp4')
        await copyFile(
            new URL('../../../../../packages/db/src/fixtures/video-h264.mp4', import.meta.url),
            fixturePath
        )
        const fixtureEnd = Bun.file(fixturePath).size
        const paddingHeader = Buffer.alloc(8)
        paddingHeader.writeUInt32BE(videoBytes - fixtureEnd)
        paddingHeader.write('free', 4)
        const handle = await open(fixturePath, 'r+')
        try {
            await handle.write(paddingHeader, 0, paddingHeader.length, fixtureEnd)
            await handle.truncate(videoBytes)
        } finally {
            await handle.close()
        }
        const file = Bun.file(fixturePath)
        const upload = await media.reserveUpload({
            projectId,
            subjectId,
            originalFilename: 'clip.mp4',
            expectedSize: file.size,
            contentType: 'video/mp4',
        })
        if (!upload) throw new Error('Missing upload reservation')
        const uploadInput = { projectId, subjectId, intentId: upload.intent.id }
        expect((await media.upload({ ...uploadInput, source: file.stream() })).kind).toBe(
            'uploaded'
        )
        expect((await media.finalizeUpload(uploadInput)).kind).toBe('ready')
        expect(await media.setVideoRetention(projectId, upload.asset.id, subjectId, true)).toEqual({
            temporary: true,
            expiresAt: null,
            retentionMs: 2000,
        })
        const references = [{ assetId: upload.asset.id }]
        const draft = {
            title: 'Release notes',
            description: 'Our new release',
            categoryId: '28',
            privacy: 'private',
            madeForKids: false,
            containsSyntheticMedia: false,
            notifySubscribers: false,
            media: references,
        }
        const created = await store.createPost({
            projectId,
            subjectId,
            sourceContent: {
                body: { text: 'Release notes', format: 'plain_text' },
                media: references,
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'automatic',
                    scheduledAt: clock,
                    targetContent: {
                        ...draft,
                        agreeToYouTubeUploadTerms: youtubeUploadConsent(draft),
                    },
                },
            ],
        })
        if (!created) throw new Error('Missing test post')

        await worker.processDueEvents(clock)
        expect({ starts, uploads, probes }).toEqual({ starts: 1, uploads: 2, probes: 0 })
        const publicationId = created.publications[0]!.id
        // A resumable upload in progress keeps its post out of the trash.
        expect(
            await store.deletePost({
                projectId,
                postId: created.post.id,
                subjectId,
                actorRole: 'owner',
            })
        ).toEqual({ kind: 'sending', publicationIds: [publicationId] })
        expect((await media.reconcile()).deletedAssets).toBe(0)
        expect(
            (await media.getVideoRetention(projectId, upload.asset.id, subjectId))?.expiresAt
        ).toBeNull()

        const stored = await database.sql
            .statement<{ jobId: string; executionId: string; ciphertext: Uint8Array }>(
                'select job_id as jobId, execution_revision_id as executionId, session_ciphertext as ciphertext from youtube_upload_checkpoints'
            )
            .get()
        expect(stored?.ciphertext.byteLength).toBeGreaterThan(16)
        expect(new TextDecoder().decode(stored?.ciphertext)).not.toContain('test-session')

        await worker.stop()
        clock += 30_001
        const workflow = createWorkflowStore(database)
        const actorId = await workflow.ensureSystemActor(projectId, clock)
        if (!actorId || !stored) throw new Error('Missing durable attempt')
        const claimToken = 'expired-youtube-worker'
        const claimed = await workflow.claimNextDueJob({
            actorId,
            claimToken,
            now: clock,
            leaseExpiresAt: clock + 100,
        })
        expect(claimed?.id).toBe(stored.jobId)
        expect(await workflow.startExternalEffect(stored.jobId, claimToken, clock)).toBe(true)
        clock += 101
        expect(
            await runtime.youtubeUploadCheckpoints.recordVideo(
                {
                    jobId: stored.jobId,
                    executionRevisionId: stored.executionId,
                    projectId,
                    claimToken,
                },
                videoId
            )
        ).toBe(false)
        worker = makeWorker()
        await worker.processDueEvents(clock)
        expect({ starts, uploads, probes, statusChecks }).toEqual({
            starts: 1,
            uploads: 2,
            probes: 1,
            statusChecks: 1,
        })
        expect(
            (await media.getVideoRetention(projectId, upload.asset.id, subjectId))?.expiresAt
        ).toBeNull()
        clock += 30_001
        await worker.processDueEvents(clock)
        expect({ starts, uploads, probes, statusChecks }).toEqual({
            starts: 1,
            uploads: 2,
            probes: 1,
            statusChecks: 2,
        })
        expect(
            await database.sql
                .statement('select state, external_id as externalId from publications')
                .get()
        ).toEqual({ state: 'published', externalId: videoId })
        expect(
            await database.sql
                .statement(
                    'select video_id as videoId, session_ciphertext as ciphertext from youtube_upload_checkpoints'
                )
                .get()
        ).toEqual({ videoId, ciphertext: null })
        const expiresAt = clock + 2000
        expect(await media.getVideoRetention(projectId, upload.asset.id, subjectId)).toMatchObject({
            expiresAt,
        })
        const composer = await store.savePublicationComposerDraft({
            projectId,
            subjectId,
            expectedRevision: 0,
            content: { sourceMedia: references },
        })
        expect(composer).not.toBeNull()
        clock = expiresAt
        await media.reconcile()
        expect(await media.getAsset(projectId, upload.asset.id, subjectId)).not.toBeNull()
        await store.deletePublicationComposerDraft({ projectId, subjectId })
        clock = expiresAt - 1
        await media.reconcile()
        expect(await media.getAsset(projectId, upload.asset.id, subjectId)).not.toBeNull()
        clock = expiresAt
        await media.reconcile()
        expect(await media.getAsset(projectId, upload.asset.id, subjectId)).toBeNull()
        expect((await media.restoreDeletion(projectId, upload.asset.id, subjectId)).kind).toBe(
            'restored'
        )
        expect(await media.getVideoRetention(projectId, upload.asset.id, subjectId)).toMatchObject({
            temporary: false,
            expiresAt: null,
        })
        await media.setVideoRetention(projectId, upload.asset.id, subjectId, true)
        await media.reconcile()
        clock += 1000
        expect((await media.reconcile()).deletedAssets).toBe(1)
        expect(
            await database.sql
                .statement('select state, external_id as externalId from publications')
                .get()
        ).toEqual({ state: 'published', externalId: videoId })
        const copy = await store.duplicatePost({ projectId, subjectId, postId: created.post.id })
        if (copy.kind !== 'duplicated') throw new Error('Missing duplicated post')
        expect(copy.post.sourceContent).toEqual({ ...created.post.sourceContent, media: [] })
        const copyEditor = await store.getPublicationEditorState(
            projectId,
            copy.publications[0]!.id,
            subjectId
        )
        expect(copyEditor?.draft.content).toEqual({ ...draft, media: [] })
        expect(copyEditor?.publication.state).toBe('draft')
    } finally {
        await worker.stop()
        await closeTestDatabase(database)
        await rm(directory, { recursive: true, force: true })
    }
})
