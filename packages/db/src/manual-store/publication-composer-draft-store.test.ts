import { describe, expect, it } from 'bun:test'

import { createManualStore } from '../manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const now = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    const store = createManualStore(database, { now: () => now })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Composer recovery project',
        subjectId: 'user-1',
        displayName: 'Postdot Operator',
    })
    return { database, project, store }
}

async function createPostFixture() {
    const fixture = await createFixture()
    const channel = (await fixture.store.createChannel({
        projectId: fixture.project.project.id,
        subjectId: 'user-1',
        name: 'Promotion channel',
    }))!
    const draftContent = (postContent: string, postTitle = '') => ({
        ...content(postContent),
        postTitle,
        publicationTargets: [
            {
                channelId: channel.id,
                content: '',
                deliveryMode: 'manual' as const,
                id: 'target-1',
                scheduledAt: '',
            },
        ],
    })
    const createPost = (
        text: string,
        composerDraft?: { expectedRevision: number; expectedDraftId: string },
        scheduled = false
    ) =>
        fixture.store.createPost({
            projectId: fixture.project.project.id,
            subjectId: 'user-1',
            composerDraft,
            sourceContent: { body: { text, format: 'plain_text' as const }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    ...(scheduled
                        ? { scheduledAt: now + 86_400_000, deliveryMode: 'manual' as const }
                        : {}),
                },
            ],
        })
    const postCount = async () =>
        (
            await fixture.database.sql
                .statement<{ readonly count: number }>('select count(*) as count from posts')
                .get()
        )?.count
    return { ...fixture, channel, draftContent, createPost, postCount }
}

function content(postContent: string) {
    return {
        activePublicationTabId: 'shared',
        customizedContentTargetIds: [],
        customizedTargetIds: [],
        defaultDeliveryMode: 'manual' as const,
        defaultScheduledAt: '',
        postContent,
        postTitle: '',
        publicationTagIds: [],
        publicationTargets: [
            {
                channelId: 'channel-1',
                content: '',
                deliveryMode: 'manual' as const,
                id: 'target-1',
                scheduledAt: '',
            },
        ],
        sourceMedia: [],
    }
}

describe('publication composer draft store', () => {
    it('persists one revisioned recovery point per project actor', async () => {
        const fixture = await createFixture()

        try {
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toBeNull()

            const created = await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: content('First recovery copy'),
            })
            expect(created).toMatchObject({
                projectId: fixture.project.project.id,
                revision: 1,
                content: content('First recovery copy'),
                createdAt: now,
                updatedAt: now,
            })

            const unchanged = await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 1,
                content: content('First recovery copy'),
            })
            expect(unchanged?.revision).toBe(1)

            const updated = await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 1,
                content: content('Second recovery copy'),
            })
            expect(updated).toMatchObject({ revision: 2, content: content('Second recovery copy') })

            await expect(
                fixture.store.savePublicationComposerDraft({
                    projectId: fixture.project.project.id,
                    subjectId: 'user-1',
                    expectedRevision: 1,
                    content: content('Stale recovery copy'),
                })
            ).rejects.toThrow('changed after revision 1')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('persists title-only articles without relaxing empty draft rejection', async () => {
        const fixture = await createFixture()
        try {
            const draft = { ...content(''), postTitle: 'Article outline' }
            await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: draft,
            })
            expect(
                (
                    await fixture.store.getPublicationComposerDraft(
                        fixture.project.project.id,
                        'user-1'
                    )
                )?.content
            ).toEqual(draft)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rejects empty recovery points and discards the current one', async () => {
        const fixture = await createFixture()

        try {
            await expect(
                fixture.store.savePublicationComposerDraft({
                    projectId: fixture.project.project.id,
                    subjectId: 'user-1',
                    expectedRevision: 0,
                    content: content(''),
                })
            ).rejects.toThrow('must include content')

            await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: content('Keep this until discard'),
            })
            expect(
                await fixture.store.deletePublicationComposerDraft({
                    projectId: fixture.project.project.id,
                    subjectId: 'user-1',
                })
            ).toBe(true)
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toBeNull()
            expect(
                await fixture.store.deletePublicationComposerDraft({
                    projectId: fixture.project.project.id,
                    subjectId: 'user-1',
                })
            ).toBe(false)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})

