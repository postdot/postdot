import { describe, expect, test } from 'bun:test'

import {
    DEMO_IDENTITIES,
    normalizeDemoTimestamps,
    rewriteDemoIds,
    type DemoIdentityMap,
} from './product-screenshots'

describe('product screenshot determinism helpers', () => {
    const firstRun: DemoIdentityMap = {
        userId: 'user-random-run-1',
        workspaceId: 'ws-random-run-1',
        projectId: 'proj-random-run-1',
    }
    const secondRun: DemoIdentityMap = {
        userId: 'user-random-run-2',
        workspaceId: 'ws-random-run-2',
        projectId: 'proj-random-run-2',
    }

    test('maps different seeded runs to identical demo identities and translates outbound requests back', () => {
        const makePayload = (ids: DemoIdentityMap) =>
            JSON.stringify({
                user: { id: ids.userId, name: 'Avery Morgan' },
                workspace: { id: ids.workspaceId, name: 'Field Notes' },
                project: {
                    id: ids.projectId,
                    workspaceId: ids.workspaceId,
                    name: 'Field Notes Editorial',
                },
            })

        const normalizedFirst = rewriteDemoIds(makePayload(firstRun), firstRun, 'to-demo')
        const normalizedSecond = rewriteDemoIds(makePayload(secondRun), secondRun, 'to-demo')

        expect(normalizedFirst).toBe(normalizedSecond)
        expect(JSON.parse(normalizedFirst)).toEqual({
            user: { id: DEMO_IDENTITIES.userId, name: 'Avery Morgan' },
            workspace: { id: DEMO_IDENTITIES.workspaceId, name: 'Field Notes' },
            project: {
                id: DEMO_IDENTITIES.projectId,
                workspaceId: DEMO_IDENTITIES.workspaceId,
                name: 'Field Notes Editorial',
            },
        })

        const outboundUrl = `http://127.0.0.1:4100/api/projects/${DEMO_IDENTITIES.projectId}/publications?workspaceId=${DEMO_IDENTITIES.workspaceId}`
        expect(rewriteDemoIds(outboundUrl, secondRun, 'to-real')).toBe(
            `http://127.0.0.1:4100/api/projects/${secondRun.projectId}/publications?workspaceId=${secondRun.workspaceId}`
        )
    })

    test('replaces wall-clock publishedAt with the demo scheduledAt for published items only', () => {
        const scheduledAt = Date.UTC(2035, 2, 2, 9, 0)
        const payload = {
            editors: [
                {
                    publication: {
                        state: 'published',
                        scheduledAt,
                        publishedAt: Date.UTC(2026, 11, 6, 0, 32),
                    },
                },
                {
                    publication: {
                        state: 'scheduled',
                        scheduledAt: Date.UTC(2035, 2, 14, 15, 0),
                        publishedAt: null,
                    },
                },
            ],
        }

        expect(normalizeDemoTimestamps(payload)).toEqual({
            editors: [
                {
                    publication: {
                        state: 'published',
                        scheduledAt,
                        publishedAt: scheduledAt,
                    },
                },
                {
                    publication: {
                        state: 'scheduled',
                        scheduledAt: Date.UTC(2035, 2, 14, 15, 0),
                        publishedAt: null,
                    },
                },
            ],
        })
    })
})
