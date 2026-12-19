import { describe, expect, it } from 'bun:test'

import { trackTargetContent, type ChannelProfileDefinition } from '@postdot/core'

import { createManualStore } from '../manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const now = 1_800_000_000_000

const sourceContent = (text: string) => ({
    body: { text, format: 'plain_text' as const },
    media: [],
})

/** The profile the dispatch composition below walks content against. */
const dispatchProfile: ChannelProfileDefinition = {
    id: 'test-social',
    version: 1,
    profileHash: 'sha256:test-social-v1',
    schemaHash: 'sha256:test-social-schema-v1',
    origin: 'custom',
    contentSchema: { type: 'object', properties: {} },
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
        revision: 'test-v1',
        textFields: [{ bindingId: 'text', acceptedSourceFormats: ['plain_text'], maxLength: 3000 }],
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
    execution: { kind: 'manual' },
}

type Database = Awaited<ReturnType<typeof openTestDatabase>>['database']

async function seed(database: Database) {
    const clock = { value: now }
    const store = createManualStore(database, { now: () => clock.value })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Launch communications',
        subjectId: 'user-1',
        displayName: 'Riley Chen',
    })
    const projectId = project.project.id
    const channel = await store.createChannel({
        projectId,
        subjectId: 'user-1',
        name: 'Product announcements',
    })
    if (channel === null) throw new Error('Channel was not created')
    const created = await store.createPost({
        projectId,
        subjectId: 'user-1',
        title: 'Autumn release',
        sourceContent: sourceContent('The autumn release opens on Monday.'),
        publications: [
            {
                channelId: channel.id,
                targetContent: { body: 'Version for the announcements channel', media: [] },
                deliveryMode: 'manual' as const,
            },
        ],
    })
    if (created === null) throw new Error('Post was not created')
    return {
        store,
        clock,
        projectId,
        post: created.post,
        publication: created.publications[0]!,
    }
}

