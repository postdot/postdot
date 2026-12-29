import { beforeEach, describe, expect, it } from 'bun:test'

import type { QueuePublication } from './queue'
import {
    applyClientQueueFilters,
    buildQueueFilterMenu,
    clearQueueRefinements,
    DEFAULT_QUEUE_FILTERS,
    hasQueueNarrowingFilters,
    hasQueueRefinements,
    queueFilterSummary,
    queueQueryScopeKey,
    queueServerParams,
    queueSortOptionsForTab,
    readQueueFilters,
    resetQueueFiltersStore,
    writeQueueFilters,
    type QueueFilterCatalog,
    type QueueFilterState,
} from './queue-filters'
import type { StudioMessageKey } from './studio-messages'

const words: Partial<Record<StudioMessageKey, string>> = {
    inbox_channel_filter: 'Channel',
    inbox_channel_all: 'All channels',
    taxonomy_tags: 'Tags',
    queue_delivery_filter: 'Delivery',
    queue_all_delivery_modes: 'Automatic and by hand',
    queue_manual_delivery_mode: 'By hand only',
    campaign_filter_label: 'Campaign',
    campaign_filter_all: 'All campaigns',
    queue_assignee_filter_label: 'Assignee',
    queue_assignee_everyone_label: 'Everyone',
    queue_assigned_to_me_label: 'Assigned to me',
    sort_label: 'Sort by',
    queue_sort_scheduled_time: 'Scheduled time',
    queue_sort_scheduled_asc: 'Soonest scheduled first',
    queue_sort_scheduled_desc: 'Latest scheduled first',
    queue_sort_updated_desc: 'Recently edited',
    queue_sort_updated_asc: 'Least recently edited',
    queue_sort_created_desc: 'Newest first',
    queue_sort_created_asc: 'Oldest first',
    queue_view_label: 'Queue view',
    queue_view_posts: 'Per post',
    queue_view_queue: 'Per channel',
}

const say = (key: StudioMessageKey) => words[key] ?? key

function publication(overrides: Partial<QueuePublication> = {}): QueuePublication {
    return {
        id: 'pub-1',
        postId: 'post-1',
        channelId: 'ch-1',
        channelName: 'Bluesky',
        channelProfileId: 'bluesky',
        state: 'scheduled',
        draftRevision: 1,
        scheduledAt: 1_700_000_000_000,
        publishedAt: null,
        deliveryMode: 'automatic',
        reviewState: 'compatible',
        postTitle: 'Launch',
        sourceExcerpt: 'Launch excerpt',
        draftReviewState: 'compatible',
        errorMessage: null,
        mediaCount: 0,
        mediaAssetIds: [],
        externalUrl: null,
        tagIds: [],
        unresolvedCommentCount: 0,
        assigneeUserId: null,
        clientReview: null,
        ...overrides,
    }
}

describe('queue server parameters and scope key', () => {
    it('sends only active server filters and the chosen sort', () => {
        expect(queueServerParams(DEFAULT_QUEUE_FILTERS)).toEqual({ sort: 'queue' })
        expect(
            queueServerParams({
                ...DEFAULT_QUEUE_FILTERS,
                channelId: 'ch-1',
                tagIds: ['t-2', 't-1'],
                campaignId: 'camp-1',
                assignedToMe: true,
                sort: 'updated_desc',
            })
        ).toEqual({
            channelId: 'ch-1',
            tagIds: ['t-2', 't-1'],
            campaignId: 'camp-1',
            assignee: 'me',
            sort: 'updated_desc',
        })
    })

    it('produces an empty scope key for the default queue and a stable key independent of tag order', () => {
        expect(queueQueryScopeKey(DEFAULT_QUEUE_FILTERS)).toBe('')
        const a = queueQueryScopeKey({ ...DEFAULT_QUEUE_FILTERS, tagIds: ['b', 'a'] })
        const b = queueQueryScopeKey({ ...DEFAULT_QUEUE_FILTERS, tagIds: ['a', 'b'] })
        expect(a).toBe(b)
        expect(a).not.toBe('')
    })
})

