import { describe, expect, test } from 'bun:test'

import type { AssistantDueEvent, AssistantDueLease, AssistantDueRecoverableRun } from '@postdot/db'

import type { AssistantDueRecoveryDecision } from './due-recovery'
import { createAssistantDueRuntime, type AssistantDueRunner } from './due-runtime'

const start = 1_800_000_000_000

function dueEvent(): AssistantDueEvent {
    return {
        eventId: 'evt-1',
        projectId: 'project-1',
        channelId: 'channel-1',
        publicationId: 'publication-1',
        targetRevisionId: 'revision-1',
        userId: 'user-1',
        instruction: 'Publish on the blog',
        browserProfile: 'my-blog',
        updatedAt: start,
        createdByApiKeyId: null,
        autonomyMode: 'confirm',
        allowedDomains: [],
    }
}

function recoverableRun(
    overrides: Partial<AssistantDueRecoverableRun> = {}
): AssistantDueRecoverableRun {
    return {
        eventId: 'evt-1',
        userId: 'user-1',
        conversationId: 'conversation-1',
        publicationId: 'publication-1',
        state: 'claiming',
        attempts: 1,
        submitStartedAt: null,
        reason: null,
        leaseOwner: 'stopped-leader',
        leaseExpiresAt: start - 1,
        ...overrides,
    }
}

/** The scheduler seam: every pass renews leases, reads stale runs, then due events. */
function harness(options: {
    readonly runs?: readonly AssistantDueRecoverableRun[]
    readonly events?: readonly AssistantDueEvent[]
    readonly stillDue?: boolean
    readonly takeover?: boolean
}) {
    const reached = {
        heartbeat: Promise.withResolvers<void>(),
        resume: Promise.withResolvers<void>(),
        retire: Promise.withResolvers<void>(),
        wake: Promise.withResolvers<void>(),
        due: Promise.withResolvers<void>(),
    }
    const calls = {
        heartbeat: [] as { owner: string; until: number }[],
        expireLeases: [] as string[],
        resumed: [] as {
            event: AssistantDueEvent
            conversationId: string
            lease: AssistantDueLease
        }[],
        woken: [] as { event: AssistantDueEvent; lease: AssistantDueLease }[],
        retired: [] as {
            run: AssistantDueRecoverableRun
            decision: AssistantDueRecoveryDecision
        }[],
    }
    const store = {
        async heartbeat(owner: string, until: number) {
            calls.heartbeat.push({ owner, until })
            reached.heartbeat.resolve()
        },
        async recoverable() {
            return [...(options.runs ?? [])]
        },
        async pendingEvent() {
            return options.stillDue === false ? undefined : dueEvent()
        },
        async takeOver() {
            return options.takeover ?? true
        },
        async due() {
            reached.due.resolve()
            return [...(options.events ?? [])]
        },
        async expireLeases(owner: string) {
            calls.expireLeases.push(owner)
        },
    }
    const runner: AssistantDueRunner = {
        enabled: () => true,
        async wake(event, lease) {
            calls.woken.push({ event, lease })
            reached.wake.resolve()
        },
        async resume(event, conversationId, lease) {
            calls.resumed.push({ event, conversationId, lease })
            reached.resume.resolve()
        },
        async retire(run, decision) {
            calls.retired.push({ run, decision })
            reached.retire.resolve()
        },
    }
    const runtime = createAssistantDueRuntime({
        store: store as never,
        current: () => runner,
        enabled: () => true,
        onError: error => {
            throw error
        },
        now: () => start,
        instanceId: 'leader-1',
        intervalMs: 60_000,
    })
    return { calls, reached, runtime }
}

describe('scheduled due run scheduler', () => {
    test('resumes a stale claim only after winning its takeover', async () => {
        const lost = harness({ runs: [recoverableRun()], takeover: false })
        lost.runtime.start()
        await lost.reached.due.promise
        await lost.runtime.stop()
        expect(lost.calls.resumed).toEqual([])

        const won = harness({ runs: [recoverableRun()], takeover: true })
        won.runtime.start()
        await won.reached.resume.promise
        await won.runtime.stop()
        expect(won.calls.resumed).toHaveLength(1)
        expect(won.calls.resumed[0]).toMatchObject({
            conversationId: 'conversation-1',
            event: { eventId: 'evt-1' },
            lease: { owner: 'leader-1' },
        })
        // A resumed claim is not also woken as a fresh event.
        expect(won.calls.woken).toEqual([])
        expect(won.calls.retired).toEqual([])
    })

    test('retires a run that may have reached the site instead of resuming it', async () => {
        const fixture = harness({
            runs: [recoverableRun({ state: 'running', submitStartedAt: start - 500 })],
        })
        fixture.runtime.start()
        await fixture.reached.retire.promise
        await fixture.runtime.stop()
        expect(fixture.calls.resumed).toEqual([])
        expect(fixture.calls.retired[0]!.decision).toEqual({
            kind: 'needs_attention',
            reason: 'submit_uncertain',
        })
    })

    test('retires a run whose publication left the schedule', async () => {
        const fixture = harness({
            runs: [recoverableRun({ state: 'running', submitStartedAt: start - 500 })],
            stillDue: false,
        })
        fixture.runtime.start()
        await fixture.reached.retire.promise
        await fixture.runtime.stop()
        expect(fixture.calls.retired[0]!.decision).toEqual({ kind: 'completed' })
    })

    test('wakes a due event with this leader lease', async () => {
        const fixture = harness({ events: [dueEvent()] })
        fixture.runtime.start()
        await fixture.reached.wake.promise
        await fixture.runtime.stop()
        expect(fixture.calls.woken).toHaveLength(1)
        expect(fixture.calls.woken[0]).toMatchObject({
            event: { eventId: 'evt-1' },
            lease: { owner: 'leader-1', until: start + 60_000 },
        })
    })

    test('renews its leases while running and releases them on a graceful stop', async () => {
        const fixture = harness({})
        fixture.runtime.start()
        await fixture.reached.due.promise
        await fixture.runtime.stop()
        expect(fixture.calls.heartbeat).toEqual([{ owner: 'leader-1', until: start + 60_000 }])
        expect(fixture.calls.expireLeases).toEqual(['leader-1'])
    })
})
