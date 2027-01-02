import { describe, expect, test } from 'bun:test'

import type { AssistantBlock } from '@postdot/core'
import { renderToStaticMarkup } from 'react-dom/server'

import type {
    ChannelListItem,
    MediaReference,
    Notification,
    ProjectAnalytics,
    PublisherConnection,
} from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import {
    AnalyticsOverviewView,
    ChannelListView,
    MediaAssetBlockView,
    NotificationListView,
    selectChannelBlockRows,
} from './assistant-block'

function channel(overrides: Record<string, unknown> = {}): ChannelListItem {
    return {
        id: 'c1',
        name: 'Newsletter',
        profileId: 'bluesky',
        state: 'active',
        executionMode: 'automatic',
        execution: { kind: 'built_in', contractId: 'bluesky' },
        imageUrl: null,
        ...overrides,
    } as unknown as ChannelListItem
}

function connection(overrides: Record<string, unknown> = {}): PublisherConnection {
    return {
        id: 'pc1',
        channelId: 'c1',
        state: 'active',
        ...overrides,
    } as unknown as PublisherConnection
}

describe('channel list block', () => {
    test('renders avatar, provider mark and connection state as muted text, never a pill', () => {
        const html = renderToStaticMarkup(
            <ChannelListView
                channels={[
                    channel(),
                    channel({
                        id: 'c2',
                        name: 'Blog <script>',
                        profileId: 'custom',
                        executionMode: 'manual',
                        execution: { kind: 'manual' },
                    }),
                    channel({ id: 'c3', name: 'Old', state: 'archived' }),
                ]}
                connections={[connection(), connection({ channelId: 'c3', state: 'revoked' })]}
            />
        )
        // The avatar carries the provider mark.
        expect(html).toContain('data-channel-avatar="true"')
        expect(html).toContain('data-channel-profile="bluesky"')
        // User content stays direction-isolated and escaped.
        expect(html).toContain('<bdi>Newsletter</bdi>')
        expect(html).toContain('&lt;script&gt;')
        expect(html).not.toContain('<script>')
        // The provider name and the connection state sit in muted text.
        expect(html).toContain(m.channel_connected())
        expect(html).toContain(m.channel_manual())
        expect(html).toContain(m.channel_archived())
        expect(html).toContain('text-muted-foreground')
        // No status pill: nothing renders the pill rounding on a state label.
        expect(html).not.toContain('rounded-full')
    })

    test('renders the empty state when no channel is selected', () => {
        const html = renderToStaticMarkup(<ChannelListView channels={[]} connections={[]} />)
        expect(html).toContain(m.channels_empty_title())
    })

    test('the stored selection reads the live list in order and fails when a channel is gone', () => {
        const block: Extract<AssistantBlock, { kind: 'channel-list' }> = {
            kind: 'channel-list',
            projectId: 'p1',
            channelIds: ['c2', 'c1'],
            more: false,
        }
        const live = [channel({ id: 'c1' }), channel({ id: 'c2', name: 'Blog' })]
        expect(selectChannelBlockRows(live, block)?.map(item => item.id)).toEqual(['c2', 'c1'])
        expect(selectChannelBlockRows(live, { ...block, channelIds: ['c1', 'gone'] })).toBeNull()
    })
})

describe('analytics overview block', () => {
    function report(overrides: Record<string, unknown> = {}): ProjectAnalytics {
        return {
            range: { from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 8) },
            projectTimeZone: 'UTC',
            historical: {
                publications: { published: 4, failed: 1, ambiguous: 0 },
                retries: { scheduled: 2 },
                buckets: [
                    {
                        bucketDate: '2026-11-02',
                        metrics: {
                            publicationsPublished: 3,
                            publicationsFailed: 1,
                            publicationsAmbiguous: 0,
                        },
                    },
                ],
            },
            coverage: { skippedFactCount: 0, dataQuality: { invalidMetadata: 0 } },
            ...overrides,
        } as unknown as ProjectAnalytics
    }

    test('renders the key numbers and the daily bar series', () => {
        const html = renderToStaticMarkup(<AnalyticsOverviewView report={report()} locale="en" />)
        // Key numbers as a description list, not bordered cards.
        expect(html).toContain('<dl')
        expect(html).toContain(m.delivery_published())
        expect(html).toContain(m.delivery_failed())
        expect(html).toContain('>4</dd>')
        expect(html).toContain('>1</dd>')
        // Each day says its own numbers.
        expect(html).toMatch(
            /aria-label="Monday,? 2 ?November[^"]*Published 3, Failed 1"|aria-label="Monday, November 2, Published 3, Failed 1"/
        )
        expect(html).toContain(m.delivery_daily())
        expect(html).not.toContain('rounded-lg border')
    })

    test('omits the bar series when nothing was published', () => {
        const empty = report({
            historical: {
                publications: { published: 0, failed: 0, ambiguous: 0 },
                retries: { scheduled: 0 },
                buckets: [],
            },
        })
        const html = renderToStaticMarkup(<AnalyticsOverviewView report={empty} locale="en" />)
        expect(html).not.toContain('role="img"')
        expect(html).toContain('>0</dd>')
    })
})

