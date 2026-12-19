import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { publicationActivityEntry } from '@/components/publication-activity-timeline'
import { api, type AuditEvent, type ProjectActivityEntry } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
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
    const activityQuery = useQuery({
        queryKey: ['project-activity', projectId, person, kind],
        queryFn: () =>
            api.listProjectActivity(projectId, {
                personUserId: person === 'everyone' ? undefined : person,
                kind: kind === 'all' ? undefined : kind,
                limit: 100,
            }),
    })

    const entries = activityQuery.data?.entries ?? []

    return (
        <div>
            <div className="flex flex-wrap items-end gap-3">
                <label className="text-sm">
                    <span className="mb-1 block font-medium">
                        {m.activity_feed_filter_person_label()}
                    </span>
                    <Select
                        value={person}
                        onValueChange={value => {
                            if (value !== null) setPerson(value)
                        }}>
                        <SelectTrigger className="w-52">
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
                            <SelectItem value="everyone">
                                {m.activity_feed_everyone_label()}
                            </SelectItem>
                            {(membersQuery.data?.members ?? []).map(member => (
                                <SelectItem key={member.userId} value={member.userId}>
                                    <span dir="auto">{member.name}</span>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </label>
                <label className="text-sm">
                    <span className="mb-1 block font-medium">
                        {m.activity_feed_filter_kind_label()}
                    </span>
                    <Select
                        value={kind}
                        onValueChange={value => {
                            if (value !== null) setKind(value as 'all' | ActivityKind)
                        }}>
                        <SelectTrigger className="w-52">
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
                </label>
            </div>

            {activityQuery.isPending ? (
                <p role="status" className="mt-6 text-sm text-muted-foreground">
                    {m.common_loading()}
                </p>
            ) : entries.length === 0 ? (
                <p className="mt-6 text-sm text-muted-foreground">{m.activity_feed_empty()}</p>
            ) : (
                <ol className="mt-6 space-y-4">
                    {entries.map(entry => (
                        <ActivityFeedEntry
                            key={entry.id}
                            entry={entry}
                            projectId={projectId}
                            timeZone={timeZone}
                            locale={locale}
                        />
                    ))}
                </ol>
            )}
        </div>
    )
}

function ActivityFeedEntry({
    entry,
    projectId,
    timeZone,
    locale,
}: {
    readonly entry: ProjectActivityEntry
    readonly projectId: string
    readonly timeZone: string
    readonly locale: string
}) {
    const event: AuditEvent = {
        id: entry.id,
        projectId,
        actorId: entry.actorId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        metadataJson: JSON.stringify(entry.metadata),
        createdAt: entry.createdAt,
    }
    const text = publicationActivityEntry(event, {
        channelName: entry.channelName,
        timeZone,
        locale,
    })
    return (
        <li className="flex min-w-0 gap-3">
            <div className="min-w-0 flex-1">
                <p className="text-sm">
                    <span className="font-semibold" dir="auto">
                        {entry.actorName}
                    </span>{' '}
                    <span>{text.title}</span>
                    {entry.postId !== null && entry.postTitle !== null ? (
                        <>
                            {' '}
                            <Link
                                to="/dashboard/projects/$projectId/posts/$postId"
                                params={{ projectId, postId: entry.postId }}
                                className="font-medium underline underline-offset-2">
                                <span dir="auto">{entry.postTitle}</span>
                            </Link>
                        </>
                    ) : null}
                </p>
                {text.details.length > 0 ? (
                    <p className="mt-0.5 text-xs text-muted-foreground" dir="auto">
                        {text.details.join(' ')}
                    </p>
                ) : null}
            </div>
            <time
                className="shrink-0 text-xs text-muted-foreground"
                dateTime={new Date(entry.createdAt).toISOString()}>
                {formatProjectDateTime(entry.createdAt, timeZone, locale)}
            </time>
        </li>
    )
}