describe('applyClientQueueFilters', () => {
    it('narrows to manual delivery and requires all chosen tags', () => {
        const items = [
            publication({ id: 'a', deliveryMode: 'manual', tagIds: ['t1', 't2'] }),
            publication({ id: 'b', deliveryMode: 'automatic', tagIds: ['t1', 't2'] }),
            publication({ id: 'c', deliveryMode: 'manual', tagIds: ['t1'] }),
        ]
        expect(
            applyClientQueueFilters(items, { manualOnly: true, tagIds: ['t1', 't2'] }).map(
                item => item.id
            )
        ).toEqual(['a'])
    })
})

describe('queueFilterSummary', () => {
    const catalog: QueueFilterCatalog = {
        channels: [
            { id: 'ch-1', name: 'Bluesky' },
            { id: 'ch-2', name: 'Mastodon' },
        ],
        tags: [{ id: 't-1', name: 'Launch' }],
        campaigns: [{ id: 'c-1', name: 'Autumn' }],
        teamProject: true,
    }

    it('returns null when nothing is refined', () => {
        expect(queueFilterSummary(DEFAULT_QUEUE_FILTERS, catalog, 'en', say)).toBeNull()
    })

    it('names active filters with locale separators and never a middle dot', () => {
        const state: QueueFilterState = {
            ...DEFAULT_QUEUE_FILTERS,
            channelId: 'ch-1',
            tagIds: ['t-1'],
        }
        expect(queueFilterSummary(state, catalog, 'en', say)).toBe('Bluesky, Launch')
        expect(queueFilterSummary(state, catalog, 'ar', say)).toBe('Bluesky، Launch')
        expect(queueFilterSummary(state, catalog, 'en', say)).not.toContain('·')
    })

    it('includes delivery, campaign, assignee, sort and per-channel view when set', () => {
        const state: QueueFilterState = {
            ...DEFAULT_QUEUE_FILTERS,
            manualOnly: true,
            campaignId: 'c-1',
            assignedToMe: true,
            sort: 'updated_desc',
            view: 'channels',
        }
        expect(queueFilterSummary(state, catalog, 'en', say)).toBe(
            'By hand only, Autumn, Assigned to me, Recently edited, Per channel'
        )
    })
})

describe('buildQueueFilterMenu', () => {
    it('returns flat groups when the menu fits within the limit', () => {
        const catalog: QueueFilterCatalog = {
            channels: [{ id: 'ch-1', name: 'Bluesky' }],
            tags: [],
            campaigns: null,
            teamProject: false,
        }
        const groups = buildQueueFilterMenu({
            state: DEFAULT_QUEUE_FILTERS,
            catalog,
            locale: 'en',
            say,
            onChange: () => undefined,
        })
        // Delivery (2) + Sort (5) + View (2) = 9 <= 12 -> flat groups, no submenus.
        expect(groups.length).toBe(3)
        expect(groups.flat().every(item => item.items === undefined)).toBe(true)
    })

    it('folds into one row per kind with current value when there are many channels and tags', () => {
        const catalog: QueueFilterCatalog = {
            channels: Array.from({ length: 6 }, (_, i) => ({
                id: `ch-${i}`,
                name: `Channel ${i}`,
            })),
            tags: Array.from({ length: 6 }, (_, i) => ({ id: `t-${i}`, name: `Tag ${i}` })),
            campaigns: [{ id: 'c-1', name: 'Launch' }],
            teamProject: true,
        }
        let nextState: QueueFilterState = {
            ...DEFAULT_QUEUE_FILTERS,
            channelId: 'ch-1',
            tagIds: ['t-0'],
        }
        const groups = buildQueueFilterMenu({
            state: nextState,
            catalog,
            locale: 'en',
            say,
            onChange: next => {
                nextState = next
            },
        })
        expect(groups.length).toBe(2)
        const channelRow = groups[0]!.find(item => item.id === 'kind:channel')
        expect(channelRow?.value).toBe('Channel 1')
        expect(channelRow?.items?.length).toBe(7)

        const tagsRow = groups[0]!.find(item => item.id === 'kind:tags')
        expect(tagsRow?.value).toBe('Tag 0')
        // Toggling a selected tag removes it; toggling another adds it.
        tagsRow?.items?.find(item => item.id === 'tag:t-1')?.onPress?.()
        expect(nextState.tagIds).toEqual(['t-0', 't-1'])
    })

    it('hides assignee on solo projects and campaigns when marketing is off', () => {
        const catalog: QueueFilterCatalog = {
            channels: [
                { id: 'ch-1', name: 'Bluesky' },
                { id: 'ch-2', name: 'Mastodon' },
            ],
            tags: Array.from({ length: 10 }, (_, i) => ({ id: `t-${i}`, name: `Tag ${i}` })),
            campaigns: null,
            teamProject: false,
        }
        const groups = buildQueueFilterMenu({
            state: DEFAULT_QUEUE_FILTERS,
            catalog,
            locale: 'en',
            say,
            onChange: () => undefined,
        })
        const ids = groups.flat().map(item => item.id)
        expect(ids).not.toContain('kind:campaign')
        expect(ids).not.toContain('kind:assignee')
    })
})