describe('notification inbox block', () => {
    function notification(overrides: Record<string, unknown> = {}): Notification {
        return {
            id: 'n1',
            projectId: 'p1',
            sourceEventId: 'e1',
            kind: 'publication_failed',
            severity: 'error',
            subject: { type: 'publication', id: 'pub1' },
            title: 'Publication failed',
            body: 'The publication could not be delivered.',
            readAt: null,
            archivedAt: null,
            createdAt: Date.UTC(2026, 10, 20, 9),
            context: {
                postId: 'post1',
                postTitle: 'Field notes <b>',
                sourceExcerpt: null,
                mediaCount: 0,
                canRetry: true,
                channel: { id: 'c1', name: 'Newsletter', imageUrl: null },
                projectId: 'p1',
                projectName: 'Launch',
                scheduledAt: null,
            },
            ...overrides,
        } as unknown as Notification
    }

    test('renders the latest items with links and direction-isolated titles', () => {
        const html = renderToStaticMarkup(
            <NotificationListView
                notifications={[
                    notification(),
                    notification({ id: 'n2', projectId: null, context: null }),
                ]}
                locale="en"
                timeZone="UTC"
                onOpen={() => {}}
            />
        )
        // The post title wins and stays escaped and direction-isolated.
        expect(html).toContain('<bdi>Field notes &lt;b&gt;</bdi>')
        expect(html).not.toContain('<b>Field notes')
        // A linked item renders a button; an item without a project renders plain text.
        expect(html).toContain('<button')
        const withoutProject = renderToStaticMarkup(
            <NotificationListView
                notifications={[notification({ id: 'n3', projectId: null, context: null })]}
                locale="en"
                timeZone="UTC"
                onOpen={() => {}}
            />
        )
        expect(withoutProject).not.toContain('<button')
    })

    test('renders the empty state', () => {
        const html = renderToStaticMarkup(
            <NotificationListView notifications={[]} locale="en" timeZone="UTC" onOpen={() => {}} />
        )
        expect(html).toContain(m.notifications_empty())
    })
})

function mediaReference(
    assetOverrides: Record<string, unknown> = {},
    representations: readonly Record<string, unknown>[] = [
        {
            id: 'rep-1',
            kind: 'original',
            state: 'ready',
            family: 'image',
            width: 1024,
            height: 768,
        },
    ]
): MediaReference {
    return {
        asset: {
            id: 'asset-1',
            projectId: 'project-1',
            originalFilename: 'red-kite.png',
            state: 'ready',
            generationKind: 'ai',
            generation: {
                origin: 'ai-generated',
                model: 'image-model-1',
                prompt: 'A red kite',
                generatedAt: '2026-06-01T10:00:00.000Z',
            },
            ...assetOverrides,
        },
        representations,
    } as unknown as MediaReference
}

const mediaAssetBlock: Extract<AssistantBlock, { kind: 'media-asset' }> = {
    kind: 'media-asset',
    projectId: 'project-1',
    mediaAssetId: 'asset-1',
    jobId: 'job-1',
    prompt: 'A red kite',
    model: 'image-model-1',
}

describe('media asset block', () => {
    test('renders the preview, file name, dimensions and AI mark for a generated image', () => {
        const html = renderToStaticMarkup(
            <MediaAssetBlockView block={mediaAssetBlock} asset={mediaReference()} locale="en" />
        )
        expect(html).toContain('red-kite.png')
        expect(html).toContain('1,024 × 768')
        expect(html).toContain(m.media_ai_generated_label())
        expect(html).toContain('A red kite')
        expect(html).toContain('image-model-1')
        // The preview loads through the authenticated media content route.
        expect(html).toContain('/api/projects/project-1/media/asset-1/content?variant=preview')
    })

    test('omits the AI mark and dimensions when the asset carries neither', () => {
        const html = renderToStaticMarkup(
            <MediaAssetBlockView
                block={mediaAssetBlock}
                asset={mediaReference({ generationKind: null, generation: null }, [])}
                locale="en"
            />
        )
        expect(html).toContain('red-kite.png')
        expect(html).not.toContain(m.media_ai_generated_label())
        expect(html).not.toContain('×')
    })
})
