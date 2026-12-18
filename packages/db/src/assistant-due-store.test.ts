import { describe, expect, test } from 'bun:test'

import { createAssistantDueStore } from './assistant-due-store'
import type { DatabaseHandle } from './client'
import { createManualStore } from './manual-store'
import { loadPortableMigrations, runPortableMigrations } from './sql/migrator'
import { testEngines } from './sql/test-engines'
import { seedTestWorkspace } from './testing'

const start = 1_800_000_000_000

/** A manual channel with a scheduled publication and a standing instruction. */
async function createDueFixture(database: DatabaseHandle, clock: { now: number }) {
    const manual = createManualStore(database, { now: () => clock.now })
    const workspaceId = await seedTestWorkspace(database)
    const userId = 'owner-user'
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, 'Owner', 'owner@postdot.test', 1, ?2, ?2)`
        )
        .run(userId, clock.now)

    const { project, actor } = await manual.createProject({
        workspaceId,
        name: 'Due Test',
        subjectId: userId,
        displayName: 'Owner',
    })
    const channel = await manual.createChannel({
        projectId: project.id,
        subjectId: userId,
        name: 'Manual Blog',
    })
    if (channel === null) throw new Error('Expected manual channel')

    const scheduledAt = clock.now + 60_000
    const createdPost = await manual.createPost({
        projectId: project.id,
        subjectId: userId,
        sourceContent: {
            body: { format: 'plain_text', text: 'Hello world' },
            media: [],
        },
        publications: [{ channelId: channel.id, scheduledAt }],
    })
    const publication = createdPost?.publications[0] ?? null
    if (publication === null) throw new Error('Expected publication')

    const store = createAssistantDueStore(database, () => clock.now)
    await store.save(project.id, channel.id, {
        userId,
        instruction: 'Publish to blog',
        browserProfile: 'my-blog',
    })

    // The due event is written after the instruction, as the scheduler does.
    clock.now += 1_000
    const eventId = 'evt-due-1'
    await database.sql
        .statement(
            `insert into audit_events (
                id, project_id, workspace_id, actor_id, action, entity_type,
                entity_id, correlation_id, metadata_json, created_at
             ) values (?1, ?2, null, ?3, 'publication.due', 'publication', ?4, ?5, '{}', ?6)`
        )
        .run(eventId, project.id, actor.id, publication.id, String(scheduledAt), clock.now)

    const [event] = await store.due()
    if (event === undefined) throw new Error('Expected a due event')
    return {
        store,
        userId,
        actorId: actor.id,
        projectId: project.id,
        channelId: channel.id,
        publicationId: publication.id,
        event,
    }
}

/** Runs one case on SQLite and, when configured, on PostgreSQL (ADR-097). */
function testOnEngines(name: string, run: (database: DatabaseHandle) => Promise<void>) {
    for (const engine of testEngines) {
        test(`${name} on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runPortableMigrations(opened.database)
                await run(opened.database)
            } finally {
                await opened.close()
            }
        })
    }
}

