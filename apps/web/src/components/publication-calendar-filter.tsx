import type { FilterGroup } from '@/components/filter-controls'
import { ChannelAvatar } from '@/components/identity-visuals'
import type { Channel, PublicationSummary } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export function calendarFilterState(publication: PublicationSummary, due: ReadonlySet<string>) {
    if (due.has(publication.id) || publication.state === 'ambiguous') return 'attention'
    return publication.state
}

/** The calendar's filter conditions, offered through the shared Filter menu. */
export function calendarFilterGroups({
    channels,
    states,
    channelIds,
    selectedStates,
    assignedToMe,
    teamProject,
    onChange,
}: {
    readonly channels: readonly Channel[]
    readonly states: readonly string[]
    readonly channelIds: readonly string[]
    readonly selectedStates: readonly string[]
    readonly assignedToMe: boolean
    /** Solo projects get no Assigned-to-me filter: it is team machinery. */
    readonly teamProject: boolean
    readonly onChange: (channels: string[], states: string[], assignedToMe: boolean) => void
}): FilterGroup[] {
    const labels: Record<string, string> = {
        draft: m.publication_state_draft(),
        scheduled: m.queue_scheduled(),
        planned: m.queue_planned_tab(),
        published: m.publication_state_published(),
        failed: m.publication_state_failed(),
        attention: m.publication_needs_attention(),
    }
    return [
        {
            id: 'channels',
            label: m.calendar_filter_channels(),
            multiple: true,
            onChange: next => onChange(next, [...selectedStates], assignedToMe),
            options: channels.map(channel => ({
                label: channel.name,
                media: <ChannelAvatar channel={channel} size="xs" />,
                value: channel.id,
            })),
            selected: channelIds,
        },
        {
            id: 'states',
            label: m.calendar_filter_states(),
            multiple: true,
            onChange: next => onChange([...channelIds], next, assignedToMe),
            options: Object.entries(labels)
                .filter(([state]) => states.includes(state) || selectedStates.includes(state))
                .map(([state, label]) => ({ label, value: state })),
            selected: selectedStates,
        },
        ...(teamProject
            ? [
                  {
                      anyValue: 'all',
                      id: 'assignee',
                      label: m.queue_assignee_filter_label(),
                      onChange: (values: string[]) =>
                          onChange([...channelIds], [...selectedStates], values[0] === 'me'),
                      options: [
                          { label: m.queue_assignee_everyone_label(), value: 'all' },
                          { label: m.queue_assigned_to_me_label(), value: 'me' },
                      ],
                      selected: [assignedToMe ? 'me' : 'all'],
                  },
              ]
            : []),
    ]
}
