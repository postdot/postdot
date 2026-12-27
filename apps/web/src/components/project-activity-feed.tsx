import { Button } from '@postdot/ui/components/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'

import { actedByLabel } from '@/components/agent-autonomy-choice'
import {
    activityErrorText,
    publicationActivityEntry,
} from '@/components/publication-activity-timeline'
import { QueryErrorState } from '@/components/query-error-state'
import { groupActivity, mergeActivityLines, type ActivityGroup } from '@/lib/activity-groups'
import { api } from '@/lib/api'
import { formatProjectTime } from '@/lib/date-time'
import { createDateTimeFormatter, formatList } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The project activity feed: audit history named for people (who moved what,
 * who edited which text), filterable by person and kind. Naming reuses the
 * per-post history sentences, with the actor named first and the post
 * linked; the server resolves actor, post and channel names.
 */

const kinds = [
    { value: 'post', label: () => m.activity_kind_post_label() },
    { value: 'publication', label: () => m.activity_kind_publication_label() },
    { value: 'comment', label: () => m.activity_kind_comment_label() },
    { value: 'approval', label: () => m.activity_kind_approval_label() },
    { value: 'channel', label: () => m.activity_kind_channel_label() },
] as const

type ActivityKind = (typeof kinds)[number]['value']

export function ProjectActivityFeed({
    projectId,
    timeZone,
}: {
    readonly projectId: string
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const [person, setPerson] = useState('everyone')
    const [kind, setKind] = useState<'all' | ActivityKind>('all')

    const membersQuery = useQuery({
        queryKey: ['project-activity-members', projectId],
        queryFn: () => api.listProjectMembers(projectId),
    })
    const activityQuery = useInfiniteQuery({
        queryKey: ['project-activity', projectId, person, kind],
        queryFn: ({ pageParam }) =>
            api.listProjectActivity(projectId, {
                personUserId: person === 'everyone' ? undefined : person,
                kind: kind === 'all' ? undefined : kind,
                limit: 100,
                cursor: pageParam,
            }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: page => page.nextCursor ?? undefined,
    })

    const days = useMemo(
        () =>
            groupActivity(activityQuery.data?.pages.flatMap(page => page.entries) ?? [], timeZone),
        [activityQuery.data, timeZone]
    )
    const dayLabel = createDateTimeFormatter(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
    })

    return (
        <div>
            <div className="flex flex-wrap items-center gap-2">
                <Select
                    value={person}
                    onValueChange={value => {
                        if (value !== null) setPerson(value)
                    }}>
                    <SelectTrigger
                        aria-label={m.activity_feed_filter_person_label()}
                        className="w-48">
                        <SelectValue>
                            {(value: string | null) =>
                                value === null || value === 'everyone'
                                    ? m.activity_feed_everyone_label()
                                    : ((membersQuery.data?.members ?? []).find(
                                          member => member.userId === value
                                      )?.name ?? value)
                            }
                        </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="everyone">{m.activity_feed_everyone_label()}</SelectItem>
                        {(membersQuery.data?.members ?? []).map(member => (
                            <SelectItem key={member.userId} value={member.userId}>
                                <span dir="auto">{member.name}</span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Select
                    value={kind}
                    onValueChange={value => {
                        if (value !== null) setKind(value as 'all' | ActivityKind)
                    }}>
                    <SelectTrigger
                        aria-label={m.activity_feed_filter_kind_label()}
                        className="w-48">
                        <SelectValue>
                            {(value: string | null) =>
                                value === null || value === 'all'
                                    ? m.activity_feed_all_kinds_label()
                                    : (kinds.find(option => option.value === value)?.label() ??
                                      value)
                            }
                        </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">{m.activity_feed_all_kinds_label()}</SelectItem>
                        {kinds.map(option => (
                            <SelectItem key={option.value} value={option.value}>
                                {option.label()}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>

            {activityQuery.isPending ? (
                <p role="status" className="mt-6 text-sm text-muted-foreground">
                    {m.common_loading()}
                </p>
            ) : activityQuery.isError && days.length === 0 ? (
                <QueryErrorState className="mt-6" onRetry={() => void activityQuery.refetch()} />
            ) : days.length === 0 ? (
                <p className="mt-6 text-sm text-muted-foreground">{m.activity_feed_empty()}</p>
            ) : (
                <div className="mt-8 grid gap-8">
                    {days.map(({ day, groups }) => (
                        <section key={day} aria-labelledby={`activity-${day}`}>
                            <h2 id={`activity-${day}`} className="mb-2 text-sm font-semibold">
                                {dayLabel.format(new Date(`${day}T00:00:00Z`))}
                            </h2>
                            <ol className="overflow-hidden rounded-lg bg-surface-raised py-1.5">
                                {groups.map(group => (
                                    <ActivityFeedGroup
                                        key={group.id}
                                        group={group}
                                        projectId={projectId}
                                        timeZone={timeZone}
                                        locale={locale}
                                    />
                                ))}
                            </ol>
                        </section>
                    ))}
                    {activityQuery.hasNextPage ? (
                        <Button
                            aria-busy={activityQuery.isFetchingNextPage}
                            className="justify-self-center"
                            disabled={activityQuery.isFetchingNextPage}
                            onClick={() => void activityQuery.fetchNextPage()}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.queue_load_more()}
                        </Button>
                    ) : null}
                </div>
            )}
        </div>
    )
}

/** Who worked on what, then each step once with the channels it touched. */
function ActivityFeedGroup({
    group,
    projectId,
    timeZone,
    locale,
}: {
    readonly group: ActivityGroup
    readonly projectId: string
    readonly timeZone: string
    readonly locale: string
}) {
    const lead = group.entries[0]!
    const lines = mergeActivityLines(
        // Oldest first inside a group: the steps read in the order they were done.
        [...group.entries].reverse().map(entry => {
            const { title, details } = publicationActivityEntry(
                {
                    id: entry.id,
                    projectId,
                    actorId: entry.actorId,
                    action: entry.action,
                    entityType: entry.entityType,
                    entityId: entry.entityId,
                    metadataJson: JSON.stringify({ ...entry.metadata, channelName: undefined }),
                    createdAt: entry.createdAt,
                    // The group already says who.
                    actorName: null,
                    via: null,
                },
                { timeZone, locale }
            )
            const error = activityErrorText(entry.metadata)
            return {
                text: title,
                details: error === null ? details : [...details, error],
                channel: entry.channelName,
            }
        })
    )
    return (
        <li className="flex min-w-0 gap-4 px-4 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
                <p className="min-w-0">
                    {lead.postId !== null && lead.postTitle !== null ? (
                        <>
                            <Link
                                to="/dashboard/projects/$projectId/posts/$postId"
                                params={{ projectId, postId: lead.postId }}
                                className="rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                                <span dir="auto">{lead.postTitle}</span>
                            </Link>{' '}
                        </>
                    ) : null}
                    <span className="text-muted-foreground" dir="auto">
                        {actedByLabel(lead.actorName, lead.via)}
                    </span>
                </p>
                <ul className="mt-0.5 grid gap-0.5 text-muted-foreground">
                    {lines.map(line => (
                        <li key={JSON.stringify([line.text, line.details])}>
                            <span className="text-foreground">{line.text}</span>
                            {line.channels.length > 0 ? (
                                <span className="ms-2">
                                    {formatList(line.channels, locale, 'unit')}
                                </span>
                            ) : null}
                            {line.details.length > 0 ? (
                                <span className="block w-fit text-xs" dir="auto">
                                    {line.details.join(', ')}
                                </span>
                            ) : null}
                        </li>
                    ))}
                </ul>
            </div>
            <time
                className="shrink-0 text-xs leading-5 tabular-nums text-muted-foreground"
                dateTime={new Date(lead.createdAt).toISOString()}>
                {formatProjectTime(lead.createdAt, timeZone, locale, { viewerTimeZone: timeZone })}
            </time>
        </li>
    )
}
