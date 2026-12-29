import { expect, it } from 'bun:test'

import { createChannelCadenceStore } from './channel-cadence'
import { slotInstant, validateSlots } from './channel-slots'
import { createManualStore } from './manual-store'
import { closeTestDatabase, openTestDatabase } from './testing'
import { createWorkspaceActorStore } from './workspace-actor-store'
import {
    createWorkspaceChannelStore,
    type ChannelAccessPolicy,
    type WorkspaceChannelContext,
} from './workspace-channel-store'

/** Monday 2026-01-05 09:00 in Paris (CET, UTC+1) is 08:00 UTC that day. */
const parisMonday = Date.UTC(2026, 0, 5, 8, 0)
const dayMs = 86400000

async function fixture() {
    const database = (await openTestDatabase()).database
    await database.sql
        .statement('insert into organization(id,name,slug,created_at) values (?,?,?,100)')
        .run('workspace', 'workspace', 'workspace')
    await database.sql
        .statement(
            'insert into workspaces(id,organization_id,name,slug,created_at,updated_at) values (?,?,?,?,100,100)'
        )
        .run('workspace', 'workspace', 'workspace', 'workspace')
    // Monday 2026-01-05, 08:00 in Paris.
    const now = Date.UTC(2026, 0, 5, 7, 0)
    const manual = createManualStore(database, { now: () => now })
    const created = await manual.createProject({
        name: 'Slots project',
        subjectId: 'operator',
        displayName: 'Operator',
        workspaceId: 'workspace',
    })
    const channel = (await manual.createChannel({
        projectId: created.project.id,
        subjectId: 'operator',
        name: 'Main channel',
    }))!
    const second = (await manual.createChannel({
        projectId: created.project.id,
        subjectId: 'operator',
        name: 'Second channel',
    }))!
    const actor = (await createWorkspaceActorStore(database).ensureFromProjectActor({
        workspaceId: 'workspace',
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
            return id === 'workspace' && action === 'manage_channels'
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
    const store = createWorkspaceChannelStore(database, { now: () => now })
    const schedule = async (channelId: string, scheduledAt: number) =>
        (await manual.createPost({
            projectId: created.project.id,
            subjectId: 'operator',
            title: 'Slot filler',
            sourceContent: {
                body: { format: 'plain_text', text: 'Filler body' },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
        }))!.publications[0]!
    return {
        database,
        manual,
        project: created.project,
        channel,
        second,
        store,
        ctx,
        now,
        schedule,
    }
}

const configure = (
    f: Awaited<ReturnType<typeof fixture>>,
    channelId: string,
    expectedRevision: number,
    extra: {
        dailyMax?: number | null
        weeklyMax?: number | null
        minimumIntervalMs?: number | null
        slots?: readonly { weekday: number; minuteOfDay: number }[]
        timeZone?: string
    } = {}
) =>
    f.store.configureCadence(f.ctx, {
        channelId,
        expectedRevision,
        timeZone: extra.timeZone ?? 'Europe/Paris',
        dailyMax: extra.dailyMax ?? null,
        weeklyMax: extra.weeklyMax ?? null,
        minimumIntervalMs: extra.minimumIntervalMs ?? null,
        ...(extra.slots === undefined ? {} : { slots: extra.slots }),
    })

it('validates slots: range checked, duplicates removed, order normalized', () => {
    expect(
        validateSlots([
            { weekday: 3, minuteOfDay: 540 },
            { weekday: 1, minuteOfDay: 540 },
            { weekday: 1, minuteOfDay: 540 },
            { weekday: 1, minuteOfDay: 1020 },
        ])
    ).toEqual([
        { weekday: 1, minuteOfDay: 540 },
        { weekday: 1, minuteOfDay: 1020 },
        { weekday: 3, minuteOfDay: 540 },
    ])
    expect(() => validateSlots([{ weekday: 7, minuteOfDay: 0 }])).toThrow()
    expect(() => validateSlots([{ weekday: 1, minuteOfDay: 1440 }])).toThrow()
})

it('resolves local slot times across DST: the gap is skipped, the overlap takes the earlier instant', () => {
    // America/New_York springs forward on 2026-03-08: 02:30 does not exist.
    expect(
        slotInstant({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, 'America/New_York')
    ).toBeNull()
    expect(
        slotInstant({ year: 2026, month: 3, day: 15, hour: 2, minute: 30 }, 'America/New_York')
    ).toBe(Date.UTC(2026, 2, 15, 6, 30))
    // Fall back on 2026-11-01: 01:30 happens at 05:30 UTC (EDT) and 06:30 UTC (EST).
    expect(
        slotInstant({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, 'America/New_York')
    ).toBe(Date.UTC(2026, 10, 1, 5, 30))
})

it('saves slots with cadence, keeps them when omitted, and clears them with an empty list', async () => {
    const f = await fixture()
    try {
        const saved = await configure(f, f.channel.id, 0, {
            slots: [
                { weekday: 3, minuteOfDay: 540 },
                { weekday: 1, minuteOfDay: 540 },
            ],
        })
        expect(saved!.slots).toEqual([
            { weekday: 1, minuteOfDay: 540 },
            { weekday: 3, minuteOfDay: 540 },
        ])
        const kept = await configure(f, f.channel.id, saved!.revision, { dailyMax: 2 })
        expect(kept!.slots).toEqual(saved!.slots)
        const cleared = await configure(f, f.channel.id, kept!.revision, { slots: [] })
        expect(cleared!.slots).toEqual([])
        const read = await f.store.getCadence(f.ctx, f.channel.id)
        expect(read!.rules!.slots).toEqual([])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('finds the next free slot and skips slots that already hold a publication', async () => {
    const f = await fixture()
    try {
        await configure(f, f.channel.id, 0, {
            slots: [
                { weekday: 1, minuteOfDay: 540 },
                { weekday: 3, minuteOfDay: 540 },
                { weekday: 5, minuteOfDay: 540 },
            ],
        })
        const first = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 1,
        })
        expect(first).toEqual({ hasSlots: true, exhausted: false, slots: [{ at: parisMonday }] })
        await f.schedule(f.channel.id, parisMonday)
        const next = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 2,
        })
        expect(next!.slots).toEqual([
            { at: parisMonday + 2 * dayMs },
            { at: parisMonday + 4 * dayMs },
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('intersects the slots of every selected channel', async () => {
    const f = await fixture()
    try {
        await configure(f, f.channel.id, 0, {
            slots: [
                { weekday: 1, minuteOfDay: 540 },
                { weekday: 2, minuteOfDay: 540 },
            ],
        })
        await configure(f, f.second.id, 0, {
            slots: [
                { weekday: 2, minuteOfDay: 540 },
                { weekday: 3, minuteOfDay: 540 },
            ],
        })
        const both = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id, f.second.id],
            fromMs: f.now,
            count: 1,
        })
        // Tuesday is the only shared slot day.
        expect(both!.slots).toEqual([{ at: parisMonday + dayMs }])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('reports no slots and an exhausted horizon honestly', async () => {
    const f = await fixture()
    try {
        const none = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 1,
        })
        expect(none).toEqual({ hasSlots: false, exhausted: false, slots: [] })
        await configure(f, f.channel.id, 0, { slots: [{ weekday: 1, minuteOfDay: 540 }] })
        for (let week = 0; week < 8; week++)
            await f.schedule(f.channel.id, parisMonday + week * 7 * dayMs)
        const full = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 1,
        })
        expect(full).toEqual({ hasSlots: true, exhausted: true, slots: [] })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('includes the last local date when spring forward extends the search past midnight', async () => {
    const f = await fixture()
    try {
        await configure(f, f.channel.id, 0, {
            slots: [{ weekday: 2, minuteOfDay: 15 }],
        })
        // Monday 23:30 in Paris. Eight weeks later it is Tuesday 00:30.
        const result = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: Date.UTC(2026, 1, 2, 22, 30),
            count: 9,
        })
        expect(result!.slots[8]).toEqual({ at: Date.UTC(2026, 2, 30, 22, 15) })
        expect(result!.exhausted).toBe(false)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('counts posts beyond the search horizon in the final calendar week', async () => {
    const f = await fixture()
    try {
        await f.schedule(f.channel.id, parisMonday + 57 * dayMs)
        await configure(f, f.channel.id, 0, {
            weeklyMax: 1,
            slots: [{ weekday: 1, minuteOfDay: 540 }],
        })
        const result = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: parisMonday,
            count: 9,
        })
        expect(result!.slots).toHaveLength(8)
        expect(result!.exhausted).toBe(true)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('still applies cadence limits when finding slots', async () => {
    const f = await fixture()
    try {
        // One publication already planned for Monday afternoon, before limits exist.
        await f.schedule(f.channel.id, parisMonday + 4 * 3600000)
        await configure(f, f.channel.id, 0, {
            dailyMax: 1,
            slots: [
                { weekday: 1, minuteOfDay: 540 },
                { weekday: 2, minuteOfDay: 540 },
            ],
        })
        const daily = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 1,
        })
        // Monday already holds one publication, so its slot is spent.
        expect(daily!.slots).toEqual([{ at: parisMonday + dayMs }])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('respects the daily limit of a selected channel even when only its sibling defines slots', async () => {
    const f = await fixture()
    try {
        await f.schedule(f.second.id, parisMonday + 3_600_000)
        await configure(f, f.second.id, 0, { dailyMax: 1 })
        await configure(f, f.channel.id, 0, {
            slots: [
                { weekday: 1, minuteOfDay: 540 },
                { weekday: 2, minuteOfDay: 540 },
                { weekday: 2, minuteOfDay: 600 },
            ],
        })
        const result = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id, f.second.id],
            fromMs: f.now,
            count: 2,
        })
        expect(result!.slots).toEqual([
            { at: parisMonday + dayMs },
            { at: parisMonday + 7 * dayMs },
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('skips slots inside the minimum gap after the last published post', async () => {
    const f = await fixture()
    try {
        const filler = await f.schedule(f.channel.id, parisMonday)
        // The filler really published at 06:00 Paris, four hours before the slot.
        const actorRow = (await f.database.sql
            .statement<{ actorId: string }, [string]>(
                'select scheduled_by_actor_id as actorId from publications where id=?'
            )
            .get(filler.id))!
        await f.database.sql
            .statement(
                "update publications set state='published', published_at=?, published_by_actor_id=? where id=?"
            )
            .run(Date.UTC(2026, 0, 5, 5, 0), actorRow.actorId, filler.id)
        await configure(f, f.channel.id, 0, {
            minimumIntervalMs: 4 * 3600000,
            slots: [
                { weekday: 1, minuteOfDay: 540 },
                { weekday: 2, minuteOfDay: 540 },
            ],
        })
        const next = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id],
            fromMs: f.now,
            count: 1,
        })
        // Published 06:00 Paris + 4h gap = 10:00 Paris; the 09:00 slot is too soon.
        expect(next!.slots).toEqual([{ at: parisMonday + dayMs }])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('waits for the minimum gap after an attempt without a receipt on a second channel', async () => {
    const f = await fixture()
    try {
        const hour = 3_600_000
        await configure(f, f.channel.id, 0, {
            slots: [
                { weekday: 1, minuteOfDay: 540 },
                { weekday: 1, minuteOfDay: 600 },
            ],
        })
        await configure(f, f.second.id, 0, { minimumIntervalMs: 2 * hour })
        const post = await f.schedule(f.second.id, f.now)
        await createChannelCadenceStore(f.database).recordEffect(post.id, f.now)
        const next = await f.store.findFreeSlots(f.ctx, {
            channelIds: [f.channel.id, f.second.id],
            fromMs: f.now,
            count: 1,
        })
        expect(next!.slots).toEqual([{ at: parisMonday + hour }])
    } finally {
        await closeTestDatabase(f.database)
    }
})
