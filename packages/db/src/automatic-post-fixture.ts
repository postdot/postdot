import type { ChannelProfileDefinition } from '@postdot/core'

import { createManualStore } from './manual-store'
import { openTestDatabase, seedTestWorkspace, workspaceOf } from './testing'
import { createWorkflowStore } from './workflow-store'

const automaticTestProfile: ChannelProfileDefinition = {
    id: 'future-provider',
    version: 1,
    profileHash: 'sha256:future-provider-profile-v1',
    schemaHash: 'sha256:future-provider-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: { body: { type: 'string', minLength: 1 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'future-provider-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: 1_000_000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'future-provider', revision: 'v1' },
}

/** One planned post on a channel Postdot publishes to by itself, and the worker's side of it. */
export async function setupAutomatic(scheduledAt: number) {
    const database = (await openTestDatabase()).database
    const now = 1_800_000_000_000
    let currentTime = now
    let sequence = 0
    const store = createManualStore(database, {
        now: () => currentTime,
        createId: () => `generated-${++sequence}`,
    })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Automatic Evergreen Project',
        subjectId: 'user-1',
        displayName: 'Operator',
    })
    const channel = await store.createChannel({
        projectId: project.project.id,
        subjectId: 'user-1',
        name: 'Automatic Destination',
        profile: automaticTestProfile,
    })
    if (channel === null) throw new Error('channel missing')
    await database.sql
        .statement(
            'insert into publishers (id, workspace_id, channel_id, kind) values (?1, ?2, ?3, ?4)'
        )
        .run(
            'publisher-auto-1',
            await workspaceOf(database, project.project.id),
            channel.id,
            'future-provider'
        )
    const created = await store.createPost({
        projectId: project.project.id,
        subjectId: 'user-1',
        title: 'Timeless guide',
        sourceContent: {
            body: { text: 'A guide that stays true.', format: 'plain_text' },
            media: [],
        },
        publications: [
            {
                channelId: channel.id,
                deliveryMode: 'automatic',
                targetContent: { body: 'A guide that stays true.' },
                scheduledAt,
            },
        ],
    })
    const publication = created?.publications[0]
    if (publication === undefined) throw new Error('publication missing')
    const workflow = createWorkflowStore(database)
    const systemActorId = (await workflow.ensureSystemActor(project.project.id, now))!
    const claim = (claimToken: string, at: number) =>
        workflow.claimNextDueJob({
            actorId: systemActorId,
            claimToken,
            now: at,
            leaseExpiresAt: at + 60_000,
        })
    return {
        database,
        store,
        workflow,
        claim,
        now,
        setTime: (value: number) => {
            currentTime = value
        },
        projectId: project.project.id,
        publication,
    }
}
