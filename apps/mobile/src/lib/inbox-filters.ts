import { channelPicture, type MenuItem } from '../components/primitives/menu-types'
import type { ListProjectInboxOptions } from './api'
import type { InboxStatusFilter } from './inbox'
import { MENU_FLAT_LIMIT, type NamedOption } from './queue-filters'
import { studioKey, type StudioMessageKey } from './studio-messages'
import type { InboxTriageCategory, InboxTriagePriority } from './writing-help'

/**
 * Pure inbox filter, search and triage shaping: in-memory per-project state
 * (kept while the app is open, never on disk), server query parameters, the
 * native channel menu, and triage label keys.
 */

export interface InboxFilterState {
    readonly status: InboxStatusFilter
    readonly channelId: string | null
    readonly search: string
}

export const DEFAULT_INBOX_FILTERS: InboxFilterState = {
    status: 'all',
    channelId: null,
    search: '',
}

const sessionInboxFilters = new Map<string, InboxFilterState>()

export function readInboxFilters(projectId: string | null): InboxFilterState {
    if (projectId === null) return DEFAULT_INBOX_FILTERS
    return sessionInboxFilters.get(projectId) ?? DEFAULT_INBOX_FILTERS
}

export function writeInboxFilters(projectId: string | null, state: InboxFilterState): void {
    if (projectId === null) return
    sessionInboxFilters.set(projectId, state)
}

export function resetInboxFiltersStore(): void {
    sessionInboxFilters.clear()
}

/** Parameters sent to `GET /api/projects/:projectId/inbox`. */
export function inboxServerParams(
    state: Pick<InboxFilterState, 'status' | 'channelId'>,
    searchTerm: string
): Pick<ListProjectInboxOptions, 'status' | 'channelId' | 'q'> {
    const trimmed = searchTerm.trim()
    return {
        ...(state.status === 'all' ? {} : { status: state.status }),
        ...(state.channelId === null ? {} : { channelId: state.channelId }),
        ...(trimmed.length === 0 ? {} : { q: trimmed }),
    }
}

export function hasInboxFilters(
    state: Pick<InboxFilterState, 'status' | 'channelId'>,
    searchTerm: string
): boolean {
    return state.status !== 'all' || state.channelId !== null || searchTerm.trim().length > 0
}

/** Quiet summary line under the inbox tabs when a channel filter is active. */
export function inboxChannelSummary(
    channelId: string | null,
    channels: readonly NamedOption[],
    say: (key: StudioMessageKey) => string
): string | null {
    if (channelId === null) return null
    return (
        channels.find(channel => channel.id === channelId)?.name ??
        say(studioKey('inbox_channel_filter'))
    )
}

/**
 * Builds the native channel filter menu for Inbox. Folds into a single
 * submenu entry when a project has many channels, matching Queue's rule.
 */
export function buildInboxChannelMenu(input: {
    readonly channelId: string | null
    readonly channels: readonly NamedOption[]
    readonly say: (key: StudioMessageKey) => string
    readonly onChange: (channelId: string | null) => void
    readonly flatLimit?: number
}): readonly (readonly MenuItem[])[] {
    const { channelId, channels, say, onChange, flatLimit = MENU_FLAT_LIMIT } = input
    if (channels.length <= 1 && channelId === null) return []
    const items: MenuItem[] = [
        {
            id: 'channel:all',
            icon: 'layers' as const,
            label: say(studioKey('inbox_channel_all')),
            selected: channelId === null,
            onPress: () => onChange(null),
        },
        ...channels.map(channel => ({
            id: `channel:${channel.id}`,
            label: channel.name,
            picture: channelPicture(channel),
            selected: channelId === channel.id,
            onPress: () => onChange(channel.id),
        })),
    ]
    if (items.length <= flatLimit) return [items]
    const current =
        channelId === null
            ? say(studioKey('inbox_channel_all'))
            : (channels.find(channel => channel.id === channelId)?.name ??
              say(studioKey('inbox_channel_filter')))
    return [
        [
            {
                id: 'kind:channel',
                label: say(studioKey('inbox_channel_filter')),
                value: current,
                items,
            },
        ],
    ]
}

const TRIAGE_CATEGORY_KEYS: Record<InboxTriageCategory, StudioMessageKey> = {
    question: studioKey('inbox_assist_category_question_label'),
    praise: studioKey('inbox_assist_category_praise_label'),
    feedback: studioKey('inbox_assist_category_feedback_label'),
    issue: studioKey('inbox_assist_category_issue_label'),
    spam: studioKey('inbox_assist_category_spam_label'),
}

const TRIAGE_PRIORITY_KEYS: Record<InboxTriagePriority, StudioMessageKey> = {
    high: studioKey('inbox_assist_priority_high_label'),
    normal: studioKey('inbox_assist_priority_normal_label'),
    low: studioKey('inbox_assist_priority_low_label'),
}

export function triageCategoryKey(category: InboxTriageCategory): StudioMessageKey {
    return TRIAGE_CATEGORY_KEYS[category]
}

export function triagePriorityKey(priority: InboxTriagePriority): StudioMessageKey {
    return TRIAGE_PRIORITY_KEYS[priority]
}
