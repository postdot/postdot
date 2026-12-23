import { expect, test } from 'bun:test'

import {
    createManualChannelProfile,
    DomainInvariantError,
    type ChannelProfileDefinition,
} from '@postdot/core'

import { createManualStore } from '../manual-store'
import { createPublisherCredentialCipher } from '../publisher-credential-crypto'
import { createPublisherCredentialStore } from '../publisher-credential-store'
import { createPublisherStore } from '../publisher-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

/** A built-in platform profile shaped like the provider ones, without naming a provider. */
const platformProfile: ChannelProfileDefinition = {
    id: 'example-platform',
    version: 3,
    profileHash: 'sha256:example-platform-v3',
    schemaHash: 'sha256:example-platform-schema-v3',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: { type: 'string', minLength: 1, maxLength: 280 },
            media: {
                type: 'array',
                maxItems: 4,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: { type: 'string', minLength: 1 },
                    },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
            thread: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: { text: { type: 'string', minLength: 1, maxLength: 280 } },
                    required: ['text'],
                    additionalProperties: false,
                },
            },
        },
        required: ['text', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    capabilities: {
        revision: 'example-platform-v3',
        textFields: [{ bindingId: 'text', acceptedSourceFormats: ['plain_text'], maxLength: 280 }],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/png'],
                maxItems: 4,
            },
        ],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'example-platform', revision: 'post-v3' },
}

async function setup() {
    const database = (await openTestDatabase()).database
    let now = 1_800_000_000_000
    const store = createManualStore(database, { now: () => (now += 1_000) })
    const { project } = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Execution modes',
        subjectId: 'operator',
        displayName: 'Operator',
    })
    return { database, store, project, input: { projectId: project.id, subjectId: 'operator' } }
}

test('a channel keeps its platform profile and is published by hand (GH #146)', async () => {
    const { database, store, project, input } = await setup()
    try {
        const generic = (await store.createChannel({ ...input, name: 'Generic' }))!
        expect(generic.executionMode).toBe('manual')
        const handX = (await store.createChannel({
            ...input,
            name: 'X.com (@postdotapp) (manual)',
            profile: platformProfile,
            executionMode: 'manual',
        }))!
        expect(handX.profileId).toBe('example-platform')
        expect(handX.executionMode).toBe('manual')
        const automatic = (await store.createChannel({
            ...input,
            name: 'Automatic',
            profile: platformProfile,
        }))!
        expect(automatic.executionMode).toBe('automatic')

        const listed = (await store.listChannels(project.id, 'operator'))!
        expect(
            listed.map(channel => [channel.name, channel.executionMode, channel.execution.kind])
        ).toEqual([
            ['Generic', 'manual', 'manual'],
            ['X.com (@postdotapp) (manual)', 'manual', 'built_in'],
            ['Automatic', 'automatic', 'built_in'],
        ])

        await expect(
            store.createChannel({
                ...input,
                name: 'Impossible',
                profile: createManualChannelProfile(),
                executionMode: 'automatic',
            })
        ).rejects.toBeInstanceOf(DomainInvariantError)

        const sourceContent = {
            body: { text: 'Launch day', format: 'plain_text' as const },
            media: [],
        }
        await expect(
            store.createPost({
                ...input,
                sourceContent,
                publications: [{ channelId: handX.id, deliveryMode: 'automatic' }],
            })
        ).rejects.toThrow('is published by hand')
        const created = (await store.createPost({
            ...input,
            sourceContent,
            publications: [
                {
                    channelId: handX.id,
                    deliveryMode: 'manual',
                    targetContent: {
                        text: 'Launch day',
                        media: [],
                        thread: [{ text: 'Second message' }],
                    },
                },
            ],
        }))!
        expect(created.publications[0]!.deliveryMode).toBe('manual')
    } finally {
        await closeTestDatabase(database)
    }
})

