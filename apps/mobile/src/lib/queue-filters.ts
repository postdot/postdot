import { channelPicture, type MenuItem } from '../components/primitives/menu-types'
import type { ListPublicationsOptions, PublicationSortValue } from './api'
import { formatList } from './list-format'
import type { QueuePublication } from './queue'
import type { QueueFilter, QueueViewMode } from './queue-feed'
import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * Pure queue filter, sort and view shaping: server parameters, in-memory
 * per-project state (kept while the app is open, never on disk), the quiet
 * summary line under the tabs, and the native menu layout (flat when short,
 * one line per kind opening its choices when long).
 */

/** Above this many rows in one menu, each kind folds into a submenu row. */
export const MENU_FLAT_LIMIT = 12

export interface NamedOption {
    readonly id: string
    readonly name: string
}

export interface QueueFilterState {
    readonly tab: QueueFilter
    readonly channelId: string | null
    readonly tagIds: readonly string[]
    readonly manualOnly: boolean
    readonly campaignId: string | null
    readonly assignedToMe: boolean
    readonly sort: PublicationSortValue
    readonly view: QueueViewMode
}

export const DEFAULT_QUEUE_FILTERS: QueueFilterState = {
    tab: 'all',
    channelId: null,
    tagIds: [],
    manualOnly: false,
    campaignId: null,
    assignedToMe: false,
    sort: 'queue',
    view: 'posts',
}

const sessionFilters = new Map<string, QueueFilterState>()

export function readQueueFilters(
    projectId: string | null,
    requestedTab?: QueueFilter
): QueueFilterState {
    const saved = projectId === null ? undefined : sessionFilters.get(projectId)
    if (requestedTab === undefined) return saved ?? DEFAULT_QUEUE_FILTERS
    // Home links to every post in this tab, even after filtering the list.
    return {
        ...DEFAULT_QUEUE_FILTERS,
        tab: requestedTab,
        sort: defaultQueueSort(requestedTab),
        view: saved?.view ?? 'posts',
    }
}

export function writeQueueFilters(projectId: string | null, state: QueueFilterState): void {
    if (projectId === null) return
    sessionFilters.set(projectId, state)
}

export function resetQueueFiltersStore(): void {
    sessionFilters.clear()
}

/** Parameters sent to `GET /api/projects/:projectId/publications`. */
export function queueServerParams(
    state: Pick<QueueFilterState, 'channelId' | 'tagIds' | 'campaignId' | 'assignedToMe' | 'sort'>
): Pick<ListPublicationsOptions, 'channelId' | 'tagIds' | 'campaignId' | 'assignee' | 'sort'> {
    return {
        ...(state.channelId === null ? {} : { channelId: state.channelId }),
        ...(state.tagIds.length === 0 ? {} : { tagIds: state.tagIds }),
        ...(state.campaignId === null ? {} : { campaignId: state.campaignId }),
        ...(state.assignedToMe ? { assignee: 'me' } : {}),
        sort: state.sort,
    }
}

/** Stable cache scope key for the server-side queue parameters. Empty when default. */
export function queueQueryScopeKey(
    state: Pick<QueueFilterState, 'channelId' | 'tagIds' | 'campaignId' | 'assignedToMe' | 'sort'>
): string {
    const parts: string[] = []
    if (state.channelId !== null) parts.push(`ch=${state.channelId}`)
    if (state.tagIds.length > 0) parts.push(`tags=${[...state.tagIds].sort().join(',')}`)
    if (state.campaignId !== null) parts.push(`camp=${state.campaignId}`)
    if (state.assignedToMe) parts.push('assignee=me')
    if (state.sort !== 'queue') parts.push(`sort=${state.sort}`)
    return parts.join('&')
}

/**
 * Client-side filters that the publications endpoint does not carry as query
 * parameters: manual delivery mode, plus tag safety when reading cached rows.
 */
export function applyClientQueueFilters(
    items: readonly QueuePublication[],
    state: Pick<QueueFilterState, 'manualOnly' | 'tagIds'>
): readonly QueuePublication[] {
    if (!state.manualOnly && state.tagIds.length === 0) return items
    return items.filter(item => {
        if (state.manualOnly && item.deliveryMode !== 'manual') return false
        if (state.tagIds.length > 0) {
            const itemTags = new Set(item.tagIds)
            if (!state.tagIds.every(id => itemTags.has(id))) return false
        }
        return true
    })
}

