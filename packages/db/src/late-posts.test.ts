import { afterEach, describe, expect, it } from 'bun:test'

import { isLatePost } from '@postdot/core'

import { setupAutomatic } from './automatic-post-fixture'
import { closeTestDatabase } from './testing'

// The server was off when a post should have left: beyond the project's limit it waits for a person.

const start = 1_800_000_000_000
const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

type Fixture = Awaited<ReturnType<typeof setupAutomatic>>
const open: Fixture[] = []
afterEach(async () => {
    while (open.length > 0) await closeTestDatabase(open.pop()!.database)
})

async function setup() {
    const planned = start + hour
    const f = await setupAutomatic(planned)
    open.push(f)
    const { projectId, store } = f
    const read = async (id = f.publication.id) =>
        (await store.getPublicationEditorState(projectId, id, 'user-1'))!.publication
    return {
        ...f,
        planned,
        read,
        limit: (latePostLimitMinutes: number | null) =>
            store.updateProjectPostPolicy({ projectId, subjectId: 'user-1', latePostLimitMinutes }),
        actions: async () =>
            (await store.listAuditEvents(projectId, 'user-1', 100))!.map(({ action }) => action),
    }
}

describe('a post that is late', () => {
    it('leaves up to the limit, and stops for a person just after it', async () => {
        const onTime = await setup()
        expect(await onTime.claim('on-time', onTime.planned + 6 * hour)).not.toBeNull()

        const late = await setup()
        const now = late.planned + 6 * hour + 1
        expect(await late.claim('late', now)).toBeNull()
        const stopped = await late.read()
        expect(stopped).toMatchObject({ state: 'failed', scheduledAt: late.planned })
        expect(isLatePost(stopped)).toBe(true)
        // It is told once, and nothing wakes the worker again for it.
        expect(await late.claim('again', now + day)).toBeNull()
        expect((await late.actions()).filter(action => action === 'publication.late')).toHaveLength(
            1
        )
        expect(await late.workflow.getNextEventAt()).toBeNull()
    })

    it('follows the limit of the project, down to minutes or without any', async () => {
        const strict = await setup()
        expect(await strict.limit(15)).toMatchObject({ latePostLimitMinutes: 15 })
        expect(await strict.claim('strict', strict.planned + 16 * minute)).toBeNull()

        const always = await setup()
        expect(await always.limit(null)).toMatchObject({ latePostLimitMinutes: null })
        expect(await always.claim('always', always.planned + 40 * day)).not.toBeNull()
    })

    it('can be published now, planned again or cancelled', async () => {
        for (const way of ['now', 'later', 'edited', 'cancel'] as const) {
            const f = await setup()
            const at = f.planned + 2 * day
            f.setTime(at)
            expect(await f.claim('late', at)).toBeNull()
            const target = {
                projectId: f.projectId,
                publicationId: f.publication.id,
                subjectId: 'user-1',
            }
            if (way === 'now') {
                expect(await f.store.retryFailedPublication(target)).toMatchObject({
                    publication: { state: 'ready' },
                })
                expect(await f.claim('now', at)).toMatchObject({ publicationId: f.publication.id })
            } else if (way !== 'cancel') {
                if (way === 'later')
                    await f.store.reschedulePublications({
                        projectId: f.projectId,
                        publicationIds: [f.publication.id],
                        subjectId: 'user-1',
                        scheduledAt: at + hour,
                    })
                else
                    await f.store.promotePublicationDraft({
                        ...target,
                        expectedRevision: 1,
                        scheduledAt: at + hour,
                    })
                expect(await f.claim('early', at)).toBeNull()
                expect(await f.read()).toMatchObject({ state: 'scheduled', scheduledAt: at + hour })
                expect(await f.claim('later', at + hour)).not.toBeNull()
            } else {
                await f.store.cancelPublications({
                    projectId: f.projectId,
                    publicationIds: [f.publication.id],
                    subjectId: 'user-1',
                })
                expect(await f.read()).toMatchObject({ state: 'cancelled' })
                expect(await f.claim('cancelled', at + day)).toBeNull()
            }
        }
    })

    it('also says so for a post that could not leave for another reason', async () => {
        const f = await setup()
        // The channel publishes by hand now, so no worker picks this post any more.
        await f.database.sql.statement("update channels set execution_mode = 'manual'").run()
        const wake = f.planned + 6 * hour + 1
        expect(await f.workflow.getNextEventAt()).toBe(wake)
        expect(await f.claim('nobody', wake)).toBeNull()
        expect(isLatePost(await f.read())).toBe(true)
        expect(await f.workflow.getNextEventAt()).toBeNull()
    })

    it('never cuts a retry under way, and stops one that a long outage interrupted', async () => {
        const f = await setup()
        await f.limit(15)
        const first = (await f.claim('first', f.planned))!
        await f.workflow.startExternalEffect(first.id, 'first', f.planned)
        const retryAt = f.planned + hour
        await f.workflow.completeExternalEffect({
            jobId: first.id,
            claimToken: 'first',
            completedAt: f.planned + minute,
            retryAt,
            outcome: {
                type: 'retryable_failure',
                effectOccurred: false,
                errorMessage: 'The network was down',
            },
        })
        // An hour after its planned time, far beyond the limit, but exactly when it was due again.
        const second = (await f.claim('second', retryAt))!
        expect(second.id).toBe(first.id)

        // The server stops while it holds the work, and comes back two days later.
        const back = retryAt + 2 * day
        await f.workflow.recoverExpiredClaims(back)
        expect(await f.claim('after-outage', back)).toBeNull()
        expect(isLatePost(await f.read())).toBe(true)
    })

    it('cancels a queued retry and undo leaves the post unscheduled', async () => {
        const f = await setup()
        const job = (await f.claim('first', f.planned))!
        await f.workflow.startExternalEffect(job.id, 'first', f.planned)
        const retryAt = f.planned + hour
        await f.workflow.completeExternalEffect({
            jobId: job.id,
            claimToken: 'first',
            completedAt: f.planned + minute,
            retryAt,
            outcome: {
                type: 'retryable_failure',
                effectOccurred: false,
                errorMessage: 'The network was down',
            },
        })
        f.setTime(f.planned + 2 * minute)
        const selection = {
            projectId: f.projectId,
            publicationIds: [f.publication.id],
            subjectId: 'user-1',
        }
        await f.store.cancelPublications(selection)
        expect((await f.read()).state).toBe('cancelled')
        await f.store.restorePublications(selection)
        expect(await f.read()).toMatchObject({ state: 'draft', scheduledAt: null })
        expect(await f.claim('retry', retryAt)).toBeNull()
        expect(await f.workflow.getNextEventAt()).toBeNull()
    })

    it('resumes at once after a short interruption', async () => {
        const f = await setup()
        await f.claim('first', f.planned)
        const back = f.planned + 10 * minute
        await f.workflow.recoverExpiredClaims(back)
        expect(await f.claim('second', back)).not.toBeNull()
    })

    it('goes on with the next date of a series, and leaves the missed one to a person', async () => {
        const f = await setup()
        const target = {
            projectId: f.projectId,
            publicationId: f.publication.id,
            subjectId: 'user-1',
        }
        await f.store.setPublicationRecurrence({
            ...target,
            enabled: true,
            intervalDays: 7,
            maxRuns: null,
        })
        const back = f.planned + 17 * day
        f.setTime(back)
        expect(await f.claim('late', back)).toBeNull()

        const rows = await f.database.sql
            .statement<{ state: string; at: number; active: number }, [string]>(
                `select state, scheduled_at as at, recurrence_active as active
                 from publications where project_id = ?1 order by scheduled_at`
            )
            .all(f.projectId)
        // One next date, at the usual hour: the ones that went by are not made up for.
        expect(
            rows.map(row => ({ ...row, at: Number(row.at), active: Number(row.active) }))
        ).toEqual([
            { state: 'failed', at: f.planned, active: 0 },
            { state: 'scheduled', at: f.planned + 21 * day, active: 1 },
        ])
        // Publishing the missed one afterwards does not start a second series.
        await f.store.retryFailedPublication(target)
        const job = (await f.claim('missed', back))!
        await f.workflow.startExternalEffect(job.id, 'missed', back)
        await f.workflow.completeExternalEffect({
            jobId: job.id,
            claimToken: 'missed',
            completedAt: back,
            retryAt: null,
            outcome: { type: 'published' },
        })
        expect(
            await f.database.sql
                .statement('select count(*) as n from publications where project_id = ?1')
                .get(f.projectId)
        ).toEqual({ n: 2 })
    })

    it('resumes an expired TikTok claim from its publish checkpoint', async () => {
        const f = await setup()
        const job = (await f.claim('tiktok-claim', f.planned))!
        await f.workflow.startExternalEffect(job.id, 'tiktok-claim', f.planned)
        await insertTikTokCheckpoint(f, job.id)

        const recovery = await f.workflow.recoverExpiredClaims(f.planned + minute)
        expect(recovery.requeuedJobIds).toContain(job.id)
        expect(recovery.ambiguousJobIds).not.toContain(job.id)
        expect(await f.claim('tiktok-again', f.planned + minute)).not.toBeNull()
    })

    it('does not tell a TikTok upload in progress as a late nothing-sent failure', async () => {
        const f = await setup()
        const job = (await f.claim('tiktok-first', f.planned))!
        await f.workflow.startExternalEffect(job.id, 'tiktok-first', f.planned)
        const retryAt = f.planned + minute
        await f.workflow.completeExternalEffect({
            jobId: job.id,
            claimToken: 'tiktok-first',
            completedAt: f.planned,
            retryAt,
            outcome: {
                type: 'deferred',
                effectOccurred: false,
                errorMessage: 'Waiting for TikTok to finish the post',
                resumeAfterMs: minute,
            },
        })
        await insertTikTokCheckpoint(f, job.id)

        expect(await f.claim('tiktok-late', retryAt + 7 * hour)).toBeNull()
        const stopped = await f.read()
        expect(stopped.state).toBe('ambiguous')
        expect(isLatePost(stopped)).toBe(false)
    })
})

async function insertTikTokCheckpoint(
    fixture: Awaited<ReturnType<typeof setup>>,
    jobId: string
): Promise<void> {
    const revision = await fixture.database.sql
        .statement<{ id: string }, [string, string]>(
            'select id from publication_execution_revisions where project_id = ?1 and job_id = ?2'
        )
        .get(fixture.projectId, jobId)
    if (!revision) throw new Error('execution revision missing')
    await fixture.database.sql
        .statement(
            `insert into tiktok_publish_checkpoints
             (project_id, job_id, execution_revision_id, publish_id, state, uploaded_bytes, created_at)
             values (?1, ?2, ?3, 'publish-1', 'processing', 0, ?4)`
        )
        .run(fixture.projectId, jobId, revision.id, fixture.planned)
}
