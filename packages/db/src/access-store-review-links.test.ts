import { describe, expect, it } from 'bun:test'

import { createAccessStore } from './index'
import { createManualStore } from './manual-store'
import { closeTestDatabase, openTestDatabase } from './testing'

// A review link depends on its creator's edit right, so the link must die when
// that right does. Each access change revokes the outstanding links of the
// members it affects, in the same transaction, with an audit event that
// carries the reason. Rights are re-evaluated live, so a member who keeps the
// edit right through another path (a team grant) keeps their links. The
// approval-policy switch no longer gates a link: a client decision never
// decides a team approval request.

const start = 1_800_000_000_000

async function fixture() {
    let now = start
    const database = (await openTestDatabase()).database
    await database.sql.exec(`
        insert into "user" (id, name, email, email_verified, created_at, updated_at)
        values
            ('owner', 'Project Owner', 'owner@postdot.local', 0, 1, 1),
            ('author', 'Post Author', 'author@postdot.local', 0, 2, 2),
            ('sharer', 'Link Sharer', 'sharer@postdot.local', 0, 3, 3),
            ('sharer2', 'Second Sharer', 'sharer2@postdot.local', 0, 4, 4)
        ;
    `)
    const access = createAccessStore(database, { now: () => now })
    await access.claimFirstAccount({ userId: 'owner' })
    const workspace = await access.getDefaultWorkspace()
    if (workspace === null) throw new Error('The default workspace was not created')
    await database.sql.exec(
        `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
         values
             ('instance-membership:author', 'author', 'member', 'enabled', 2, 2),
             ('instance-membership:sharer', 'sharer', 'member', 'enabled', 3, 3),
             ('instance-membership:sharer2', 'sharer2', 'member', 'enabled', 4, 4)`
    )
    for (const userId of ['author', 'sharer', 'sharer2']) {
        await database.sql
            .statement(
                `insert into member (id, organization_id, user_id, role, created_at)
                 values (?1, ?2, ?3, 'member', 2)`
            )
            .run(`workspace-member:${userId}`, workspace.organizationId, userId)
    }

    const manualStore = createManualStore(database, {
        now: () => now,
        createId: (() => {
            let sequence = 0
            return () => `test-id-${++sequence}`
        })(),
    })
    const created = await manualStore.createProject({
        name: 'Review project',
        subjectId: 'owner',
        displayName: 'Project Owner',
        workspaceId: workspace.id,
    })
    if (created === null) throw new Error('The project was not created')
    const projectId = created.project.id
    await access.ensureProjectOwnerMembership({ projectId, userId: 'owner' })
    await access.grantProjectUserAccess({ projectId, userId: 'author', role: 'editor' })
    await access.grantProjectUserAccess({ projectId, userId: 'sharer', role: 'editor' })
    await access.grantProjectUserAccess({ projectId, userId: 'sharer2', role: 'editor' })
    const channel = await manualStore.createChannel({
        projectId,
        subjectId: 'owner',
        name: 'Review channel',
    })
    if (channel === null) throw new Error('The channel was not created')

    /** A post by the author, waiting for a decision, shared by the given member. */
    const sharePost = async (title: string, subjectId: string) => {
        const post = await manualStore.createPost({
            projectId,
            subjectId: 'author',
            title,
            sourceContent: {
                body: { text: `Body of ${title}.`, format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        })
        if (post === null) throw new Error('The post was not created')
        const publicationId = post.publications[0]!.id
        const request = await manualStore.submitPublicationForApproval({
            projectId,
            publicationId,
            subjectId: 'author',
            expectedDraftRevision: 1,
            proposedScheduledAt: now + 60 * 60 * 1_000,
        })
        if (request === null) throw new Error('The request was not submitted')
        const shared = await manualStore.createPublicationReviewLink({
            projectId,
            publicationId,
            requestId: request.id,
            subjectId,
            reviewerName: 'Camille Roux',
            expiresInDays: 7,
        })
        if (shared === null) throw new Error('The link was not created')
        return { publicationId, requestId: request.id, ...shared }
    }

    const linkRow = async (linkId: string) =>
        await database.sql
            .statement<{
                readonly revokedAt: number | null
                readonly revokedByActorId: string | null
                readonly decision: string | null
            }>(
                `select revoked_at as revokedAt, revoked_by_actor_id as revokedByActorId, decision
                 from publication_approval_review_links where id = ?1`
            )
            .get(linkId)

    const revocationEvents = async (publicationId: string) =>
        await database.sql
            .statement<{ readonly action: string; readonly metadataJson: string }>(
                `select action, metadata_json as metadataJson from audit_events
                 where project_id = ?1 and entity_id = ?2 and action = 'publication.review_link_revoked'
                 order by created_at, id`
            )
            .all(projectId, publicationId)

    /** A team of the workspace with the given members. */
    const seedTeam = async (teamId: string, userIds: readonly string[]) => {
        await database.sql
            .statement(
                `insert into team (id, name, member_count, organization_id, created_at, updated_at)
                 values (?1, ?1, ?2, ?3, 1, 1)`
            )
            .run(teamId, userIds.length, workspace.organizationId)
        for (const userId of userIds) {
            await database.sql
                .statement(
                    `insert into team_member (id, team_id, user_id, created_at)
                     values (?1, ?2, ?3, 1)`
                )
                .run(`team-member:${teamId}:${userId}`, teamId, userId)
        }
    }

    return {
        database,
        access,
        manualStore,
        projectId,
        workspace,
        sharePost,
        linkRow,
        revocationEvents,
        seedTeam,
        advance: (milliseconds: number) => {
            now += milliseconds
        },
    }
}

describe('review link revocation on access loss', () => {
    it('keeps outstanding links when only the approval right is switched off', async () => {
        const f = await fixture()
        try {
            const shared = await f.sharePost('Policy switch', 'sharer')
            await f.access.updateProjectMemberApprovalPolicy({
                projectId: f.projectId,
                userId: 'sharer',
                canApprove: false,
                actorUserId: 'owner',
            })

            // A client decision never decides a team approval request, so the
            // approval-policy switch no longer gates a link and its loss revokes
            // nothing: the sharer still holds the edit right the link depends on.
            const row = await f.linkRow(shared.link.id)
            expect(row?.revokedAt).toBeNull()
            expect(row?.decision).toBeNull()
            expect(await f.revocationEvents(shared.publicationId)).toHaveLength(0)
            // The reviewer can still open the post and decide through the link.
            expect(await f.manualStore.loadPublicationReviewLinkView(shared.token)).toMatchObject({
                state: 'ready',
            })
            const decidedByLink = await f.manualStore.decidePublicationReviewLink({
                token: shared.token,
                decision: 'approved',
            })
            expect(decidedByLink).toBe('approved')
            // The decision names the member who shared the link, so the notification projections
            // reach that member and the post's author without guessing from the deciding actor.
            const sharerActor = await f.database.sql
                .statement<{ readonly id: string }, [string, string]>(
                    'select id from actors where project_id = ?1 and subject_id = ?2'
                )
                .get(f.projectId, 'sharer')
            const decided = await f.database.sql
                .statement<{ readonly metadataJson: string | null }, [string]>(
                    `select metadata_json as metadataJson from audit_events
                     where project_id = ?1 and action = 'publication.review_link_decided'`
                )
                .get(f.projectId)
            expect(JSON.parse(decided!.metadataJson!)).toMatchObject({
                reviewerName: 'Camille Roux',
                decision: 'approved',
                sharedByActorId: sharerActor!.id,
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('revokes outstanding links when the role is lowered below editor', async () => {
        const f = await fixture()
        try {
            const shared = await f.sharePost('Role lowering', 'sharer')
            await f.access.grantProjectUserAccess({
                projectId: f.projectId,
                userId: 'sharer',
                role: 'viewer',
                actorUserId: 'owner',
            })

            expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
            const events = await f.revocationEvents(shared.publicationId)
            expect(events).toHaveLength(1)
            expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
                reason: 'role_lowered',
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('revokes outstanding links when the member is removed from the project', async () => {
        const f = await fixture()
        try {
            const shared = await f.sharePost('Project removal', 'sharer')
            expect(await f.access.removeProjectUserAccess(f.projectId, 'sharer', 'owner')).toBe(
                true
            )

            expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
            const events = await f.revocationEvents(shared.publicationId)
            expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
                reason: 'removed_from_project',
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('keeps the link when the edit right survives through a team grant', async () => {
        const f = await fixture()
        try {
            await f.seedTeam('team-survives', ['sharer'])
            await f.access.grantProjectTeamAccess({
                projectId: f.projectId,
                teamId: 'team-survives',
                role: 'editor',
            })
            const shared = await f.sharePost('Team survival', 'sharer')

            // The direct grant goes away, but the team grant still carries
            // the edit right, so the link keeps working.
            expect(await f.access.removeProjectUserAccess(f.projectId, 'sharer', 'owner')).toBe(
                true
            )
            expect((await f.linkRow(shared.link.id))?.revokedAt).toBeNull()
            expect(await f.revocationEvents(shared.publicationId)).toHaveLength(0)
            expect(await f.manualStore.loadPublicationReviewLinkView(shared.token)).toMatchObject({
                state: 'ready',
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('revokes team-granted links when the team grant is removed', async () => {
        const f = await fixture()
        try {
            // The second sharer holds the project only through the team.
            await f.access.removeProjectUserAccess(f.projectId, 'sharer2', 'owner')
            await f.seedTeam('team-removed', ['sharer2'])
            await f.access.grantProjectTeamAccess({
                projectId: f.projectId,
                teamId: 'team-removed',
                role: 'editor',
            })
            const shared = await f.sharePost('Team grant removal', 'sharer2')

            expect(
                await f.access.removeProjectTeamAccess(f.projectId, 'team-removed', 'owner')
            ).toBe(true)
            expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
            const events = await f.revocationEvents(shared.publicationId)
            expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
                reason: 'team_grant_removed',
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('revokes outstanding links in every project when the user is disabled', async () => {
        const f = await fixture()
        try {
            const first = await f.sharePost('Disabled first', 'sharer')
            const second = await f.sharePost('Disabled second', 'sharer')

            await f.access.updateInstanceMembership({
                actorUserId: 'owner',
                userId: 'sharer',
                state: 'disabled',
            })

            expect((await f.linkRow(first.link.id))?.revokedAt).not.toBeNull()
            expect((await f.linkRow(second.link.id))?.revokedAt).not.toBeNull()
            for (const shared of [first, second]) {
                const events = await f.revocationEvents(shared.publicationId)
                expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
                    reason: 'user_disabled',
                })
            }
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('revokes outstanding links when the workspace membership is removed', async () => {
        const f = await fixture()
        try {
            const shared = await f.sharePost('Workspace removal', 'sharer')
            // The Better Auth removal has committed; the route now revokes in
            // its own transaction, exactly like this call.
            await f.database.sql.statement('delete from member where user_id = ?1').run('sharer')
            await f.access.revokeReviewLinksAfterAccessLoss({
                userIds: ['sharer'],
                reason: 'removed_from_workspace',
                actorUserId: 'owner',
            })

            expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
            const events = await f.revocationEvents(shared.publicationId)
            expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
                reason: 'removed_from_workspace',
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('revokes outstanding links when the team membership is removed', async () => {
        const f = await fixture()
        try {
            await f.access.removeProjectUserAccess(f.projectId, 'sharer2', 'owner')
            await f.seedTeam('team-membership', ['sharer2'])
            await f.access.grantProjectTeamAccess({
                projectId: f.projectId,
                teamId: 'team-membership',
                role: 'editor',
            })
            const shared = await f.sharePost('Team membership removal', 'sharer2')

            await f.database.sql
                .statement('delete from team_member where user_id = ?1')
                .run('sharer2')
            await f.access.revokeReviewLinksAfterAccessLoss({
                userIds: ['sharer2'],
                reason: 'team_membership_removed',
                actorUserId: 'owner',
            })

            expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
            const events = await f.revocationEvents(shared.publicationId)
            expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
                reason: 'team_membership_removed',
            })
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('leaves a decided link untouched', async () => {
        const f = await fixture()
        try {
            const shared = await f.sharePost('Decided link', 'sharer')
            expect(
                await f.manualStore.decidePublicationReviewLink({
                    token: shared.token,
                    decision: 'approved',
                })
            ).toBe('approved')

            await f.access.grantProjectUserAccess({
                projectId: f.projectId,
                userId: 'sharer',
                role: 'viewer',
                actorUserId: 'owner',
            })

            const row = await f.linkRow(shared.link.id)
            expect(row?.revokedAt).toBeNull()
            expect(row?.decision).toBe('approved')
            expect(await f.revocationEvents(shared.publicationId)).toHaveLength(0)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('leaves an expired link untouched', async () => {
        const f = await fixture()
        try {
            const shared = await f.sharePost('Expired link', 'sharer')
            f.advance(8 * 24 * 60 * 60 * 1_000)

            await f.access.grantProjectUserAccess({
                projectId: f.projectId,
                userId: 'sharer',
                role: 'viewer',
                actorUserId: 'owner',
            })

            expect((await f.linkRow(shared.link.id))?.revokedAt).toBeNull()
            expect(await f.revocationEvents(shared.publicationId)).toHaveLength(0)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('leaves the links of members who keep their rights untouched', async () => {
        const f = await fixture()
        try {
            const affected = await f.sharePost('Affected member', 'sharer')
            const unaffected = await f.sharePost('Unaffected member', 'sharer2')

            expect(await f.access.removeProjectUserAccess(f.projectId, 'sharer', 'owner')).toBe(
                true
            )

            expect((await f.linkRow(affected.link.id))?.revokedAt).not.toBeNull()
            expect((await f.linkRow(unaffected.link.id))?.revokedAt).toBeNull()
            expect(await f.revocationEvents(unaffected.publicationId)).toHaveLength(0)
        } finally {
            await closeTestDatabase(f.database)
        }
    })
})