describe('assistant due run store', () => {
    testOnEngines(
        'claims once, keeps a stale claim recoverable, and retires it durably',
        async database => {
            const clock = { now: start }
            const fixture = await createDueFixture(database, clock)
            const lease = () => ({ owner: 'leader-1', until: clock.now + 5_000 })
            const maxAttempts = 3

            expect(await fixture.store.claim(fixture.event, 'conversation-1', lease())).toBe(true)
            // One event owns one run: a second conversation cannot claim it.
            expect(await fixture.store.claim(fixture.event, 'conversation-2', lease())).toBe(false)
            expect(await fixture.store.due()).toEqual([])
            // A live lease is not recoverable.
            expect(await fixture.store.recoverable()).toEqual([])

            clock.now += 10_000
            const [stale] = await fixture.store.recoverable()
            expect(stale).toMatchObject({
                eventId: fixture.event.eventId,
                conversationId: 'conversation-1',
                state: 'claiming',
                attempts: 1,
                submitStartedAt: null,
            })
            expect(
                await fixture.store.pendingEvent(stale!.eventId, stale!.conversationId)
            ).toMatchObject({ eventId: fixture.event.eventId, userId: fixture.userId })

            // The takeover renews ownership and counts the attempt.
            expect(await fixture.store.takeOver(stale!, lease(), maxAttempts)).toBe(true)
            expect(await fixture.store.begin('conversation-1', lease().owner)).toBe(true)
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                state: 'running',
                active: 1,
                attempts: 2,
                leaseOwner: 'leader-1',
            })

            // The side-effecting boundary is recorded once and kept, and only the
            // lease holder may record it.
            expect(await fixture.store.admitBrowserAction('conversation-1', 'leader-2')).toBe(false)
            expect(await fixture.store.admitBrowserAction('conversation-1', 'leader-1')).toBe(true)
            const recorded = (await fixture.store.run(fixture.userId, 'conversation-1'))
                ?.submitStartedAt
            clock.now += 1_000
            await fixture.store.admitBrowserAction('conversation-1', 'leader-1')
            expect(
                (await fixture.store.run(fixture.userId, 'conversation-1'))?.submitStartedAt
            ).toBe(recorded)
            // An expired lease admits nothing, so an action never outlives its owner.
            clock.now += 60_000
            expect(await fixture.store.admitBrowserAction('conversation-1', 'leader-1')).toBe(false)
            clock.now -= 60_000

            expect(
                await fixture.store.needsAttention('conversation-1', 'leader-1', 'submit_uncertain')
            ).toBe(true)
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                state: 'needs_attention',
                reason: 'submit_uncertain',
                active: 0,
            })
            // Terminal runs stay out of the scheduler forever.
            expect(await fixture.store.recoverable()).toEqual([])
            expect(await fixture.store.due()).toEqual([])
        }
    )

    testOnEngines(
        'a recovery decision applies once and only to what recovery read',
        async database => {
            const clock = { now: start }
            const fixture = await createDueFixture(database, clock)
            const lease = () => ({ owner: 'leader-1', until: clock.now + 5_000 })
            await fixture.store.claim(fixture.event, 'conversation-1', lease())
            await fixture.store.begin('conversation-1', lease().owner)

            // A live owner keeps its run: no other leader sees it as recoverable.
            expect(await fixture.store.recoverable()).toEqual([])

            clock.now += 10_000
            const [observed] = await fixture.store.recoverable()
            expect(observed).toMatchObject({ state: 'running', leaseOwner: 'leader-1' })

            // The lease already expired, so a late heartbeat cannot revive the
            // run: only a live lease renews. Recovery still owns this read.
            await fixture.store.heartbeat('leader-1', clock.now + 30_000)
            expect(await fixture.store.recoverable()).toHaveLength(1)
            expect(
                await fixture.store.attendStale(observed!, 'needs_attention', 'run_interrupted')
            ).toBe(true)
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                state: 'needs_attention',
                reason: 'run_interrupted',
            })
            // A terminal run is never attended twice.
            expect(
                await fixture.store.attendStale(observed!, 'needs_attention', 'attempts_exhausted')
            ).toBe(false)
        }
    )

    testOnEngines(
        'a run that crossed the site boundary settles as submit_uncertain after its lease lapses',
        async database => {
            const clock = { now: start }
            const fixture = await createDueFixture(database, clock)
            const lease = { owner: 'leader-1', until: clock.now + 5_000 }
            await fixture.store.claim(fixture.event, 'conversation-1', lease)
            await fixture.store.begin('conversation-1', lease.owner)

            // While the lease is live the action reaches the site.
            expect(await fixture.store.admitBrowserAction('conversation-1', lease.owner)).toBe(true)

            // The lease lapses. A late heartbeat cannot revive the run, and no
            // further site action is admitted on it.
            clock.now += 10_000
            await fixture.store.heartbeat('leader-1', clock.now + 5_000)
            expect(await fixture.store.admitBrowserAction('conversation-1', lease.owner)).toBe(
                false
            )

            const [observed] = await fixture.store.recoverable()
            expect(observed?.submitStartedAt).not.toBeNull()
            expect(
                await fixture.store.attendStale(observed!, 'needs_attention', 'submit_uncertain')
            ).toBe(true)
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                state: 'needs_attention',
                reason: 'submit_uncertain',
            })
        }
    )

    testOnEngines(
        'a stale recovery read cannot settle a run another leader took over',
        async database => {
            const clock = { now: start }
            const fixture = await createDueFixture(database, clock)
            const lease = { owner: 'leader-1', until: clock.now + 5_000 }
            await fixture.store.claim(fixture.event, 'conversation-1', lease)

            // The boundary is crossed, then the lease lapses and recovery
            // reads the run as it was.
            expect(await fixture.store.admitBrowserAction('conversation-1', lease.owner)).toBe(true)
            clock.now += 10_000
            const [observed] = await fixture.store.recoverable()
            expect(observed).toMatchObject({ leaseOwner: 'leader-1', attempts: 1 })
            expect(observed?.submitStartedAt).not.toBeNull()

            // Another leader takes the claim over before the first recovery
            // decision is applied. The read no longer describes the row
            // (owner and attempts moved), so settling from it is refused and
            // the new owner's run is untouched.
            const nextLease = { owner: 'leader-2', until: clock.now + 60_000 }
            expect(await fixture.store.takeOver(observed!, nextLease, 3)).toBe(true)
            expect(
                await fixture.store.attendStale(observed!, 'needs_attention', 'submit_uncertain')
            ).toBe(false)
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                state: 'claiming',
                leaseOwner: 'leader-2',
                attempts: 2,
            })
        }
    )

    testOnEngines(
        'a claim keeps its conversation and attempts when admission is deferred',
        async database => {
            const clock = { now: start }
            const fixture = await createDueFixture(database, clock)
            const lease = { owner: 'leader-1', until: clock.now + 5_000 }
            await fixture.store.claim(fixture.event, 'conversation-1', lease)
            expect(await fixture.store.due()).toEqual([])

            // The turn could not be admitted: the claim becomes recoverable at once
            // and the publication stays claimed, so nothing starts a second run.
            expect(await fixture.store.defer('conversation-1', 'leader-2')).toBe(false)
            expect(await fixture.store.defer('conversation-1', 'leader-1')).toBe(true)
            expect(await fixture.store.due()).toEqual([])

            // The leader heartbeat renews only live leases, so it cannot strand
            // the deferred claim behind a fresh lease only this leader holds.
            await fixture.store.heartbeat('leader-1', clock.now + 60_000)
            expect((await fixture.store.recoverable())[0]).toMatchObject({
                conversationId: 'conversation-1',
                state: 'claiming',
            })
            const [deferred] = await fixture.store.recoverable()
            expect(deferred).toMatchObject({
                conversationId: 'conversation-1',
                state: 'claiming',
                attempts: 1,
            })

            // A takeover of a deferred claim spends one more attempt, never a new run.
            expect(await fixture.store.takeOver(deferred!, lease, 3)).toBe(true)
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                state: 'claiming',
                attempts: 2,
                leaseOwner: 'leader-1',
            })
            // The event is still claimed, so the publication is not dispatched twice.
            await fixture.store.expireLeases('leader-1')
            expect((await fixture.store.recoverable())[0]).toMatchObject({
                conversationId: 'conversation-1',
                attempts: 2,
            })
        }
    )

    testOnEngines('the attempt budget caps the takeover', async database => {
        const clock = { now: start }
        const fixture = await createDueFixture(database, clock)
        const lease = () => ({ owner: 'leader-1', until: clock.now + 5_000 })
        await fixture.store.claim(fixture.event, 'conversation-1', lease())

        for (let attempt = 1; attempt < 3; attempt++) {
            clock.now += 10_000
            const [run] = await fixture.store.recoverable()
            expect(run?.attempts).toBe(attempt)
            expect(await fixture.store.takeOver(run!, lease(), 3)).toBe(true)
            expect(await fixture.store.defer('conversation-1', 'leader-1')).toBe(true)
        }

        // The third attempt happened, and no further takeover can spend a fourth.
        clock.now += 10_000
        const [exhausted] = await fixture.store.recoverable()
        expect(exhausted?.attempts).toBe(3)
        expect(await fixture.store.takeOver(exhausted!, lease(), 3)).toBe(false)
        expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
            attempts: 3,
        })
    })

    testOnEngines('a graceful stop makes its runs recoverable at once', async database => {
        const clock = { now: start }
        const fixture = await createDueFixture(database, clock)
        await fixture.store.claim(fixture.event, 'conversation-1', {
            owner: 'leader-1',
            until: clock.now + 60_000,
        })
        expect(await fixture.store.recoverable()).toEqual([])

        await fixture.store.expireLeases('leader-1')
        expect(await fixture.store.recoverable()).toHaveLength(1)
        // Only the stopped leader's runs are released.
        await fixture.store.heartbeat('leader-2', clock.now + 60_000)
        expect((await fixture.store.recoverable())[0]).toMatchObject({
            conversationId: 'conversation-1',
        })
    })

    testOnEngines(
        'a publication that left the schedule retires its run instead of resuming it',
        async database => {
            const clock = { now: start }
            const fixture = await createDueFixture(database, clock)
            const lease = { owner: 'leader-1', until: clock.now + 5_000 }
            await fixture.store.claim(fixture.event, 'conversation-1', lease)
            await fixture.store.begin('conversation-1', lease.owner)

            // A person recorded the post as published in Studio.
            await database.sql
                .statement(
                    `update publications
                     set state = 'published', published_at = ?2, published_by_actor_id = ?3
                     where id = ?1`
                )
                .run(fixture.publicationId, clock.now, fixture.actorId)

            expect(
                await fixture.store.pendingEvent(fixture.event.eventId, 'conversation-1')
            ).toBeUndefined()
            expect(await fixture.store.run(fixture.userId, 'conversation-1')).toMatchObject({
                active: 0,
                state: 'running',
            })
            // A publication that no longer needs this turn admits no browser action.
            clock.now += 10_000
            expect(await fixture.store.admitBrowserAction('conversation-1', lease.owner)).toBe(
                false
            )
            // A published publication never produces another due event.
            expect(await fixture.store.due()).toEqual([])
        }
    )

    test('rows written before the recovery columns wait for a person', async () => {
        for (const engine of testEngines) {
            const opened = await engine.open()
            try {
                // The fixture schedules a publication through the manual store, which
                // reads columns added after 0047, so it runs on the current schema.
                await runPortableMigrations(opened.database, loadPortableMigrations())
                const clock = { now: start }
                const fixture = await createDueFixture(opened.database, clock)
                // The old release wrote a claim with no lifecycle columns; 0047 carries
                // such a row to the same defaults this insert leaves in place.
                await opened.database.sql
                    .statement(
                        `insert into assistant_due_runs
                            (event_id, user_id, conversation_id, publication_id,
                             target_revision_id, instruction_updated_at)
                         values (?1, ?2, 'conversation-legacy', ?3, ?4, ?5)`
                    )
                    .run(
                        fixture.event.eventId,
                        fixture.userId,
                        fixture.publicationId,
                        fixture.event.targetRevisionId,
                        fixture.event.updatedAt
                    )

                const store = createAssistantDueStore(opened.database, () => clock.now)
                expect(await store.run(fixture.userId, 'conversation-legacy')).toMatchObject({
                    state: 'needs_attention',
                    reason: 'upgrade_uncertain',
                    active: 0,
                })
                expect(await store.recoverable()).toEqual([])
            } finally {
                await opened.close()
            }
        }
    })
})