/** True when any filter, sort or view option differs from the default queue. */
export function hasQueueRefinements(state: QueueFilterState): boolean {
    return (
        hasQueueNarrowingFilters(state) ||
        state.sort !== defaultQueueSort(state.tab) ||
        state.view !== 'posts'
    )
}

/** True when a narrowing filter (excluding sort and view) is active. */
export function hasQueueNarrowingFilters(state: QueueFilterState): boolean {
    return (
        state.channelId !== null ||
        state.tagIds.length > 0 ||
        state.manualOnly ||
        state.campaignId !== null ||
        state.assignedToMe
    )
}

export function clearQueueRefinements(state: QueueFilterState): QueueFilterState {
    return { ...DEFAULT_QUEUE_FILTERS, tab: state.tab, sort: defaultQueueSort(state.tab) }
}

export interface QueueSortOption {
    readonly value: PublicationSortValue
    readonly labelKey: StudioMessageKey
}

const SORT_LABELS: Record<PublicationSortValue, StudioMessageKey> = {
    queue: studioKey('queue_sort_scheduled_time'),
    scheduled_asc: studioKey('queue_sort_scheduled_asc'),
    scheduled_desc: studioKey('queue_sort_scheduled_desc'),
    updated_desc: studioKey('queue_sort_updated_desc'),
    updated_asc: studioKey('queue_sort_updated_asc'),
    created_desc: studioKey('queue_sort_created_desc'),
    created_asc: studioKey('queue_sort_created_asc'),
}

/** Sort choices for a tab, matching Studio's `queueSortOptions`. */
export function queueSortOptionsForTab(tab: QueueFilter): readonly QueueSortOption[] {
    const pick = (values: readonly PublicationSortValue[]) =>
        values.map(value => ({ value, labelKey: SORT_LABELS[value] }))
    if (tab === 'scheduled') {
        return pick(['queue', 'scheduled_asc', 'scheduled_desc', 'updated_desc', 'updated_asc'])
    }
    if (tab === 'published') {
        return pick(['scheduled_desc', 'scheduled_asc'])
    }
    if (tab === 'drafts' || tab === 'cancelled') {
        return pick(['updated_desc', 'updated_asc', 'created_desc', 'created_asc'])
    }
    return pick(['queue', 'updated_desc', 'updated_asc', 'created_desc', 'created_asc'])
}

export function defaultQueueSort(tab: QueueFilter): PublicationSortValue {
    if (tab === 'published') return 'scheduled_desc'
    if (tab === 'drafts' || tab === 'cancelled') return 'updated_desc'
    return 'queue'
}

export function sortLabelKey(sort: PublicationSortValue): StudioMessageKey {
    return SORT_LABELS[sort]
}

export interface QueueFilterCatalog {
    readonly channels: readonly NamedOption[]
    readonly tags: readonly NamedOption[]
    /** Null when marketing tools are turned off for the project. */
    readonly campaigns: readonly NamedOption[] | null
    /** Solo projects never show the Assigned-to-me filter. */
    readonly teamProject: boolean
}

/**
 * Quiet summary line under the tabs naming what is filtered in words
 * (e.g. "Bluesky, Launch"), or null when nothing is refined.
 */
export function queueFilterSummary(
    state: QueueFilterState,
    catalog: QueueFilterCatalog,
    locale: string,
    say: (key: StudioMessageKey) => string
): string | null {
    const parts: string[] = []
    if (state.channelId !== null) {
        const channel = catalog.channels.find(item => item.id === state.channelId)
        parts.push(channel?.name ?? say(studioKey('inbox_channel_filter')))
    }
    for (const tagId of state.tagIds) {
        const tag = catalog.tags.find(item => item.id === tagId)
        if (tag !== undefined) parts.push(tag.name)
    }
    if (state.manualOnly) parts.push(say(studioKey('queue_manual_delivery_mode')))
    if (state.campaignId !== null) {
        const campaign = catalog.campaigns?.find(item => item.id === state.campaignId)
        parts.push(campaign?.name ?? say(studioKey('campaign_filter_label')))
    }
    if (state.assignedToMe) parts.push(say(studioKey('queue_assigned_to_me_label')))
    if (state.sort !== defaultQueueSort(state.tab)) parts.push(say(SORT_LABELS[state.sort]))
    if (state.view === 'channels') parts.push(say(studioKey('queue_view_queue')))
    return parts.length === 0 ? null : formatList(locale, parts)
}

