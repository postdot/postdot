import { expect, test } from 'bun:test'

import type { AssistantBlock } from '@postdot/core'

import { assistantBlockHref } from './assistant-block-navigation'

const scope = { projectId: 'project-1', timeZone: 'Europe/Paris' }
const paths: readonly [AssistantBlock, string | undefined][] = [
    [
        { ...scope, kind: 'post-preview', postId: 'post-1', publicationId: 'pub-1' },
        '/dashboard/projects/project-1/posts/post-1?publicationId=pub-1',
    ],
    [
        {
            ...scope,
            kind: 'publication-list',
            channelId: 'channel-1',
            state: 'draft',
            publicationIds: [],
            more: false,
        },
        '/dashboard/projects/project-1/queue?view=channels&filter=draft&channelId=channel-1',
    ],
    [
        {
            ...scope,
            kind: 'calendar-extract',
            date: '2026-11-01',
            view: 'month',
            from: 10,
            to: 20,
            publicationIds: [],
            more: false,
        },
        '/dashboard/projects/project-1/overview?date=2026-11-01&view=month&states=scheduled',
    ],
    [
        {
            ...scope,
            kind: 'performance-chart',
            publicationId: 'pub-1',
            provider: 'bluesky',
            metric: 'likeCount',
            from: 10,
            to: 20,
            observationIds: [],
        },
        '/dashboard/projects/project-1/performance?publicationId=pub-1&provider=bluesky&metric=likeCount&from=10&to=20',
    ],
    [{ kind: 'choices', question: 'Which channel?', options: ['Newsletter', 'Blog'] }, undefined],
]
for (const [block, href] of paths)
    test(`${block.kind} opens its matching Studio scope`, () => {
        expect(assistantBlockHref(block)).toBe(href)
    })