test('a generic manual channel takes a platform profile without losing its text', async () => {
    const { database, store, project, input } = await setup()
    try {
        const channel = (await store.createChannel({ ...input, name: 'Hand channel' }))!
        const created = (await store.createPost({
            ...input,
            sourceContent: { body: { text: 'Source', format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: { headline: 'Launch day', body: 'One post.', media: [] },
                },
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: { body: 'Scheduled by hand', media: [] },
                    scheduledAt: 1_900_000_000_000,
                },
            ],
        }))!
        const [draft, scheduled] = created.publications

        const converted = (await store.convertChannelProfile({
            ...input,
            channelId: channel.id,
            profile: platformProfile,
        }))!
        if (!converted.upgraded) throw new Error('Expected a platform conversion')
        expect(converted.channel.profileId).toBe('example-platform')
        expect(converted.channel.executionMode).toBe('manual')
        expect(converted.profile.version).toBe(2)
        expect(converted.assessment.hasReviewRequired).toBe(false)

        const state = (await store.getChannelProfileState(project.id, channel.id, 'operator'))!
        expect(state.active.profile.execution.kind).toBe('built_in')
        expect(state.active.profileId).toBe('example-platform')

        const draftEditor = (await store.getPublicationEditorState(
            project.id,
            draft!.id,
            'operator'
        ))!
        expect(draftEditor.draft.content).toEqual({ text: 'Launch day\n\nOne post.', media: [] })
        expect(draftEditor.draft.profileVersionId).toBe(converted.profile.id)
        expect(draftEditor.draft.reviewState).toBe('compatible')

        const scheduledEditor = (await store.getPublicationEditorState(
            project.id,
            scheduled!.id,
            'operator'
        ))!
        expect(scheduledEditor.selectedTarget?.content).toEqual({
            text: 'Scheduled by hand',
            media: [],
        })
        expect(scheduledEditor.selectedTarget?.profileVersionId).toBe(converted.profile.id)
        expect(scheduledEditor.publication.reviewState).toBe('compatible')

        const listed = (await store.listChannels(project.id, 'operator'))!
        expect(listed[0]).toMatchObject({
            executionMode: 'manual',
            execution: { kind: 'built_in', contractId: 'example-platform' },
        })

        // Retrying the same conversion keeps the existing profile and target revisions.
        await expect(
            store.convertChannelProfile({
                ...input,
                channelId: channel.id,
                profile: platformProfile,
            })
        ).resolves.toMatchObject({
            upgraded: false,
            profile: { id: converted.profile.id, version: 2 },
            assessment: null,
        })
    } finally {
        await closeTestDatabase(database)
    }
})

