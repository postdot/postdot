import { channelPicture, type MenuItem } from '../components/primitives/menu-types'
import { formatList } from './list-format'
import { needsAttention, type QueuePublication } from './queue'
import { foldFilterKinds, type FilterKind, type QueueFilterCatalog } from './queue-filters'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** What the week and the month are narrowed to, kept while the app is open as the List's are. */
export interface CalendarFilters {
    readonly channelIds: readonly string[]
    readonly states: readonly CalendarState[]
    readonly assignedToMe: boolean
    readonly campaignId: string | null
}

export type CalendarState = 'draft' | 'scheduled' | 'planned' | 'published' | 'failed' | 'attention'

export const NO_CALENDAR_FILTERS: CalendarFilters = {
    channelIds: [],
    states: [],
    assignedToMe: false,
    campaignId: null,
}

const kept = new Map<string, CalendarFilters>()

export const readCalendarFilters = (projectId: string | null): CalendarFilters =>
    (projectId === null ? undefined : kept.get(projectId)) ?? NO_CALENDAR_FILTERS

export function writeCalendarFilters(projectId: string | null, filters: CalendarFilters): void {
    if (projectId !== null) kept.set(projectId, filters)
}

const stateWords: Readonly<Record<CalendarState, StudioMessageKey>> = {
    draft: studioKey('publication_state_draft'),
    scheduled: studioKey('queue_scheduled'),
    planned: studioKey('queue_planned_tab'),
    published: studioKey('publication_state_published'),
    failed: studioKey('publication_state_failed'),
    attention: studioKey('publication_needs_attention'),
}
const STATES = Object.keys(stateWords) as CalendarState[]

/** A post by hand whose time has come, or one nobody could confirm, waits for a person. */
export function calendarState(item: QueuePublication, now: number): string {
    const due = item.state === 'scheduled' && needsAttention(item, now)
    return due || item.state === 'ambiguous' ? 'attention' : item.state
}

export function applyCalendarFilters(
    items: readonly QueuePublication[],
    { channelIds, states, assignedToMe }: CalendarFilters,
    /** Null while it is not known who is looking: nothing is hidden by mistake. */
    me: string | null,
    now: number
): readonly QueuePublication[] {
    const wanted: readonly string[] = states
    return items.filter(
        item =>
            // What was canceled leaves the plan, as in Studio; the List keeps it under its own tab.
            item.state !== 'cancelled' &&
            (channelIds.length === 0 || channelIds.includes(item.channelId)) &&
            (wanted.length === 0 || wanted.includes(calendarState(item, now))) &&
            (!assignedToMe || me === null || item.assigneeUserId === me)
    )
}

type Say = (key: StudioMessageKey) => string

/** The filters in words, or null when there is none. */
export function calendarFilterSummary(
    filters: CalendarFilters,
    { channels, campaigns }: QueueFilterCatalog,
    locale: string,
    say: Say
): string | null {
    const named = [
        ...channels.filter(({ id }) => filters.channelIds.includes(id)).map(({ name }) => name),
        ...filters.states.map(state => say(stateWords[state])),
        ...(filters.assignedToMe ? [say(studioKey('queue_assigned_to_me_label'))] : []),
        ...(filters.campaignId === null
            ? []
            : [
                  campaigns?.find(({ id }) => id === filters.campaignId)?.name ??
                      say(studioKey('campaign_filter_label')),
              ]),
    ]
    return named.length === 0 ? null : formatList(locale, named)
}

const toggled = <T>(values: readonly T[], value: T): readonly T[] =>
    values.includes(value) ? values.filter(one => one !== value) : [...values, value]

/** The same menu as the List has, with what a calendar can be narrowed by. */
export function calendarFilterMenu({
    filters,
    present,
    catalog: { channels, campaigns, teamProject },
    locale,
    say,
    onChange,
}: {
    readonly filters: CalendarFilters
    /** The states of what is in view: the others would leave nothing. */
    readonly present: ReadonlySet<string>
    readonly catalog: QueueFilterCatalog
    readonly locale: string
    readonly say: Say
    readonly onChange: (next: CalendarFilters) => void
}): readonly (readonly MenuItem[])[] {
    const kind = (
        id: string,
        label: StudioMessageKey,
        chosen: readonly string[],
        items: readonly MenuItem[]
    ): FilterKind => ({
        id,
        section: 'filter',
        label: say(label),
        currentValue: formatList(locale, chosen),
        items,
    })
    const states = STATES.filter(state => present.has(state) || filters.states.includes(state))
    const campaign = campaigns?.find(({ id }) => id === filters.campaignId)
    return foldFilterKinds([
        ...(channels.length > 1
            ? [
                  kind(
                      'channels',
                      studioKey('calendar_filter_channels'),
                      channels
                          .filter(({ id }) => filters.channelIds.includes(id))
                          .map(({ name }) => name),
                      channels.map(channel => ({
                          id: `channel:${channel.id}`,
                          label: channel.name,
                          picture: channelPicture(channel),
                          selected: filters.channelIds.includes(channel.id),
                          onPress: () =>
                              onChange({
                                  ...filters,
                                  channelIds: toggled(filters.channelIds, channel.id),
                              }),
                      }))
                  ),
              ]
            : []),
        ...(states.length === 0
            ? []
            : [
                  kind(
                      'states',
                      studioKey('calendar_filter_states'),
                      filters.states.map(state => say(stateWords[state])),
                      states.map(state => ({
                          id: `state:${state}`,
                          label: say(stateWords[state]),
                          selected: filters.states.includes(state),
                          onPress: () =>
                              onChange({ ...filters, states: toggled(filters.states, state) }),
                      }))
                  ),
              ]),
        ...(teamProject || filters.assignedToMe
            ? [
                  kind(
                      'assignee',
                      studioKey('queue_assignee_filter_label'),
                      [
                          say(
                              filters.assignedToMe
                                  ? studioKey('queue_assigned_to_me_label')
                                  : studioKey('queue_assignee_everyone_label')
                          ),
                      ],
                      [false, true].map(mine => ({
                          id: mine ? 'assignee:me' : 'assignee:all',
                          label: say(
                              mine
                                  ? studioKey('queue_assigned_to_me_label')
                                  : studioKey('queue_assignee_everyone_label')
                          ),
                          selected: filters.assignedToMe === mine,
                          onPress: () => onChange({ ...filters, assignedToMe: mine }),
                      }))
                  ),
              ]
            : []),
        ...(campaigns !== null && campaigns.length > 0
            ? [
                  kind(
                      'campaign',
                      studioKey('campaign_filter_label'),
                      [campaign?.name ?? say(studioKey('campaign_filter_all'))],
                      [{ id: null, name: say(studioKey('campaign_filter_all')) }, ...campaigns].map(
                          ({ id, name }) => ({
                              id: `campaign:${id ?? 'all'}`,
                              label: name,
                              selected: filters.campaignId === id,
                              onPress: () => onChange({ ...filters, campaignId: id }),
                          })
                      )
                  ),
              ]
            : []),
    ])
}