describe('marketing tools', () => {
    it('is off by default and invisible to the dispatch read', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, publication } = await seed(database)

            expect(await store.getProjectMarketing(projectId)).toEqual({
                enabled: false,
                workspaceId: expect.any(String),
            })
            expect(await store.readDispatchMarketing(publication.id)).toEqual({
                enabled: false,
                optOut: false,
                campaignName: null,
            })
            expect(await store.listCampaigns(projectId)).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('turns the mode on and off with an audit event each time', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, clock, projectId } = await seed(database)

            const enabled = await store.setProjectMarketing({
                projectId,
                subjectId: 'user-1',
                enabled: true,
            })
            expect(enabled?.marketingEnabled).toBe(true)
            expect(await store.getProjectMarketing(projectId)).toEqual({
                enabled: true,
                workspaceId: expect.any(String),
            })

            // The project list read carries the flag too.
            const listed = await store.listProjects('user-1')
            expect(listed.find(project => project.id === projectId)?.marketingEnabled).toBe(true)

            clock.value = now + 1000
            const disabled = await store.setProjectMarketing({
                projectId,
                subjectId: 'user-1',
                enabled: false,
            })
            expect(disabled?.marketingEnabled).toBe(false)

            const events = await store.listAuditEvents(projectId, 'user-1')
            const actions = events?.map(event => event.action) ?? []
            expect(actions).toContain('project.marketing_updated')
            expect(actions.filter(action => action === 'project.marketing_updated')).toHaveLength(2)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('creates, lists, updates and deletes campaigns with validated fields', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, clock, projectId } = await seed(database)

            const created = await store.createCampaign({
                projectId,
                subjectId: 'user-1',
                name: 'Autumn launch',
                color: '#3B82F6',
                startsAt: now,
                endsAt: now + 100_000,
            })
            if (created.kind !== 'written') throw new Error(`Unexpected ${created.kind}`)
            expect(created.campaign).toMatchObject({
                projectId,
                name: 'Autumn launch',
                color: '#3b82f6',
                startsAt: now,
                endsAt: now + 100_000,
            })

            // Duplicate names are refused, whatever the case of the color.
            const duplicate = await store.createCampaign({
                projectId,
                subjectId: 'user-1',
                name: 'Autumn launch',
            })
            expect(duplicate.kind).toBe('duplicate_name')

            // Invalid fields are refused by the write path.
            await expect(
                store.createCampaign({ projectId, subjectId: 'user-1', name: '   ' })
            ).rejects.toMatchObject({ code: 'blank_value' })
            await expect(
                store.createCampaign({
                    projectId,
                    subjectId: 'user-1',
                    name: 'x'.repeat(121),
                })
            ).rejects.toMatchObject({ code: 'invalid_campaign_name' })
            await expect(
                store.createCampaign({
                    projectId,
                    subjectId: 'user-1',
                    name: 'Bad color',
                    color: 'red',
                })
            ).rejects.toMatchObject({ code: 'invalid_campaign_color' })
            await expect(
                store.createCampaign({
                    projectId,
                    subjectId: 'user-1',
                    name: 'Backwards',
                    startsAt: now + 1000,
                    endsAt: now,
                })
            ).rejects.toMatchObject({ code: 'invalid_campaign_range' })

            expect(await store.listCampaigns(projectId)).toHaveLength(1)

            // Omitted fields keep their current value; null clears them.
            clock.value = now + 1000
            const renamed = await store.updateCampaign({
                projectId,
                subjectId: 'user-1',
                campaignId: created.campaign.id,
                name: 'Autumn release',
            })
            if (renamed.kind !== 'written') throw new Error(`Unexpected ${renamed.kind}`)
            expect(renamed.campaign).toMatchObject({
                name: 'Autumn release',
                color: '#3b82f6',
                startsAt: now,
                endsAt: now + 100_000,
            })

            const cleared = await store.updateCampaign({
                projectId,
                subjectId: 'user-1',
                campaignId: created.campaign.id,
                color: null,
                startsAt: null,
                endsAt: null,
            })
            if (cleared.kind !== 'written') throw new Error(`Unexpected ${cleared.kind}`)
            expect(cleared.campaign).toMatchObject({
                color: null,
                startsAt: null,
                endsAt: null,
            })

            const removed = await store.deleteCampaign({
                projectId,
                subjectId: 'user-1',
                campaignId: created.campaign.id,
            })
            expect(removed.kind).toBe('deleted')
            expect(await store.listCampaigns(projectId)).toEqual([])
            expect(
                await store.deleteCampaign({
                    projectId,
                    subjectId: 'user-1',
                    campaignId: created.campaign.id,
                })
            ).toEqual({ kind: 'not_found' })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('assigns a post to a campaign, honors the opt-out and unassigns on delete', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publication } = await seed(database)
            await store.setProjectMarketing({ projectId, subjectId: 'user-1', enabled: true })

            const campaign = await store.createCampaign({
                projectId,
                subjectId: 'user-1',
                name: 'Autumn launch',
            })
            if (campaign.kind !== 'written') throw new Error(`Unexpected ${campaign.kind}`)

            const assigned = await store.setPostMarketing({
                projectId,
                subjectId: 'user-1',
                postId: post.id,
                campaignId: campaign.campaign.id,
                utmOptOut: false,
            })
            expect(assigned.kind).toBe('written')
            expect(await store.readPostMarketing(projectId, post.id)).toEqual({
                campaignId: campaign.campaign.id,
                campaignName: 'Autumn launch',
                utmOptOut: false,
            })

            // The dispatch read sees the mode, the campaign name and the opt-out.
            expect(await store.readDispatchMarketing(publication.id)).toEqual({
                enabled: true,
                optOut: false,
                campaignName: 'Autumn launch',
            })

            await store.setPostMarketing({
                projectId,
                subjectId: 'user-1',
                postId: post.id,
                campaignId: campaign.campaign.id,
                utmOptOut: true,
            })
            expect(await store.readDispatchMarketing(publication.id)).toEqual({
                enabled: true,
                optOut: true,
                campaignName: 'Autumn launch',
            })

            // Deleting the campaign unassigns its posts.
            await store.deleteCampaign({
                projectId,
                subjectId: 'user-1',
                campaignId: campaign.campaign.id,
            })
            expect(await store.readPostMarketing(projectId, post.id)).toEqual({
                campaignId: null,
                campaignName: null,
                utmOptOut: true,
            })
            expect(await store.readDispatchMarketing(publication.id)).toEqual({
                enabled: true,
                optOut: true,
                campaignName: null,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a campaign from another project and a missing post', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post } = await seed(database)
            const other = await store.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Other project',
                subjectId: 'user-1',
                displayName: 'Riley Chen',
            })
            const foreign = await store.createCampaign({
                projectId: other.project.id,
                subjectId: 'user-1',
                name: 'Foreign campaign',
            })
            if (foreign.kind !== 'written') throw new Error(`Unexpected ${foreign.kind}`)

            expect(
                await store.setPostMarketing({
                    projectId,
                    subjectId: 'user-1',
                    postId: post.id,
                    campaignId: foreign.campaign.id,
                    utmOptOut: false,
                })
            ).toEqual({ kind: 'invalid_campaign' })

            expect(
                await store.setPostMarketing({
                    projectId,
                    subjectId: 'user-1',
                    postId: 'missing-post',
                    campaignId: null,
                    utmOptOut: false,
                })
            ).toEqual({ kind: 'not_found' })

            // Campaign writes scoped to a project do not see the other project's rows.
            expect(
                await store.updateCampaign({
                    projectId,
                    subjectId: 'user-1',
                    campaignId: foreign.campaign.id,
                    name: 'Stolen',
                })
            ).toEqual({ kind: 'not_found' })
            expect(await store.listCampaigns(projectId)).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('composes the tracked dispatch content the worker sends, and respects the opt-out', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publication } = await seed(database)
            // The frozen snapshot stored with the pinned revision decides
            // tracking at dispatch: the worker recomposes the target
            // content with the provider id as utm_source from that
            // snapshot — only when the mode was on and the post had not
            // opted out at pin time.
            const targetContent = {
                text: 'Read more at https://example.test/launch.',
                link: 'https://example.test/card',
                thread: [{ text: 'Details: https://example.test/details' }],
                media: [{ id: 'asset-1', role: 'image' }],
            }
            const composeDispatchContent = (
                dispatch: Awaited<ReturnType<typeof store.readDispatchMarketing>>
            ) =>
                dispatch !== null && dispatch.enabled && !dispatch.optOut
                    ? trackTargetContent(
                          targetContent,
                          {
                              source: 'mastodon',
                              medium: 'social',
                              campaign: dispatch.campaignName,
                          },
                          dispatchProfile
                      )
                    : targetContent

            // Mode off: the dispatch read says so and nothing is composed.
            const off = await store.readDispatchMarketing(publication.id)
            expect(off).toEqual({ enabled: false, optOut: false, campaignName: null })
            expect(composeDispatchContent(off)).toEqual(targetContent)

            await store.setProjectMarketing({ projectId, subjectId: 'user-1', enabled: true })
            const campaign = await store.createCampaign({
                projectId,
                subjectId: 'user-1',
                name: 'Autumn launch',
            })
            if (campaign.kind !== 'written') throw new Error(`Unexpected ${campaign.kind}`)
            await store.setPostMarketing({
                projectId,
                subjectId: 'user-1',
                postId: post.id,
                campaignId: campaign.campaign.id,
                utmOptOut: false,
            })

            const dispatch = await store.readDispatchMarketing(publication.id)
            expect(dispatch).toEqual({
                enabled: true,
                optOut: false,
                campaignName: 'Autumn launch',
            })
            expect(composeDispatchContent(dispatch)).toEqual({
                text: 'Read more at https://example.test/launch?utm_source=mastodon&utm_medium=social&utm_campaign=Autumn+launch.',
                link: 'https://example.test/card?utm_source=mastodon&utm_medium=social&utm_campaign=Autumn+launch',
                thread: [
                    {
                        text: 'Details: https://example.test/details?utm_source=mastodon&utm_medium=social&utm_campaign=Autumn+launch',
                    },
                ],
                media: [{ id: 'asset-1', role: 'image' }],
            })
            // The stored content is untouched: the walk is immutable.
            expect(targetContent.text).toBe('Read more at https://example.test/launch.')

            // A link that already carries utm_* keeps its own parameters.
            const alreadyTracked = trackTargetContent(
                { text: 'See https://example.test/a?utm_source=newsletter' },
                { source: 'mastodon', medium: 'social', campaign: 'Autumn launch' },
                dispatchProfile
            )
            expect(alreadyTracked).toEqual({
                text: 'See https://example.test/a?utm_source=newsletter',
            })

            // The per-post opt-out beats the project mode: no snapshot is
            // frozen for an opted-out post, so nothing is composed.
            await store.setPostMarketing({
                projectId,
                subjectId: 'user-1',
                postId: post.id,
                campaignId: campaign.campaign.id,
                utmOptOut: true,
            })
            const optedOut = await store.readDispatchMarketing(publication.id)
            expect(optedOut).toEqual({
                enabled: true,
                optOut: true,
                campaignName: 'Autumn launch',
            })
            expect(composeDispatchContent(optedOut)).toEqual(targetContent)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('preserves the tracking opt-out when a post is duplicated', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post } = await seed(database)
            await store.setProjectMarketing({ projectId, subjectId: 'user-1', enabled: true })
            await store.setPostMarketing({
                projectId,
                subjectId: 'user-1',
                postId: post.id,
                campaignId: null,
                utmOptOut: true,
            })

            const duplicated = await store.duplicatePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
            })
            expect(duplicated.kind).toBe('duplicated')
            if (duplicated.kind !== 'duplicated') throw new Error('The post was not duplicated')
            // The copy starts opted out too: duplicating never silently
            // re-enables tracking on its links.
            expect(await store.readPostMarketing(projectId, duplicated.post.id)).toEqual({
                campaignId: null,
                campaignName: null,
                utmOptOut: true,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('combines the campaign and assignee filters as an intersection', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publication } = await seed(database)
            await store.setProjectMarketing({ projectId, subjectId: 'user-1', enabled: true })
            // A second teammate to assign the post to, as the access layer would have one.
            await database.sql
                .statement(
                    `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
                     values ('actor-user-2', ?1, 'human', 'user-2', 'Bo Mercer', ?2, ?2)`
                )
                .run(projectId, now)
            const campaign = await store.createCampaign({
                projectId,
                subjectId: 'user-1',
                name: 'Autumn launch',
            })
            if (campaign.kind !== 'written') throw new Error(`Unexpected ${campaign.kind}`)
            const otherCampaign = await store.createCampaign({
                projectId,
                subjectId: 'user-1',
                name: 'Winter launch',
            })
            if (otherCampaign.kind !== 'written')
                throw new Error(`Unexpected ${otherCampaign.kind}`)
            await store.setPostMarketing({
                projectId,
                subjectId: 'user-1',
                postId: post.id,
                campaignId: campaign.campaign.id,
                utmOptOut: false,
            })
            const assigned = await store.setPostAssignee({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                assigneeUserId: 'user-2',
            })
            if (assigned.kind !== 'assigned') throw new Error(`Unexpected ${assigned.kind}`)

            // The queue sort and the updated sort number their parameters
            // differently, so both filter positions are exercised.
            for (const sort of ['queue', 'updated_desc'] as const) {
                const both = await store.listPublicationSummaryPage(projectId, 'user-1', {
                    campaignId: campaign.campaign.id,
                    assigneeUserId: 'user-2',
                    sort,
                })
                expect(both?.publications.map(item => item.id)).toEqual([publication.id])
                expect(both?.summary?.total).toBe(1)

                // One leg matching is not enough: the filters intersect.
                const wrongAssignee = await store.listPublicationSummaryPage(projectId, 'user-1', {
                    campaignId: campaign.campaign.id,
                    assigneeUserId: 'user-1',
                    sort,
                })
                expect(wrongAssignee?.publications).toHaveLength(0)
                expect(wrongAssignee?.summary?.total).toBe(0)
                const wrongCampaign = await store.listPublicationSummaryPage(projectId, 'user-1', {
                    campaignId: otherCampaign.campaign.id,
                    assigneeUserId: 'user-2',
                    sort,
                })
                expect(wrongCampaign?.publications).toHaveLength(0)
                expect(wrongCampaign?.summary?.total).toBe(0)
            }
        } finally {
            await closeTestDatabase(database)
        }
    })
})