describe('queue sort options and in-memory session state', () => {
    beforeEach(() => resetQueueFiltersStore())

    it('offers tab-appropriate sort options', () => {
        expect(queueSortOptionsForTab('published').map(o => o.value)).toEqual([
            'scheduled_desc',
            'scheduled_asc',
        ])
        expect(queueSortOptionsForTab('scheduled').map(o => o.value)).toContain('scheduled_asc')
    })

    it('starts each history tab in its own order and clears back to that order', () => {
        for (const [tab, sort] of [
            ['published', 'scheduled_desc'],
            ['drafts', 'updated_desc'],
            ['cancelled', 'updated_desc'],
        ] as const) {
            const initial = readQueueFilters('p', tab)
            expect(queueServerParams(initial).sort).toBe(sort)
            expect(queueQueryScopeKey(initial)).not.toBe(queueQueryScopeKey(DEFAULT_QUEUE_FILTERS))
            expect(hasQueueRefinements(initial)).toBe(false)
            expect(
                queueFilterSummary(
                    initial,
                    { channels: [], tags: [], campaigns: null, teamProject: false },
                    'en',
                    say
                )
            ).toBeNull()
            expect(clearQueueRefinements({ ...initial, channelId: 'one' }).sort).toBe(sort)
            expect(queueSortOptionsForTab(tab).map(option => option.value)).not.toContain('queue')
        }
    })

    it('opens the whole requested Home list even after browsing a narrower queue', () => {
        writeQueueFilters('p', { ...DEFAULT_QUEUE_FILTERS, tab: 'drafts', channelId: 'one' })
        const linked = readQueueFilters('p', 'attention')
        expect(linked.tab).toBe('attention')
        expect(hasQueueNarrowingFilters(linked)).toBe(false)
    })

    it('keeps filter state per project while the app is open and clears cleanly', () => {
        const modified: QueueFilterState = {
            ...DEFAULT_QUEUE_FILTERS,
            tab: 'published',
            channelId: 'ch-1',
            view: 'channels',
        }
        writeQueueFilters('proj-1', modified)
        expect(readQueueFilters('proj-1')).toEqual(modified)
        expect(readQueueFilters('proj-2')).toEqual(DEFAULT_QUEUE_FILTERS)
        expect(hasQueueRefinements(modified)).toBe(true)
        expect(hasQueueNarrowingFilters(modified)).toBe(true)
        expect(clearQueueRefinements(modified)).toEqual({
            ...DEFAULT_QUEUE_FILTERS,
            tab: 'published',
            sort: 'scheduled_desc',
        })
    })
})
