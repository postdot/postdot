import { expect, it } from 'bun:test'

import { createManualStore } from './manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'
import { createWorkspaceActorStore } from './workspace-actor-store'
import {
    createWorkspaceChannelStore,
    type ChannelAccessPolicy,
    type WorkspaceChannelContext,
} from './workspace-channel-store'

async function fixture() {
    const database = (await openTestDatabase()).database
    const workspaceId = await seedTestWorkspace(database, 'workspace')
    // Monday 2026-01-05, 08:00 in Paris.
    const now = Date.UTC(2026, 0, 5, 7, 0)
    const manual = createManualStore(database, { now: () => now })
    const created = await manual.createProject({
        name: 'Planned project',
        subjectId: 'operator',
        displayName: 'Operator',
        workspaceId,
    })
    const channel = (await manual.createChannel({
        projectId: created.project.id,
        subjectId: 'operator',
        name: 'Main channel',
    }))!
    // The approval switches from #495: author-1 needs approval for scheduled
    // work; approver-1 may approve; plain-1 may not.
    for (const [userId, canApprove, requiresApproval] of [
        ['author-1', 0, 1],
        ['approver-1', 1, 0],
        ['plain-1', 0, 0],
    ] as const) {
        await database.sql
            .statement('insert into "user" (id, name, email, email_verified) values (?,?,?,1)')
            .run(userId, userId, `${userId}@postdot.test`)
        await database.sql
            .statement(
                'insert into "project_user_grants" (id, project_id, user_id, role, can_approve, requires_approval) values (?,?,?,' +
                    "'editor',?,?)"
            )
            .run(`grant-${userId}`, created.project.id, userId, canApprove, requiresApproval)
        await database.sql
            .statement(
                'insert into "actors" (id, project_id, kind, subject_id, display_name) values (?,?,?,?,?)'
            )
            .run(`actor-${userId}`, created.project.id, 'human', userId, userId)
    }
    const store = createWorkspaceChannelStore(database, { now: () => now })
    const actor = (await createWorkspaceActorStore(database).ensureFromProjectActor({
        workspaceId,
        projectActorId: created.actor.id,
    }))!
    const authorization: ChannelAccessPolicy = {
        async authorizeProject(id) {
            return id === created.project.id
        },
        async authorizeProjects(ids) {
            return new Map(ids.map(id => [id, id === created.project.id]))
        },
        async authorizeWorkspace(id, action) {
            return id === workspaceId && action === 'manage_channels'
        },
        async authorizeSharing(ids) {
            return ids.every(id => id === created.project.id)
        },
    }
    const ctx: WorkspaceChannelContext = {
        actorId: actor.id,
        authorization,
        contextProjectId: created.project.id,
    }
    const create = (
        subjectId: string,
        extra: { scheduledAt?: number | null; planned?: boolean; title?: string } = {}
    ) =>
        manual.createPost({
            projectId: created.project.id,
            subjectId,
            title: extra.title ?? 'A post',
            sourceContent: {
                body: { format: 'plain_text', text: 'Body copy for the fleet' },
                media: [],
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: extra.scheduledAt,
                    planned: extra.planned,
                },
            ],
        })
    const revisionOf = async (publicationId: string) =>
        (await database.sql
            .statement<{ revision: number }, [string]>(
                'select revision from publication_working_drafts where publication_id=?'
            )
            .get(publicationId))!.revision
    return {
        database,
        manual,
        project: created.project,
        channel,
        store,
        ctx,
        now,
        create,
        revisionOf,
        mondayNineParis: Date.UTC(2026, 0, 5, 8, 0),
    }
}

