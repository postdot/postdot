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

/** The scheduler seam: a pass renews leases, recovers stale runs, then claims due events. */
function harness(options: {
    readonly runs?: readonly AssistantDueRecoverableRun[]
    readonly events?: readonly AssistantDueEvent[]
    readonly stillDue?: boolean
    readonly takeover?: boolean
    readonly ready?: boolean
}) {
    const calls = {
        heartbeat: [] as { owner: string; until: number }[],
        expireLeases: [] as string[],
        takenOver: [] as AssistantDueRecoverableRun[],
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
        },
        async recoverable() {
            return [...(options.runs ?? [])]
        },
        async pendingEvent() {
            return options.stillDue === false ? undefined : dueEvent()
        },
        async takeOver(run: AssistantDueRecoverableRun) {
            calls.takenOver.push(run)
            return options.takeover ?? true
        },
        async due() {
            return [...(options.events ?? [])]
        },
        async expireLeases(owner: string) {
            calls.expireLeases.push(owner)
        },
    }
    const runner: AssistantDueRunner = {
        enabled: () => true,
        ready: async () => options.ready ?? true,
        async wake(event, lease) {
            calls.woken.push({ event, lease })
        },
        async resume(event, conversationId, lease) {
            calls.resumed.push({ event, conversationId, lease })
        },
        async retire(run, decision) {
            calls.retired.push({ run, decision })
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
    return { calls, runtime }
}

/** Runs exactly one scheduler pass, then stops, so a test never waits on a timer. */
async function pass(fixture: ReturnType<typeof harness>) {
    fixture.runtime.start()
    await fixture.runtime.wake()
    await fixture.runtime.stop()
}

describe('scheduled due run scheduler', () => {
    test('resumes a stale claim only after winning its takeover', async () => {
        const lost = harness({ runs: [recoverableRun()], takeover: false })
        await pass(lost)
        expect(lost.calls.resumed).toEqual([])

        const won = harness({ runs: [recoverableRun()], takeover: true })
        await pass(won)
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

    test('leaves a stale claim alone while the browser cannot admit a turn', async () => {
        const fixture = harness({ runs: [recoverableRun()], ready: false })
        await pass(fixture)
        // A takeover spends an attempt, so an outage must not reach it.
        expect(fixture.calls.takenOver).toEqual([])
        expect(fixture.calls.resumed).toEqual([])
        expect(fixture.calls.expireLeases).toEqual(['leader-1'])
    })

    test('retires a run that may have reached the site instead of resuming it', async () => {
        const fixture = harness({
            runs: [recoverableRun({ state: 'running', submitStartedAt: start - 500 })],
        })
        await pass(fixture)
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
        await pass(fixture)
        expect(fixture.calls.retired[0]!.decision).toEqual({ kind: 'completed' })
    })

    test('wakes a due event with this leader lease', async () => {
        const fixture = harness({ events: [dueEvent()] })
        await pass(fixture)
        expect(fixture.calls.woken).toHaveLength(1)
        expect(fixture.calls.woken[0]).toMatchObject({
            event: { eventId: 'evt-1' },
            lease: { owner: 'leader-1', until: start + 60_000 },
        })
    })

    test('renews its leases while running and releases them on a graceful stop', async () => {
        const fixture = harness({})
        await pass(fixture)
        expect(fixture.calls.heartbeat).toEqual([{ owner: 'leader-1', until: start + 60_000 }])
        expect(fixture.calls.expireLeases).toEqual(['leader-1'])
    })
})
