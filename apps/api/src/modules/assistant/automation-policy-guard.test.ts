import { describe, expect, test } from 'bun:test'

import {
    createAgenticAutomationStore,
    createAssistantUsageStore,
    type AccessStore,
    type AgenticAutomation,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import {
    createAutomationPolicyGuard,
    type AutomationPolicyCall,
    type LiveAutomationGrant,
} from './automation-policy-guard'
import {
    createAutomationRunner,
    createRuntimeAutomationExecutor,
    type AutomationExecutionContext,
    type AutomationExecutor,
    type AutomationRuntimeLike,
} from './automation-runtime'

/**
 * Mid-run tool-level enforcement (issue 573 step 4): a run must never exceed
 * its granted actions, channel scope, per-run cap or the installation kill
 * switch, even when the grant changes while the model is working.
 */

const projectId = 'project-guard'
const ownerId = 'ada'
const t0 = Date.UTC(2026, 5, 15, 8, 0)

interface FakeLive {
    automation: LiveAutomationGrant | null
    paused: boolean
}

function liveGrant(overrides: Partial<LiveAutomationGrant> = {}): LiveAutomationGrant {
    return {
        status: 'active',
        allowedActions: ['draft'],
        channelIds: null,
        maxActionsPerRun: 3,
        ...overrides,
    }
}

function fakeGuard(live: FakeLive) {
    return createAutomationPolicyGuard({
        automationId: 'automation-1',
        projectId,
        readAutomation: async () => live.automation,
        readAutomationsPaused: async () => live.paused,
    })
}

function call(
    name: string,
    args: Record<string, unknown>,
    id = `call-${name}`
): AutomationPolicyCall {
    return { id, name, arguments: args }
}

describe('automation policy guard', () => {
    test('publishing without the publish grant is refused with no side effect counted', async () => {
        const live: FakeLive = {
            automation: liveGrant({ allowedActions: ['draft'] }),
            paused: false,
        }
        const guard = fakeGuard(live)
        const decision = await guard.check(
            call('mark_published', { project: projectId, publication: 'pub-1' })
        )
        expect(decision.kind).toBe('block')
        if (decision.kind === 'block') {
            expect(decision.action).toBe('publish')
            expect(decision.reason).toContain('publish')
            expect(decision.reason).toContain('not granted')
        }
        expect(guard.mutatingActionsCount).toBe(0)
        expect(guard.blockedAttempts.map(attempt => attempt.toolName)).toEqual(['mark_published'])
    })

    test('publishing with the grant is allowed inside channel scope and the cap', async () => {
        const live: FakeLive = {
            automation: liveGrant({
                allowedActions: ['draft', 'publish'],
                channelIds: ['channel-1'],
                maxActionsPerRun: 2,
            }),
            paused: false,
        }
        const guard = fakeGuard(live)
        const decision = await guard.check(
            call('mark_published', {
                project: projectId,
                publication: 'pub-1',
                channelId: 'channel-1',
            })
        )
        expect(decision).toMatchObject({ kind: 'allow', action: 'publish', counted: true })
        expect(guard.mutatingActionsCount).toBe(1)
        // The runtime execute path uses this to skip the human-approval park.
        expect(guard.allows(decision.kind === 'allow' ? 'call-mark_published' : '')).toBe(true)
    })

    test('a mutating call outside the granted channels is refused', async () => {
        const live: FakeLive = {
            automation: liveGrant({ channelIds: ['channel-1'] }),
            paused: false,
        }
        const guard = fakeGuard(live)
        const decision = await guard.check(
            call('create_draft', { project: projectId, text: 'Hi', channels: ['channel-2'] })
        )
        expect(decision.kind).toBe('block')
        if (decision.kind === 'block') expect(decision.reason).toContain('outside')
        expect(guard.mutatingActionsCount).toBe(0)
    })

    test('channel names resolve through the resolver before the scope check', async () => {
        const live: FakeLive = {
            automation: liveGrant({ channelIds: ['channel-1'] }),
            paused: false,
        }
        const guard = createAutomationPolicyGuard({
            automationId: 'automation-1',
            projectId,
            readAutomation: async () => live.automation,
            resolveChannelIds: async callToResolve =>
                callToResolve.name === 'create_draft' ? ['channel-2'] : null,
        })
        const decision = await guard.check(
            call('create_draft', { project: projectId, text: 'Hi', channels: ['Second channel'] })
        )
        expect(decision.kind).toBe('block')
        expect(guard.mutatingActionsCount).toBe(0)
    })

    test('the mutating call after maxActionsPerRun is refused; reads do not consume the cap', async () => {
        const live: FakeLive = {
            automation: liveGrant({ allowedActions: ['draft'], maxActionsPerRun: 2 }),
            paused: false,
        }
        const guard = fakeGuard(live)
        const draft = (id: string) =>
            guard.check(
                call('create_draft', { project: projectId, text: 'Hi', channels: ['c'] }, id)
            )
        expect((await draft('d1')).kind).toBe('allow')
        expect((await guard.check(call('list_channels', { project: projectId }, 'r1'))).kind).toBe(
            'allow'
        )
        expect((await draft('d2')).kind).toBe('allow')
        expect(guard.mutatingActionsCount).toBe(2)
        const third = await draft('d3')
        expect(third.kind).toBe('block')
        if (third.kind === 'block') expect(third.reason).toContain('action limit')
        expect(guard.mutatingActionsCount).toBe(2)
        // A replayed call id never counts twice.
        expect((await draft('d1')).kind).toBe('allow')
        expect(guard.mutatingActionsCount).toBe(2)
    })

    test('the installation kill switch refuses the next mutating call mid-run', async () => {
        const live: FakeLive = { automation: liveGrant(), paused: false }
        const guard = fakeGuard(live)
        expect(
            (
                await guard.check(
                    call('create_draft', { project: projectId, text: 'Hi', channels: ['c'] }, 'd1')
                )
            ).kind
        ).toBe('allow')
        live.paused = true
        const refused = await guard.check(
            call('mark_published', { project: projectId, publication: 'p' }, 'p1')
        )
        expect(refused.kind).toBe('block')
        if (refused.kind === 'block') expect(refused.reason).toContain('paused')
        // Reads still work so the run can report what happened.
        expect(
            (await guard.check(call('search', { project: projectId, query: 'x' }, 'r1'))).kind
        ).toBe('allow')
    })

    test('pausing the automation mid-run refuses the next mutating call', async () => {
        const live: FakeLive = { automation: liveGrant(), paused: false }
        const guard = fakeGuard(live)
        live.automation = liveGrant({ status: 'paused' })
        const refused = await guard.check(
            call('create_draft', { project: projectId, text: 'Hi', channels: ['c'] })
        )
        expect(refused.kind).toBe('block')
        if (refused.kind === 'block') expect(refused.reason).toContain('paused')
        expect(guard.mutatingActionsCount).toBe(0)
    })

    test('revoking publish mid-run stops the next publish', async () => {
        const live: FakeLive = {
            automation: liveGrant({ allowedActions: ['draft', 'publish'] }),
            paused: false,
        }
        const guard = fakeGuard(live)
        expect(
            (
                await guard.check(
                    call('mark_published', { project: projectId, publication: 'p' }, 'p1')
                )
            ).kind
        ).toBe('allow')
        live.automation = liveGrant({ allowedActions: ['draft'] })
        const refused = await guard.check(
            call('mark_published', { project: projectId, publication: 'p' }, 'p2')
        )
        expect(refused.kind).toBe('block')
        expect(guard.mutatingActionsCount).toBe(1)
    })

    test('a mutating tool outside the four action classes is refused fail-closed', async () => {
        const live: FakeLive = {
            automation: liveGrant({
                allowedActions: ['draft', 'schedule', 'publish', 'reply_comments'],
            }),
            paused: false,
        }
        const guard = fakeGuard(live)
        const decision = await guard.check(
            call('delete_post', { project: projectId, post: 'post-1' })
        )
        expect(decision.kind).toBe('block')
        expect(guard.mutatingActionsCount).toBe(0)
    })

    test('read-only tools stay allowed and never count', async () => {
        const live: FakeLive = { automation: liveGrant({ allowedActions: [] }), paused: false }
        const guard = fakeGuard(live)
        for (const name of ['list_channels', 'read_publication', 'search']) {
            const decision = await guard.check(call(name, { project: projectId }, `r-${name}`))
            expect(decision).toMatchObject({ kind: 'allow', action: null, counted: false })
        }
        expect(guard.mutatingActionsCount).toBe(0)
        expect(guard.blockedAttempts).toEqual([])
    })
})

describe('automation runner policy wiring', () => {
    test('a refused publish leaves no side effect and lands in the run actionsTaken', async () => {
        const { database } = await openTestDatabase()
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1)`
                )
                .run()
            await database.sql
                .statement(`insert into "projects" (id, name) values (?1, 'Guard')`)
                .run(projectId)
            const store = createAgenticAutomationStore(database, { now: () => t0 })
            const usage = createAssistantUsageStore(database, { now: () => t0 })
            const sideEffects: string[] = []
            const executor: AutomationExecutor = {
                async execute(context) {
                    const guard = context.policyGuard
                    if (guard === undefined) throw new Error('runner must attach a policy guard')
                    const decision = await guard.check({
                        id: 'attempt-1',
                        name: 'mark_published',
                        arguments: { project: projectId, publication: 'pub-1' },
                    })
                    if (decision.kind === 'allow') sideEffects.push('published')
                    return {
                        status: 'completed',
                        summary: 'Tried to publish.',
                        actionsTaken: decision.kind === 'allow' ? ['mark_published'] : [],
                        inputTokens: 1,
                        outputTokens: 1,
                        totalTokens: 2,
                        provider: 'openai',
                        model: 'gpt-5',
                    }
                },
            }
            const access: Pick<AccessStore, 'canAccessProject'> = {
                async canAccessProject() {
                    return true
                },
            }
            const runner = createAutomationRunner({ store, usage, access, executor, now: () => t0 })
            const automation: AgenticAutomation = await store.createAutomation({
                projectId,
                ownerUserId: ownerId,
                name: 'Draft only',
                instructions: 'Draft something.',
                triggerKind: 'manual',
                allowedActions: ['draft'],
                channelIds: null,
                maxActionsPerRun: 3,
            })

            const outcome = await runner.runNow({
                projectId,
                automationId: automation.id,
                triggeredByUserId: ownerId,
            })
            expect(sideEffects).toEqual([])
            expect(outcome.run.status).toBe('completed')
            expect(outcome.run.actionsTaken).toContain('blocked:mark_published')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('the runtime executor hands the guard to send for background turns', async () => {
        const sentGuards: unknown[] = []
        const runtime: AutomationRuntimeLike = {
            enabled: () => true,
            async create() {
                return { id: 'conversation-1' } as Awaited<
                    ReturnType<AutomationRuntimeLike['create']>
                >
            },
            async send(_userId, _id, _text, _projectId, _choice, _background, guard) {
                sentGuards.push(guard)
                return { submissionId: 'sub-1' }
            },
            async stop() {},
            async watch(_userId, _id, onFrame) {
                onFrame({ running: true })
                onFrame({ running: false })
            },
        }
        const executor = createRuntimeAutomationExecutor({ runtime: () => runtime, waitMs: 5_000 })
        const context: AutomationExecutionContext = {
            runId: 'run-1',
            automationId: 'automation-1',
            projectId,
            ownerUserId: ownerId,
            name: 'Guarded',
            instructions: 'Check channels.',
            triggeredBy: 'manual',
            triggeredByUserId: ownerId,
            scheduledFor: null,
            allowedActions: ['draft'],
            channelIds: null,
            maxActionsPerRun: 3,
            effectivePerRunTokenCap: null,
            model: null,
            policyGuard: fakeGuard({ automation: liveGrant(), paused: false }),
        }
        await executor.execute(context)
        expect(sentGuards).toHaveLength(1)
        expect(sentGuards[0]).toBe(context.policyGuard)
    })
})