it('creates a planned publication that is dated, has no job, and skips cadence and approval gates', async () => {
    const f = await fixture()
    try {
        // Even a member who needs approval may plan: nothing publishes.
        const created = await f.create('author-1', {
            scheduledAt: f.mondayNineParis,
            planned: true,
        })
        const publication = created!.publications[0]!
        expect(publication.state).toBe('planned')
        expect(publication.scheduledAt).toBe(f.mondayNineParis)
        const jobs = await f.database.sql
            .statement<{ readonly n: number }, [string]>(
                'select count(*) as n from jobs where publication_id=?'
            )
            .get(publication.id)
        expect(jobs!.n).toBe(0)
        // A planned time counts nowhere: the daily limit of one, already spent
        // by a second planned post at noon that day, does not refuse a third.
        await f.store.configureCadence(f.ctx, {
            channelId: f.channel.id,
            expectedRevision: 0,
            timeZone: 'Europe/Paris',
            dailyMax: 1,
            weeklyMax: null,
            minimumIntervalMs: null,
        })
        const noon = await f.create('author-1', {
            scheduledAt: f.mondayNineParis + 6 * 3600000,
            planned: true,
        })
        expect(noon!.publications[0]!.state).toBe('planned')
        const plannedCount = await f.database.sql
            .statement<{ readonly n: number }, [string]>(
                "select count(*) as n from publications where channel_id=? and state='planned'"
            )
            .get(f.channel.id)
        expect(plannedCount!.n).toBe(2)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('refuses a planned publication without a time', async () => {
    const f = await fixture()
    try {
        await expect(f.create('author-1', { planned: true })).rejects.toMatchObject({
            code: 'invalid_input',
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('plans from a draft, reschedules while planned, and confirms through the approval policy', async () => {
    const f = await fixture()
    try {
        const draft = (await f.create('author-1'))!.publications[0]!
        expect(draft.state).toBe('draft')
        const promote = async (subjectId: string, extra: object) =>
            f.manual.promotePublicationDraft({
                projectId: f.project.id,
                subjectId,
                publicationId: draft.id,
                expectedRevision: await f.revisionOf(draft.id),
                ...extra,
            })
        const planned = await promote('author-1', {
            scheduledAt: f.mondayNineParis,
            planned: true,
        })
        expect(planned!.state).toBe('planned')
        const rescheduled = await promote('author-1', {
            scheduledAt: f.mondayNineParis + 86400000,
            planned: true,
        })
        expect(rescheduled!.state).toBe('planned')
        expect(rescheduled!.scheduledAt).toBe(f.mondayNineParis + 86400000)
        // The author cannot confirm their own planned post past their gate…
        await expect(promote('author-1', {})).rejects.toMatchObject({
            code: 'approval_required',
        })
        // …nor can a member without the approving switch…
        await expect(promote('plain-1', {})).rejects.toMatchObject({
            code: 'approval_required',
        })
        // …but an approver confirming somebody else's planned post is the
        // approval the author's policy asks for.
        const confirmed = await promote('approver-1', {})
        expect(confirmed!.state).toBe('scheduled')
        expect(confirmed!.scheduledAt).toBe(f.mondayNineParis + 86400000)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('applies cadence limits when a planned post is confirmed', async () => {
    const f = await fixture()
    try {
        await f.store.configureCadence(f.ctx, {
            channelId: f.channel.id,
            expectedRevision: 0,
            timeZone: 'Europe/Paris',
            dailyMax: 1,
            weeklyMax: null,
            minimumIntervalMs: null,
        })
        // The day's one slot is already spent by a scheduled post at noon.
        await f.create('operator', { scheduledAt: f.mondayNineParis + 4 * 3600000 })
        const planned = (await f.create('operator', {
            scheduledAt: f.mondayNineParis + 2 * 3600000,
            planned: true,
        }))!.publications[0]!
        await expect(
            f.manual.promotePublicationDraft({
                projectId: f.project.id,
                subjectId: 'operator',
                publicationId: planned.id,
                expectedRevision: await f.revisionOf(planned.id),
            })
        ).rejects.toThrow('Channel cadence')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('moves a planned publication through the scheduling path and keeps it planned', async () => {
    const f = await fixture()
    try {
        await f.store.configureCadence(f.ctx, {
            channelId: f.channel.id,
            expectedRevision: 0,
            timeZone: 'Europe/Paris',
            dailyMax: 1,
            weeklyMax: null,
            minimumIntervalMs: null,
        })
        // The day's one counted slot is spent by a scheduled post at noon.
        await f.create('operator', { scheduledAt: f.mondayNineParis + 4 * 3600000 })
        const planned = (await f.create('operator', {
            scheduledAt: f.mondayNineParis + 86400000,
            planned: true,
        }))!.publications[0]!
        // A calendar drop onto the spent day moves the planned post without
        // counting against the limit and without confirming it.
        const moved = await f.manual.reschedulePublications({
            projectId: f.project.id,
            subjectId: 'operator',
            publicationIds: [planned.id],
            scheduledAt: f.mondayNineParis + 2 * 3600000,
        })
        expect(moved).toHaveLength(1)
        expect(moved![0]!.state).toBe('planned')
        expect(moved![0]!.scheduledAt).toBe(f.mondayNineParis + 2 * 3600000)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('does not let a planned publication occupy a queue slot', async () => {
    const f = await fixture()
    try {
        await f.store.configureCadence(f.ctx, {
            channelId: f.channel.id,
            expectedRevision: 0,
            timeZone: 'Europe/Paris',
            dailyMax: null,
            weeklyMax: null,
            minimumIntervalMs: null,
            slots: [{ weekday: 1, minuteOfDay: 540 }],
        })
        await f.create('operator', { scheduledAt: f.mondayNineParis, planned: true })
        const found = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 1,
        })
        expect(found!.slots).toEqual([{ at: f.mondayNineParis }])
    } finally {
        await closeTestDatabase(f.database)
    }
})