test('a platform conversion leaves automatic channels and shared work untouched', async () => {
    const { database, store, project, input } = await setup()
    try {
        const automatic = (await store.createChannel({
            ...input,
            name: 'Automatic',
            profile: platformProfile,
        }))!
        await expect(
            store.convertChannelProfile({
                ...input,
                channelId: automatic.id,
                profile: platformProfile,
            })
        ).rejects.toMatchObject({ code: 'invalid_transition' })

        // A channel shared with another project keeps that project's unfinished posts readable
        // under the rules they were written for.
        const shared = (await store.createChannel({ ...input, name: 'Shared by hand' }))!
        const workspaceId = (await database.sql
            .statement<{ workspaceId: string }, [string]>(
                'select workspace_id as workspaceId from projects where id = ?1'
            )
            .get(project.id))!.workspaceId
        const other = await store.createProject({
            workspaceId,
            name: 'Other project',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const actor = (await database.sql
            .statement<{ id: string }, [string]>(
                'select id from actors where workspace_id = ?1 order by id limit 1'
            )
            .get(workspaceId))!
        await database.sql
            .statement(
                "insert into project_channel_attachments(project_id,channel_id,workspace_id,origin,attached_by_actor_id,attached_at) values (?1,?2,?3,'explicit',?4,200)"
            )
            .run(other.project.id, shared.id, workspaceId, actor.id)
        await store.createPost({
            projectId: other.project.id,
            subjectId: 'operator',
            sourceContent: { body: { text: 'Elsewhere', format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: shared.id,
                    deliveryMode: 'manual',
                    targetContent: { body: 'Written for the generic rules', media: [] },
                },
            ],
        })
        await expect(
            store.convertChannelProfile({
                ...input,
                channelId: shared.id,
                profile: platformProfile,
            })
        ).rejects.toMatchObject({ code: 'write_conflict' })
        const state = (await store.getChannelProfileState(project.id, shared.id, 'operator'))!
        expect(state.active.profile.execution.kind).toBe('manual')
    } finally {
        await closeTestDatabase(database)
    }
})

test('a post leaves by itself wherever an account is connected, unless told otherwise', async () => {
    const { database, store, project, input } = await setup()
    try {
        const credentials = createPublisherCredentialStore(database, {
            cipher: createPublisherCredentialCipher({ keyId: 'test', key: new Uint8Array(32) }),
        })
        const publishers = createPublisherStore(database, {
            credentialRevoker: credentials,
            connectionPolicies: {
                'example-platform': {
                    defaultDestination: credential => ({
                        type: 'member',
                        id: credential.externalAccountId,
                        name: null,
                    }),
                    validateDestination: () => true,
                },
            },
        })
        const platformChannel = async (name: string) =>
            (await store.createChannel({ ...input, name, profile: platformProfile }))!
        const connected = await platformChannel('Connected')
        const waiting = await platformChannel('Never connected')
        const byHand = (await store.createChannel({
            ...input,
            name: 'By hand',
            profile: platformProfile,
            executionMode: 'manual',
        }))!
        const { id: actorId } = (await database.sql
            .statement<{ id: string }, [string]>(
                "select id from actors where project_id = ?1 and subject_id = 'operator'"
            )
            .get(project.id))!
        const saved = await credentials.createPublisherCredential({
            projectId: project.id,
            connectedByActorId: actorId,
            providerId: 'example-platform',
            externalAccountId: 'account',
            externalAccountName: null,
            scopes: [],
            accessToken: 'access',
            refreshToken: null,
        })
        if (saved.kind !== 'created') throw new Error(saved.kind)
        const connection = await publishers.createPublisherConnection({
            ...input,
            channelId: connected.id,
            kind: 'example-platform',
            credentialId: saved.credential.id,
        })
        expect(connection.kind).toBe('created')

        const post = async (channelId: string, deliveryMode?: 'manual' | 'automatic') =>
            (await store.createPost({
                ...input,
                sourceContent: { body: { text: 'Launch day', format: 'plain_text' }, media: [] },
                publications: [{ channelId, deliveryMode }],
            }))!.publications[0]!.deliveryMode
        const defaults = async () =>
            Object.fromEntries(
                (await store.listChannels(project.id, 'operator'))!.map(channel => [
                    channel.name,
                    channel.defaultDeliveryMode,
                ])
            )

        // What the list announces is what a post without a choice gets.
        expect(await defaults()).toEqual({
            Connected: 'automatic',
            'Never connected': 'manual',
            'By hand': 'manual',
        })
        expect(await post(connected.id)).toBe('automatic')
        expect(await post(waiting.id)).toBe('manual')
        expect(await post(byHand.id)).toBe('manual')
        expect(await post(connected.id, 'manual')).toBe('manual')

        // An expired sign-in is temporary: the post still leaves by itself once it is renewed.
        await database.sql
            .statement("update publisher_credentials set state = 'reconnect_required'")
            .run()
        expect(await post(connected.id)).toBe('automatic')
        await publishers.disconnectPublisherConnection({ ...input, channelId: connected.id })
        expect((await defaults()).Connected).toBe('manual')
        expect(await post(connected.id)).toBe('manual')
    } finally {
        await closeTestDatabase(database)
    }
})
