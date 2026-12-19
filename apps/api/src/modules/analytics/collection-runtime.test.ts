import { describe, expect, it } from 'bun:test'

import { createAnalyticsCollectionRuntime } from './collection-runtime'

const hour = 60 * 60 * 1000
const now = 1_800_000_000_000

interface Candidate {
    projectId: string
    projectName: string
    channelId: string
    channelName: string
    provider: string | null
    publicationId: string
    publishedAt: number
    lastCollectedAt: number | null
}

function harness(
    input: {
        readonly enabled?: boolean
        readonly stepsHours?: readonly number[]
        readonly candidates?: readonly Candidate[]
        readonly optedOut?: readonly string[]
        readonly budget?: number
        readonly rateLimited?: boolean
    } = {}
) {
    const calls: {
        projectId: string
        channelId: string
        provider: string
        ids: readonly string[]
    }[] = []
    const runtime = createAnalyticsCollectionRuntime({
        settings: {
            read: async () => ({
                enabled: input.enabled ?? true,
                stepsHours: input.stepsHours ?? [1, 6, 24, 72, 168, 720],
                updatedAt: null,
            }),
            listChannels: async () =>
                (input.optedOut ?? []).map(channelId => ({
                    channelId,
                    enabled: false,
                    updatedAt: now,
                })),
            isChannelEnabled: async (channelId: string) =>
                !(input.optedOut ?? []).includes(channelId),
            write: async () => {
                throw new Error('not used')
            },
            writeChannel: async () => {
                throw new Error('not used')
            },
        } as never,
        insights: {
            listCollectionCandidates: async () => input.candidates ?? [],
            listCollectionProjects: async () => [
                { projectId: 'project-1', projectName: 'Project', subjectId: 'subject-1' },
                { projectId: 'project-2', projectName: 'Other', subjectId: 'subject-2' },
            ],
        },
        collector: {
            async collect(request) {
                calls.push({
                    projectId: request.projectId,
                    channelId: request.channelId,
                    provider: request.provider,
                    ids: request.publicationIds,
                })
                return {
                    provider: request.provider,
                    fetchedAt: now,
                    inserted: request.publicationIds.length,
                    duplicates: 0,
                    rateLimited: input.rateLimited,
                }
            },
        },
        now: () => now,
        providerCallBudget: input.budget ?? 10,
    })
    return { runtime, calls }
}

function candidate(overrides: Partial<Candidate> = {}): Candidate {
    return {
        projectId: 'project-1',
        projectName: 'Project',
        channelId: 'channel-1',
        channelName: 'Channel',
        provider: 'bluesky',
        publicationId: 'publication-1',
        publishedAt: now - 2 * hour,
        lastCollectedAt: null,
        ...overrides,
    }
}

describe('analytics collection runtime', () => {
    it('does nothing while scheduled collection is off', async () => {
        const { runtime, calls } = harness({ enabled: false, candidates: [candidate()] })
        const report = await runtime.runOnce()
        expect(report.skipped).toBe('disabled')
        expect(calls).toHaveLength(0)
    })

    it('reads a post when its step has come and leaves it alone otherwise', async () => {
        const { runtime, calls } = harness({
            candidates: [
                candidate({ publicationId: 'due', publishedAt: now - 2 * hour }),
                candidate({ publicationId: 'fresh', publishedAt: now - 20 * 60 * 1000 }),
                candidate({
                    publicationId: 'read-at-one-hour',
                    publishedAt: now - 7 * hour,
                    lastCollectedAt: now - 6 * hour,
                }),
            ],
        })
        const report = await runtime.runOnce()
        expect(report.due).toBe(2)
        expect(calls).toHaveLength(1)
        expect([...calls[0]!.ids].sort()).toEqual(['due', 'read-at-one-hour'])
        expect(report.inserted).toBe(2)
    })

    it('skips a channel that opted out', async () => {
        const { runtime, calls } = harness({
            candidates: [
                candidate({ publicationId: 'opted-out', channelId: 'channel-2' }),
                candidate({ publicationId: 'due' }),
            ],
            optedOut: ['channel-2'],
        })
        const report = await runtime.runOnce()
        expect(report.skippedByChannelOptOut).toBe(1)
        expect(calls.flatMap(call => call.ids)).toEqual(['due'])
    })

    it('bounds how many channel calls one provider receives per tick', async () => {
        const { runtime, calls } = harness({
            candidates: [
                candidate({ publicationId: 'one', channelId: 'channel-a' }),
                candidate({ publicationId: 'two', channelId: 'channel-b' }),
            ],
            budget: 1,
        })
        const report = await runtime.runOnce()
        expect(calls).toHaveLength(1)
        expect(report.skippedByBudget).toBe(1)
    })

    it('backs off a provider that reports a rate limit instead of retrying at once', async () => {
        const { runtime, calls } = harness({
            candidates: [candidate()],
            rateLimited: true,
        })
        await runtime.runOnce()
        expect(calls).toHaveLength(1)
        const second = await runtime.runOnce()
        expect(calls).toHaveLength(1)
        expect(second.skippedByBackoff).toBe(1)
    })

    it('ignores a manual channel and a provider it cannot collect', async () => {
        const { runtime, calls } = harness({
            candidates: [
                candidate({ provider: null }),
                candidate({ publicationId: 'manual', provider: null }),
            ],
        })
        const report = await runtime.runOnce()
        expect(calls).toHaveLength(0)
        expect(report.due).toBe(0)
    })

    it('reports the plan without calling any provider', async () => {
        const { runtime, calls } = harness({
            candidates: [candidate({ publicationId: 'one' }), candidate({ publicationId: 'two' })],
        })
        const plan = await runtime.plan()
        expect(calls).toHaveLength(0)
        expect(plan.dueByChannel[0]?.due).toBe(2)
        expect(plan.dueByChannel[0]?.provider).toBe('bluesky')
    })
})
