import { describe, expect, test } from 'bun:test'

import { Check } from 'typebox/value'

import {
    assistantDisplayToolNames,
    assistantHistoryProvider,
    readAssistantBlock,
} from './assistant-block'

describe('assistant block schema', () => {
    test('accepts every block kind the display tools emit', () => {
        const blocks = [
            { kind: 'post-preview', projectId: 'p1', publicationId: 'pub1', postId: 'post1' },
            {
                kind: 'publication-list',
                projectId: 'p1',
                timeZone: 'UTC',
                publicationIds: ['pub1'],
                more: false,
            },
            {
                kind: 'calendar-extract',
                projectId: 'p1',
                timeZone: 'UTC',
                publicationIds: ['pub1'],
                date: '2026-11-20',
                view: 'week',
                from: 0,
                to: 1,
                more: false,
            },
            {
                kind: 'performance-chart',
                projectId: 'p1',
                publicationId: 'pub1',
                provider: 'bluesky',
                metric: 'likeCount',
                timeZone: 'UTC',
                observationIds: ['o1'],
            },
            { kind: 'choices', question: 'Which?', options: ['A', 'B'] },
            { kind: 'guideline-saved', entryId: 'e1', statement: 'Be plain.', projectName: 'P' },
            {
                kind: 'memory-saved',
                entryId: 'e1',
                statement: 'Be plain.',
                scope: 'all_projects',
                replaced: 0,
            },
            {
                kind: 'web-sources',
                sources: [{ url: 'https://example.test/a', title: 'A', retrievedAt: 1 }],
            },
            { kind: 'channel-list', projectId: 'p1', channelIds: ['c1'], more: false },
            {
                kind: 'analytics-overview',
                projectId: 'p1',
                timeZone: 'UTC',
                days: 30,
            },
            { kind: 'notification-inbox', limit: 5 },
            {
                kind: 'media-generation-job',
                projectId: 'p1',
                jobId: 'job1',
                modality: 'video',
                status: 'running',
                prompt: 'a koi pond',
                model: 'gemini-omni-1.2-flash',
                durationSeconds: 5,
                aspectRatio: '16:9',
            },
        ] as const
        for (const block of blocks) {
            expect(readAssistantBlock(block)?.kind).toBe(block.kind)
        }
    })

    test('channel-list stores the selection and rejects foreign shapes', () => {
        expect(
            readAssistantBlock({
                kind: 'channel-list',
                projectId: 'p1',
                channelIds: ['c1', 'c2'],
                more: true,
            })
        ).toMatchObject({ kind: 'channel-list', channelIds: ['c1', 'c2'], more: true })
        expect(
            readAssistantBlock({
                kind: 'channel-list',
                projectId: '../x',
                channelIds: [],
                more: false,
            })
        ).toBeUndefined()
        expect(
            readAssistantBlock({
                kind: 'channel-list',
                projectId: 'p1',
                channelIds: ['c1', 'c1'],
                more: false,
            })
        ).toBeUndefined()
    })

    test('analytics-overview keeps the Performance page periods', () => {
        for (const days of [7, 30, 90]) {
            expect(
                readAssistantBlock({
                    kind: 'analytics-overview',
                    projectId: 'p1',
                    timeZone: 'Europe/Paris',
                    days,
                    channelId: 'c1',
                })?.kind
            ).toBe('analytics-overview')
        }
        expect(
            readAssistantBlock({
                kind: 'analytics-overview',
                projectId: 'p1',
                timeZone: 'UTC',
                days: 14,
            })
        ).toBeUndefined()
    })

    test('notification-inbox stores no selection, only an optional project and a limit', () => {
        expect(readAssistantBlock({ kind: 'notification-inbox', limit: 5 })).toMatchObject({
            kind: 'notification-inbox',
            limit: 5,
        })
        expect(
            readAssistantBlock({ kind: 'notification-inbox', projectId: 'p1', limit: 3 })
        ).toMatchObject({ projectId: 'p1', limit: 3 })
        expect(readAssistantBlock({ kind: 'notification-inbox', limit: 0 })).toBeUndefined()
        expect(readAssistantBlock({ kind: 'notification-inbox', limit: 11 })).toBeUndefined()
        expect(readAssistantBlock({ kind: 'notification-inbox', limit: '5' })).toBeUndefined()
    })

    test('performance-chart accepts every provider whose analytics Postdot collects', () => {
        for (const provider of [
            'bluesky',
            'mastodon',
            'dailydev',
            'devto',
            'facebook',
            'instagram',
            'x',
            'linkedin',
        ]) {
            expect(Check(assistantHistoryProvider, provider)).toBe(true)
            expect(
                readAssistantBlock({
                    kind: 'performance-chart',
                    projectId: 'p1',
                    publicationId: 'pub1',
                    provider,
                    metric: 'likes',
                    timeZone: 'UTC',
                    observationIds: ['o1'],
                })?.kind
            ).toBe('performance-chart')
        }
        expect(Check(assistantHistoryProvider, 'threads')).toBe(false)
        expect(Check(assistantHistoryProvider, 'youtube')).toBe(false)
    })

    test('media-generation-job keeps the generation bounds', () => {
        const base = {
            kind: 'media-generation-job',
            projectId: 'p1',
            jobId: 'job1',
            modality: 'video',
            status: 'queued',
            prompt: 'a koi pond',
            model: 'gemini-omni-1.2-flash',
        }
        expect(
            readAssistantBlock({ ...base, durationSeconds: 15, aspectRatio: '9:16' })
        ).toMatchObject({ kind: 'media-generation-job', durationSeconds: 15, aspectRatio: '9:16' })
        expect(readAssistantBlock({ ...base, durationSeconds: 16 })).toBeUndefined()
        expect(readAssistantBlock({ ...base, durationSeconds: 2 })).toBeUndefined()
        expect(readAssistantBlock({ ...base, aspectRatio: '4:3' })).toBeUndefined()
        expect(readAssistantBlock({ ...base, status: 'done' })).toBeUndefined()
        expect(readAssistantBlock({ ...base, modality: 'image' })).toBeUndefined()
    })

    test('the display tool names cover the block-emitting tools', () => {
        expect(assistantDisplayToolNames).toContain('show_channels')
        expect(assistantDisplayToolNames).toContain('show_analytics')
        expect(assistantDisplayToolNames).toContain('show_notifications')
        expect(assistantDisplayToolNames).toContain('show_performance')
    })
})
