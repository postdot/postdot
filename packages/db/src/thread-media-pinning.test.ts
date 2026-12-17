import { expect, it } from 'bun:test'

import { withThreadAuthoring, type ChannelProfileDefinition } from '@postdot/core'

import {
    closeTestDatabase,
    insertRow,
    openTestDatabase,
    seedWorkspaceChannel,
    workspaceOf,
} from './testing'
import { createWorkflowStore } from './workflow-store'

const dueAt = 1_800_000_000_000
const sha256 = 'a'.repeat(64)

/** A native profile whose thread messages carry their own attachments, as a provider declares. */
const threadProfile: ChannelProfileDefinition = withThreadAuthoring(
    {
        id: 'thread-media-test',
        version: 1,
        profileHash: 'sha256:thread-media-test-profile-v1',
        schemaHash: 'sha256:thread-media-test-schema-v1',
        origin: 'built_in',
        contentSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', minLength: 1, maxLength: 280 },
                media: {
                    type: 'array',
                    maxItems: 2,
                    items: {
                        type: 'object',
                        properties: { assetId: { type: 'string', minLength: 1 } },
                        required: ['assetId'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['text'],
            additionalProperties: false,
        },
        fieldBindings: [
            { id: 'text', semantic: 'primary_text', path: '/text' },
            {
                id: 'media',
                semantic: 'ordered_media',
                path: '/media',
                item: { assetIdPath: '/assetId' },
            },
        ],
        capabilities: {
            revision: 'thread-media-test-v1',
            textFields: [
                { bindingId: 'text', acceptedSourceFormats: ['plain_text'], maxLength: 280 },
            ],
            mediaFields: [
                {
                    bindingId: 'media',
                    families: ['image'],
                    mimeTypes: ['image/png'],
                    maxItems: 2,
                },
            ],
            relations: [],
        },
        execution: { kind: 'built_in', contractId: 'thread-media-test', revision: 'post-v2' },
    },
    'post-v2',
    280
)

it('pins each thread message with its own media through execution and into the target', async () => {
    const database = (await openTestDatabase()).database
    try {
        const projectId = 'project-thread-media'
        const humanActorId = 'human-thread-media'
        const systemActorId = 'system-thread-media'
        const channelId = 'channel-thread-media'
        const postId = 'post-thread-media'
        const publicationId = 'publication-thread-media'
        const jobId = 'job-thread-media'
        const profileVersionId = 'profile-thread-media'
        const targetRevisionId = 'target-thread-media'

        await database.sql
            .statement('insert into "projects" ("id", "name") values (?1, ?2)')
            .run(projectId, 'Thread media')
        await insertRow(database, 'actors', [
            { id: humanActorId, projectId, kind: 'human', displayName: 'Editor' },
            { id: systemActorId, projectId, kind: 'system', displayName: 'Worker' },
        ])
        await seedWorkspaceChannel(database, {
            projectId,
            channelId,
            name: 'Threads of images',
            profileVersionId,
            profile: threadProfile,
            createdByActorId: humanActorId,
        })
        await insertRow(database, 'publishers', {
            id: 'publisher-thread-media',
            workspaceId: await workspaceOf(database, projectId),
            channelId,
            kind: 'thread-media-test',
        })
        await insertRow(
            database,
            'media_assets',
            ['root', 'reply'].map(assetId => ({
                id: assetId,
                projectId,
                originalFilename: `${assetId}.png`,
                state: 'ready',
                createdByActorId: humanActorId,
            }))
        )
        await insertRow(
            database,
            'media_representations',
            ['root', 'reply'].map(assetId => ({
                id: `representation-${assetId}`,
                projectId,
                assetId,
                kind: 'original',
                state: 'ready',
                storeId: 'local',
                objectKey: `projects/${projectId}/media/${assetId}`,
                detectedContentType: 'image/png',
                detectedFormat: 'png',
                family: 'image',
                byteSize: 4,
                sha256,
                width: 1,
                height: 1,
            }))
        )
        await insertRow(database, 'posts', {
            id: postId,
            projectId,
            sourceContent: { body: { text: 'First', format: 'plain_text' }, media: [] },
            sourceRevision: 1,
            createdByActorId: humanActorId,
        })
        await insertRow(database, 'publications', {
            id: publicationId,
            projectId,
            postId,
            channelId,
            targetRevisionId,
            deliveryMode: 'automatic',
            reviewState: 'compatible',
            state: 'scheduled',
            scheduledAt: dueAt,
            createdByActorId: humanActorId,
            scheduledByActorId: humanActorId,
            stateChangedByActorId: humanActorId,
        })
        // The first message carries one image, the reply carries its own: the same shape the
        // authoring stores for a thread whose continuation has media.
        await insertRow(database, 'publication_target_revisions', {
            id: targetRevisionId,
            projectId,
            publicationId,
            sequence: 1,
            profileVersionId,
            sourceRevision: 1,
            deliveryMode: 'automatic',
            mediaReferenceCount: 2,
            contentJson: {
                text: 'First',
                media: [{ assetId: 'root' }],
                thread: [{ text: 'Second', media: [{ assetId: 'reply' }] }],
            },
            contentHash: 'sha256:target-thread-media',
            profileHash: threadProfile.profileHash,
            schemaHash: threadProfile.schemaHash,
            validationIssuesJson: [],
            createdByActorId: humanActorId,
        })
        await insertRow(database, 'publication_revision_media', [
            {
                id: 'target-media-root',
                projectId,
                targetRevisionId,
                assetId: 'root',
                representationId: 'representation-root',
                position: 0,
                contentPath: '/media/0',
                role: null,
                accessibilityText: null,
                threadPosition: null,
            },
            {
                id: 'target-media-reply',
                projectId,
                targetRevisionId,
                assetId: 'reply',
                representationId: 'representation-reply',
                position: 1,
                contentPath: '/thread/0/media/0',
                role: null,
                accessibilityText: null,
                threadPosition: 0,
            },
        ])
        await insertRow(database, 'jobs', {
            id: jobId,
            projectId,
            publicationId,
            state: 'pending',
            runAt: dueAt,
        })

        const workflow = createWorkflowStore(database)
        expect(
            await workflow.claimNextDueJob({
                actorId: systemActorId,
                claimToken: 'claim',
                now: dueAt,
                leaseExpiresAt: dueAt + 60_000,
            })
        ).not.toBeNull()
        expect(await workflow.startExternalEffect(jobId, 'claim', dueAt)).toBe(true)

        // The pinned execution media keep the message they belong to.
        expect(
            await database.sql
                .statement<{
                    contentPath: string
                    threadPosition: number | null
                    position: number
                }>(
                    `select content_path as contentPath, thread_position as threadPosition, position
                     from publication_execution_revision_media
                     where project_id = ?1
                     order by position`
                )
                .all(projectId)
        ).toEqual([
            { contentPath: '/media/0', threadPosition: null, position: 0 },
            { contentPath: '/thread/0/media/0', threadPosition: 0, position: 1 },
        ])

        // The pinned revision the worker executes carries the reply's own attachment, so the
        // reply publisher reads its media from the message it belongs to.
        const revision = await database.sql
            .statement<{ content: string }>(
                'select content_json as content from publication_execution_revisions where job_id = ?1'
            )
            .get(jobId)
        expect(JSON.parse(revision!.content).thread).toEqual([
            { text: 'Second', media: [{ assetId: 'reply' }] },
        ])
    } finally {
        await closeTestDatabase(database)
    }
})