export interface FilterKind {
    readonly id: string
    readonly section: 'filter' | 'display'
    readonly label: string
    readonly currentValue: string
    readonly items: readonly MenuItem[]
}

/**
 * Builds the native filter menu for the Planning list.
 *
 * When the total number of choices fits within `MENU_FLAT_LIMIT`, returns one
 * group per kind directly. When there are many channels or tags, returns a
 * compact menu with one row per kind and its current value, each opening the
 * choices of that kind.
 */
export function buildQueueFilterMenu(input: {
    readonly state: QueueFilterState
    readonly catalog: QueueFilterCatalog
    readonly locale: string
    readonly say: (key: StudioMessageKey) => string
    readonly onChange: (next: QueueFilterState) => void
    readonly flatLimit?: number
}): readonly (readonly MenuItem[])[] {
    const { state, catalog, locale, say, onChange, flatLimit = MENU_FLAT_LIMIT } = input
    const kinds: FilterKind[] = []

    if (catalog.channels.length > 1 || state.channelId !== null) {
        const currentChannel =
            state.channelId === null
                ? say(studioKey('inbox_channel_all'))
                : (catalog.channels.find(item => item.id === state.channelId)?.name ??
                  say(studioKey('inbox_channel_filter')))
        kinds.push({
            id: 'channel',
            section: 'filter',
            label: say(studioKey('inbox_channel_filter')),
            currentValue: currentChannel,
            items: [
                {
                    id: 'channel:all',
                    icon: 'layers' as const,
                    label: say(studioKey('inbox_channel_all')),
                    selected: state.channelId === null,
                    onPress: () => onChange({ ...state, channelId: null }),
                },
                ...catalog.channels.map(channel => ({
                    id: `channel:${channel.id}`,
                    label: channel.name,
                    picture: channelPicture(channel),
                    selected: state.channelId === channel.id,
                    onPress: () => onChange({ ...state, channelId: channel.id }),
                })),
            ],
        })
    }

    if (catalog.tags.length > 0 || state.tagIds.length > 0) {
        const selectedNames = state.tagIds
            .map(id => catalog.tags.find(tag => tag.id === id)?.name)
            .filter((name): name is string => name !== undefined)
        const toggleTag = (tagId: string) => {
            const exists = state.tagIds.includes(tagId)
            const nextTagIds = exists
                ? state.tagIds.filter(id => id !== tagId)
                : [...state.tagIds, tagId]
            onChange({ ...state, tagIds: nextTagIds })
        }
        kinds.push({
            id: 'tags',
            section: 'filter',
            label: say(studioKey('taxonomy_tags')),
            currentValue: selectedNames.length === 0 ? '' : formatList(locale, selectedNames),
            items: catalog.tags.map(tag => ({
                id: `tag:${tag.id}`,
                label: tag.name,
                selected: state.tagIds.includes(tag.id),
                onPress: () => toggleTag(tag.id),
            })),
        })
    }

    kinds.push({
        id: 'delivery',
        section: 'filter',
        label: say(studioKey('queue_delivery_filter')),
        currentValue: state.manualOnly
            ? say(studioKey('queue_manual_delivery_mode'))
            : say(studioKey('queue_all_delivery_modes')),
        items: [
            {
                id: 'delivery:all',
                label: say(studioKey('queue_all_delivery_modes')),
                selected: !state.manualOnly,
                onPress: () => onChange({ ...state, manualOnly: false }),
            },
            {
                id: 'delivery:manual',
                label: say(studioKey('queue_manual_delivery_mode')),
                selected: state.manualOnly,
                onPress: () => onChange({ ...state, manualOnly: true }),
            },
        ],
    })

    if (catalog.campaigns !== null && (catalog.campaigns.length > 0 || state.campaignId !== null)) {
        const currentCampaign =
            state.campaignId === null
                ? say(studioKey('campaign_filter_all'))
                : (catalog.campaigns.find(item => item.id === state.campaignId)?.name ??
                  say(studioKey('campaign_filter_label')))
        kinds.push({
            id: 'campaign',
            section: 'filter',
            label: say(studioKey('campaign_filter_label')),
            currentValue: currentCampaign,
            items: [
                {
                    id: 'campaign:all',
                    label: say(studioKey('campaign_filter_all')),
                    selected: state.campaignId === null,
                    onPress: () => onChange({ ...state, campaignId: null }),
                },
                ...catalog.campaigns.map(campaign => ({
                    id: `campaign:${campaign.id}`,
                    label: campaign.name,
                    selected: state.campaignId === campaign.id,
                    onPress: () => onChange({ ...state, campaignId: campaign.id }),
                })),
            ],
        })
    }

    if (catalog.teamProject || state.assignedToMe) {
        kinds.push({
            id: 'assignee',
            section: 'filter',
            label: say(studioKey('queue_assignee_filter_label')),
            currentValue: state.assignedToMe
                ? say(studioKey('queue_assigned_to_me_label'))
                : say(studioKey('queue_assignee_everyone_label')),
            items: [
                {
                    id: 'assignee:all',
                    label: say(studioKey('queue_assignee_everyone_label')),
                    selected: !state.assignedToMe,
                    onPress: () => onChange({ ...state, assignedToMe: false }),
                },
                {
                    id: 'assignee:me',
                    label: say(studioKey('queue_assigned_to_me_label')),
                    selected: state.assignedToMe,
                    onPress: () => onChange({ ...state, assignedToMe: true }),
                },
            ],
        })
    }

    const sortOptions = queueSortOptionsForTab(state.tab)
    kinds.push({
        id: 'sort',
        section: 'display',
        label: say(studioKey('sort_label')),
        currentValue: say(SORT_LABELS[state.sort]),
        items: sortOptions.map(option => ({
            id: `sort:${option.value}`,
            label: say(option.labelKey),
            selected: state.sort === option.value,
            onPress: () => onChange({ ...state, sort: option.value }),
        })),
    })

    kinds.push({
        id: 'view',
        section: 'display',
        label: say(studioKey('queue_view_label')),
        currentValue:
            state.view === 'channels'
                ? say(studioKey('queue_view_queue'))
                : say(studioKey('queue_view_posts')),
        items: [
            {
                id: 'view:posts',
                label: say(studioKey('queue_view_posts')),
                selected: state.view === 'posts',
                onPress: () => onChange({ ...state, view: 'posts' }),
            },
            {
                id: 'view:channels',
                label: say(studioKey('queue_view_queue')),
                selected: state.view === 'channels',
                onPress: () => onChange({ ...state, view: 'channels' }),
            },
        ],
    })

    return foldFilterKinds(kinds, flatLimit)
}

/** One group per kind when they all fit, or one line per kind that opens its choices. */
export function foldFilterKinds(
    kinds: readonly FilterKind[],
    flatLimit = MENU_FLAT_LIMIT
): readonly (readonly MenuItem[])[] {
    const totalItems = kinds.reduce((sum, kind) => sum + kind.items.length, 0)
    if (totalItems <= flatLimit) {
        return kinds.map(kind => kind.items)
    }

    const filterRows: MenuItem[] = kinds
        .filter(kind => kind.section === 'filter')
        .map(kind => ({
            id: `kind:${kind.id}`,
            label: kind.label,
            ...(kind.currentValue === '' ? {} : { value: kind.currentValue }),
            items: kind.items,
        }))
    const displayRows: MenuItem[] = kinds
        .filter(kind => kind.section === 'display')
        .map(kind => ({
            id: `kind:${kind.id}`,
            label: kind.label,
            ...(kind.currentValue === '' ? {} : { value: kind.currentValue }),
            items: kind.items,
        }))
    return [filterRows, displayRows].filter(group => group.length > 0)
}