it('refuses stale discard and reused revisions after the draft was recreated', async () => {
    const { database, project, store } = await createFixture()
    try {
        const input = { projectId: project.project.id, subjectId: 'user-1' }
        const first = (await store.savePublicationComposerDraft({
            ...input,
            expectedRevision: 0,
            content: content('First tab'),
        }))!
        const newer = (await store.savePublicationComposerDraft({
            ...input,
            expectedRevision: 1,
            expectedDraftId: first.id,
            content: content('Second tab'),
        }))!
        await expect(
            store.deletePublicationComposerDraft({
                ...input,
                expectedRevision: first.revision,
                expectedDraftId: first.id,
            })
        ).rejects.toThrow('changed before it could be discarded')
        expect(await store.getPublicationComposerDraft(input.projectId, input.subjectId)).toEqual(
            newer
        )
        expect(
            await store.deletePublicationComposerDraft({
                ...input,
                expectedRevision: newer.revision,
                expectedDraftId: newer.id,
            })
        ).toBe(true)
        const recreated = (await store.savePublicationComposerDraft({
            ...input,
            expectedRevision: 0,
            content: content('Recreated draft'),
        }))!
        expect(recreated.revision).toBe(first.revision)
        expect(recreated.id).not.toBe(first.id)
        await expect(
            store.savePublicationComposerDraft({
                ...input,
                expectedRevision: first.revision,
                expectedDraftId: first.id,
                content: content('Stale overwrite'),
            })
        ).rejects.toThrow('replaced in another session')
        await expect(
            store.deletePublicationComposerDraft({
                ...input,
                expectedRevision: first.revision,
                expectedDraftId: first.id,
            })
        ).rejects.toThrow('changed before it could be discarded')
        expect(await store.getPublicationComposerDraft(input.projectId, input.subjectId)).toEqual(
            recreated
        )
    } finally {
        await closeTestDatabase(database)
    }
})

describe('composer draft promotion on createPost', () => {
    it('consumes the named autosave draft when the post is created', async () => {
        const fixture = await createPostFixture()
        try {
            const draft = (await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: fixture.draftContent('Promoted text'),
            }))!
            const created = await fixture.createPost('Promoted text', {
                expectedRevision: draft.revision,
                expectedDraftId: draft.id,
            })
            expect(created?.post.id).toBeDefined()
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toBeNull()
            expect(await fixture.postCount()).toBe(1)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('creates without consuming when the named revision is stale, keeping the newer draft', async () => {
        const fixture = await createPostFixture()
        try {
            const first = (await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: fixture.draftContent('First tab text'),
            }))!
            const newer = (await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: first.revision,
                expectedDraftId: first.id,
                content: fixture.draftContent('Second tab text'),
            }))!
            // The older tab's post is created, but consumption needs an exact match:
            // the newer recovery draft from the other tab survives untouched.
            const created = await fixture.createPost('First tab text', {
                expectedRevision: first.revision,
                expectedDraftId: first.id,
            })
            expect(created?.post.id).toBeDefined()
            expect(await fixture.postCount()).toBe(1)
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toEqual(newer)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('keeps the autosave draft when creation does not name it, even for the same content', async () => {
        const fixture = await createPostFixture()
        try {
            const draft = (await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: fixture.draftContent('Promoted text'),
            }))!
            await fixture.createPost('Promoted text', undefined, true)
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toEqual(draft)
            expect(await fixture.postCount()).toBe(1)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('creates from a stale pointer after another tab consumed the draft', async () => {
        const fixture = await createPostFixture()
        try {
            const draft = (await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: fixture.draftContent('Shared composition'),
            }))!
            const pointer = {
                expectedRevision: draft.revision,
                expectedDraftId: draft.id,
            }
            // Tab A schedules the shared composition, consuming the autosave draft.
            await fixture.createPost('Shared composition', pointer, true)
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toBeNull()
            // Tab B still holds the consumed pointer: its creation proceeds instead
            // of failing forever on a draft that is already gone.
            const secondTab = await fixture.createPost('Shared composition', pointer, true)
            expect(secondTab?.post.id).toBeDefined()
            expect(await fixture.postCount()).toBe(2)
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('treats discarding an absent draft as a no-op, even with a stale pointer', async () => {
        const fixture = await createPostFixture()
        try {
            const draft = (await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: fixture.draftContent('Shared composition'),
            }))!
            await fixture.createPost('Shared composition', {
                expectedRevision: draft.revision,
                expectedDraftId: draft.id,
            })
            // Tab B's Start over names the consumed draft: already gone, so a no-op.
            expect(
                await fixture.store.deletePublicationComposerDraft({
                    projectId: fixture.project.project.id,
                    subjectId: 'user-1',
                    expectedRevision: draft.revision,
                    expectedDraftId: draft.id,
                })
            ).toBe(false)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('keeps an unrelated in-progress draft when different content is created', async () => {
        const fixture = await createPostFixture()
        try {
            await fixture.store.savePublicationComposerDraft({
                projectId: fixture.project.project.id,
                subjectId: 'user-1',
                expectedRevision: 0,
                content: fixture.draftContent('Still being written'),
            })
            await fixture.createPost('A different post')
            expect(
                await fixture.store.getPublicationComposerDraft(
                    fixture.project.project.id,
                    'user-1'
                )
            ).not.toBeNull()
            expect(await fixture.postCount()).toBe(1)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
