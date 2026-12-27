import { isLatePost } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CheckReadIcon } from '@solar-icons/react/linear/check-read'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, type ReactNode } from 'react'

import { BackupAttentionRow, useFailingBackups } from '@/components/backup-attention'
import { publicationStateLabel } from '@/components/dashboard-publication-parts'
import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import { PageFrame } from '@/components/page-frame'
import { ProjectZone } from '@/components/project-zone'
import { StatusText } from '@/components/status-text'
import { api, type Channel, type PublicationSummary } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectTime } from '@/lib/date-time'
import { createDateTimeFormatter, formatDate, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { loadCalendarPublications } from '@/lib/load-calendar-publications'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { useProjectPublicationData } from '@/lib/project-resources'
import { calendarDateFromKey, toDateKey } from '@/lib/publication-calendar'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import { agendaSections, queueRowState } from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'

const DAY = 86_400_000
const SHOWN = 5

type AgendaItem = ReturnType<typeof agendaSections>[number]['items'][number]

/**
 * Where a day starts: what waits for a person, what the week looks like, and what goes out
 * next. Every line opens the thing it names; a block with nothing to say is left out.
 */
export function ProjectHome() {
    const { locale } = useLanguage()
    const { channels, project, projectRole } = useProjectDashboard()
    const { due, publications, publicationSummary } = useProjectPublicationData(project.id)
    const canEdit = projectRole === 'owner' || projectRole === 'editor'
    const { timeZone } = project

    const approvals = useQuery({
        queryKey: projectQueryKeys.publicationApprovals(project.id),
        queryFn: () => api.listPublicationApprovalRequests(project.id),
        enabled: canEdit,
        staleTime: 15_000,
    })
    const comments = useQuery({
        queryKey: ['project', project.id, 'inbox', 'home'],
        queryFn: () => api.listProjectInbox(project.id, { status: 'unreplied' }),
        staleTime: 15_000,
    })
    const channelsById = useMemo(
        () => new Map(channels.map(channel => [channel.id, channel])),
        [channels]
    )
    const { data: plan } = useSuspenseQuery({
        queryKey: [...projectQueryKeys.publicationQueues(project.id), 'home'],
        queryFn: () => loadHomePlan(project.id),
        staleTime: 30_000,
    })
    const sections = useMemo(() => {
        const dueIds = new Set(due.map(publication => publication.id))
        const byPost = (list: readonly PublicationSummary[]) =>
            agendaSections(list, 'posts', 'queue', dueIds, timeZone).flatMap(
                section => section.items
            )
        const attention = byPost([
            ...plan.troubled,
            ...plan.late.filter(publication => dueIds.has(publication.id)),
            ...publications.filter(
                publication =>
                    publication.draftReviewState === 'review_required' &&
                    publication.state !== 'failed' &&
                    publication.state !== 'ambiguous' &&
                    !dueIds.has(publication.id)
            ),
        ])
        return { dueIds, attention, next: byPost(plan.next), drafts: byPost(plan.drafts) }
    }, [due, plan, publications, timeZone])

    const title = m.overview_title()
    if (channels.length === 0 || publicationSummary.total === 0) {
        const first = channels.length === 0
        return (
            <PageFrame column="dashboard" title={title}>
                <EmptyState
                    action={
                        canEdit ? (
                            <Button
                                nativeButton={false}
                                render={
                                    first ? (
                                        <Link
                                            params={{ projectId: project.id }}
                                            search={{ add: true }}
                                            to="/dashboard/projects/$projectId/channels"
                                        />
                                    ) : (
                                        <Link
                                            params={{ projectId: project.id }}
                                            to="/dashboard/projects/$projectId/publications/new"
                                        />
                                    )
                                }>
                                <AddIcon aria-hidden="true" />
                                {first ? m.channel_add() : m.overview_new_publication()}
                            </Button>
                        ) : undefined
                    }
                    className="w-full"
                    description={first ? m.channels_empty_description() : undefined}
                    illustration="network"
                    layout="default"
                    title={first ? m.overview_setup_channels_title() : m.overview_no_publications()}
                />
            </PageFrame>
        )
    }

    const waiting = approvals.data?.requests.length ?? 0
    const unanswered = comments.data?.comments ?? []
    const { attention, dueIds, drafts, next } = sections
    const failingBackups = useFailingBackups()
    const row = { channelsById, dueIds, locale, projectId: project.id, timeZone }

    return (
        <PageFrame
            action={
                canEdit ? (
                    <Button
                        className="md:hidden"
                        nativeButton={false}
                        render={
                            <Link
                                params={{ projectId: project.id }}
                                to="/dashboard/projects/$projectId/publications/new"
                            />
                        }>
                        <AddIcon aria-hidden="true" />
                        {m.overview_new_publication()}
                    </Button>
                ) : undefined
            }
            aside={<ProjectZone timeZone={timeZone} />}
            column="dashboard"
            title={title}>
            <div className="grid gap-x-10 gap-y-9 page-lg:grid-cols-[minmax(0,1fr)_21rem]">
                <div className="grid min-w-0 content-start gap-9">
                    <Block title={m.home_attention_title()}>
                        {attention.length === 0 && waiting === 0 && failingBackups === null ? (
                            <p className="flex items-center gap-2.5 py-1 text-sm text-muted-foreground">
                                <CheckReadIcon
                                    aria-hidden="true"
                                    className="size-5 text-state-published"
                                />
                                {m.home_attention_empty()}
                            </p>
                        ) : (
                            <ul className="overflow-hidden rounded-lg bg-surface-raised py-1">
                                {failingBackups === null ? null : (
                                    <li>
                                        <BackupAttentionRow
                                            className={rowClass}
                                            state={failingBackups}
                                        />
                                    </li>
                                )}
                                {waiting > 0 ? (
                                    <li>
                                        <Link
                                            className={rowClass}
                                            params={{ projectId: project.id }}
                                            search={{
                                                filter: undefined,
                                                sort: undefined,
                                                tagIds: undefined,
                                            }}
                                            to="/dashboard/projects/$projectId/queue">
                                            <span className="min-w-0 flex-1 truncate font-medium">
                                                {m.home_approvals_label()}
                                            </span>
                                            <Count value={waiting} locale={locale} />
                                        </Link>
                                    </li>
                                ) : null}
                                {attention.slice(0, SHOWN).map(item => (
                                    <PostLine {...row} key={item.key} item={item} withState />
                                ))}
                            </ul>
                        )}
                        {attention.length > SHOWN ? (
                            <More
                                label={m.common_view_all()}
                                count={attention.length}
                                locale={locale}
                                projectId={project.id}
                                filter="attention"
                            />
                        ) : null}
                    </Block>

                    <Week
                        canEdit={canEdit}
                        channelsById={channelsById}
                        projectId={project.id}
                        timeZone={timeZone}
                    />

                    <Block title={m.home_next_title()}>
                        {next.length === 0 ? (
                            <p className="py-1 text-sm text-muted-foreground">
                                {m.home_next_empty()}
                            </p>
                        ) : (
                            <ul className="overflow-hidden rounded-lg bg-surface-raised py-1">
                                {next.slice(0, SHOWN).map(item => (
                                    <PostLine {...row} key={item.key} item={item} />
                                ))}
                            </ul>
                        )}
                        {next.length > SHOWN ? (
                            <More
                                label={m.common_view_all()}
                                count={next.length}
                                locale={locale}
                                projectId={project.id}
                                filter="scheduled"
                            />
                        ) : null}
                    </Block>
                </div>

                <div className="grid min-w-0 content-start gap-9">
                    {unanswered.length > 0 ? (
                        <Block title={m.home_comments_title()}>
                            <ul className="overflow-hidden rounded-lg bg-surface-raised py-1">
                                {unanswered.slice(0, 3).map(comment => (
                                    <li key={`${comment.publicationId}:${comment.id}`}>
                                        <Link
                                            className={cn(rowClass, 'items-start')}
                                            params={{ projectId: project.id }}
                                            search={{ status: 'unreplied' }}
                                            to="/dashboard/projects/$projectId/inbox">
                                            <Mark channel={channelsById.get(comment.channelId)} />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-xs text-muted-foreground">
                                                    {comment.authorName ?? comment.authorHandle}
                                                </span>
                                                <span className="line-clamp-2" dir="auto">
                                                    {comment.body}
                                                </span>
                                            </span>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </Block>
                    ) : null}
                    {drafts.length > 0 ? (
                        <Block title={m.queue_drafts()}>
                            <ul className="overflow-hidden rounded-lg bg-surface-raised py-1">
                                {drafts.slice(0, 4).map(item => (
                                    <PostLine {...row} key={item.key} item={item} />
                                ))}
                            </ul>
                            {drafts.length > 4 ? (
                                <More
                                    label={m.common_view_all()}
                                    count={drafts.length}
                                    locale={locale}
                                    projectId={project.id}
                                    filter="draft"
                                />
                            ) : null}
                        </Block>
                    ) : null}
                </div>
            </div>
        </PageFrame>
    )
}

/**
 * Asked for what it shows, never cut from the first page of posts: a failure or a draft can be
 * older than everything that page holds.
 */
async function loadHomePlan(projectId: string) {
    const now = Date.now()
    const read = async (query: Parameters<typeof api.listPublications>[1]) =>
        (await api.listPublications(projectId, { includeSummary: false, limit: 50, ...query }))
            .publications
    const [failed, ambiguous, late, next, drafts] = await Promise.all([
        read({ state: 'failed' }),
        read({ state: 'ambiguous' }),
        read({ state: 'scheduled', to: now, sort: 'scheduled_desc' }),
        read({ from: now, sort: 'scheduled_asc' }),
        read({ state: 'draft', sort: 'updated_desc' }),
    ])
    return {
        troubled: [...failed, ...ambiguous],
        late,
        next: next.filter(({ state }) => ['scheduled', 'planned', 'ready'].includes(state)),
        drafts,
    }
}

const rowClass =
    'flex min-h-11 min-w-0 items-center gap-3 px-4 py-2 text-sm outline-none transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

function Block({ title, children }: { readonly title: string; readonly children: ReactNode }) {
    return (
        <section aria-label={title} className="grid min-w-0 gap-3">
            <h2 className="text-sm font-semibold">{title}</h2>
            {children}
        </section>
    )
}

function Count({ value, locale }: { readonly value: number; readonly locale: string }) {
    return (
        <span className="text-xs tabular-nums text-muted-foreground">
            {formatNumber(value, locale)}
        </span>
    )
}

function More({
    label,
    count,
    locale,
    projectId,
    filter,
}: {
    readonly label: string
    readonly count: number
    readonly locale: string
    readonly projectId: string
    readonly filter: 'attention' | 'scheduled' | 'draft'
}) {
    return (
        <Link
            className="inline-flex w-fit items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            params={{ projectId }}
            search={{ filter, sort: undefined, tagIds: undefined }}
            to="/dashboard/projects/$projectId/queue">
            {label}
            <Count value={count} locale={locale} />
            <AltArrowRightIcon aria-hidden="true" className="size-3.5 rtl:rotate-180" />
        </Link>
    )
}

function Mark({ channel }: { readonly channel: Channel | undefined }) {
    return channel ? (
        <ChannelAvatar channel={channel} size="xs" className="mt-0.5 shrink-0" />
    ) : null
}

/** One post: what, where, when. */
function PostLine({
    channelsById,
    dueIds,
    item,
    locale,
    projectId,
    timeZone,
    withState = false,
}: {
    readonly channelsById: ReadonlyMap<string, Channel>
    readonly dueIds: ReadonlySet<string>
    readonly item: AgendaItem
    readonly locale: string
    readonly projectId: string
    readonly timeZone: string
    readonly withState?: boolean
}) {
    const lead = item.publications[0]
    if (lead === undefined) return null
    const state = queueRowState(item.publications, dueIds)
    const late =
        state === 'failed' &&
        item.publications.every(one => one.state !== 'failed' || isLatePost(one))
    const marks = item.publications.slice(0, 4)
    return (
        <li>
            <Link
                className={rowClass}
                params={{ projectId, postId: item.postId }}
                to="/dashboard/projects/$projectId/posts/$postId">
                <span className="flex min-w-0 flex-1 flex-col gap-1 page-sm:flex-row page-sm:items-center page-sm:gap-4">
                    <span className="min-w-0 truncate font-medium page-sm:flex-1" dir="auto">
                        {publicationIdentityLabel(lead)}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                        {marks.map(publication => {
                            const channel = channelsById.get(publication.channelId)
                            return channel ? (
                                <ChannelAvatar key={publication.id} channel={channel} size="xs" />
                            ) : null
                        })}
                    </span>
                </span>
                {withState && state !== null ? (
                    <StatusText tone={state === 'failed' && !late ? 'critical' : 'attention'}>
                        {state === 'due'
                            ? m.home_due_label()
                            : state === 'review_required'
                              ? m.home_review_label()
                              : late
                                ? m.post_late_label()
                                : publicationStateLabel(state)}
                    </StatusText>
                ) : item.time === null ? null : (
                    <time
                        className="min-w-24 shrink-0 text-end text-xs tabular-nums text-muted-foreground"
                        dateTime={new Date(item.time).toISOString()}>
                        {whenLabel(item.time, timeZone, locale)}
                    </time>
                )}
            </Link>
        </li>
    )
}

/** Within a week the day says more than the date. */
function whenLabel(time: number, timeZone: string, locale: string) {
    const away = time - Date.now()
    if (toDateKey(new Date(time), timeZone) === toDateKey(new Date(), timeZone))
        return formatProjectTime(time, timeZone, locale, { viewerTimeZone: timeZone })
    if (away > 0 && away < 6 * DAY)
        return formatProjectTime(time, timeZone, locale, {
            weekday: true,
            viewerTimeZone: timeZone,
        })
    return formatDate(time, timeZone, locale)
}

/** The next seven days at a glance: a busy day shows its channels, an empty one invites. */
function Week({
    canEdit,
    channelsById,
    projectId,
    timeZone,
}: {
    readonly canEdit: boolean
    readonly channelsById: ReadonlyMap<string, Channel>
    readonly projectId: string
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const today = toDateKey(new Date(), timeZone)
    const days = useMemo(() => {
        const [year, month, day] = today.split('-').map(Number) as [number, number, number]
        return Array.from({ length: 7 }, (_, index) =>
            new Date(Date.UTC(year, month - 1, day + index)).toISOString().slice(0, 10)
        )
    }, [today])
    const from = calendarDateFromKey(days[0], timeZone)?.getTime() ?? 0
    const range = { from: from - DAY, to: from + 8 * DAY }
    const week = useQuery({
        queryKey: [
            ...projectQueryKeys.calendarPublications(projectId),
            range.from,
            range.to,
            'home',
        ],
        queryFn: () => loadCalendarPublications(projectId, range),
        staleTime: Number.POSITIVE_INFINITY,
    })
    const byDay = useMemo(() => {
        const posts = new Map<string, Map<string, PublicationSummary[]>>()
        for (const publication of week.data ?? []) {
            const at = publication.publishedAt ?? publication.scheduledAt
            if (at === null || publication.state === 'cancelled') continue
            const key = toDateKey(new Date(Number(at)), timeZone)
            const day = posts.get(key) ?? new Map<string, PublicationSummary[]>()
            day.set(publication.postId, [...(day.get(publication.postId) ?? []), publication])
            posts.set(key, day)
        }
        return posts
    }, [week.data, timeZone])
    const weekday = createDateTimeFormatter(locale, { weekday: 'short', timeZone: 'UTC' })
    const number = createDateTimeFormatter(locale, { day: 'numeric', timeZone: 'UTC' })
    const full = createDateTimeFormatter(locale, { dateStyle: 'full', timeZone: 'UTC' })

    return (
        <Block title={m.home_week_title()}>
            <ol className="grid grid-cols-7 gap-1.5 page-sm:gap-2" data-home-week="true">
                {days.map(day => {
                    const date = new Date(`${day}T00:00:00Z`)
                    const posts = byDay.get(day)
                    const count = posts?.size ?? 0
                    const marks = [
                        ...new Set([...(posts?.values() ?? [])].flat().map(item => item.channelId)),
                    ]
                    const className = cn(
                        'group flex h-24 flex-col items-center gap-1 rounded-lg bg-surface-raised px-1 py-2.5 text-center outline-none transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring',
                        count > 0
                            ? 'bg-(--day-planned) hover:bg-(--day-planned-hover)'
                            : 'bg-surface-inset/60'
                    )
                    const opensDay = count > 0 || !canEdit
                    const label = [
                        full.format(date),
                        m.home_day_posts({ count: formatNumber(count, locale) }),
                        ...(opensDay ? [] : [m.nav_new_publication()]),
                    ].join(', ')
                    const face = (
                        <>
                            {/* Said in full to a screen reader, shown as a small calendar. */}
                            <span className="sr-only">{label}</span>
                            <span aria-hidden="true" className="text-xs text-muted-foreground">
                                {weekday.format(date)}
                            </span>
                            <span
                                aria-hidden="true"
                                className={cn(
                                    'text-lg leading-7 font-semibold tabular-nums',
                                    day === today && 'text-primary',
                                    count === 0 && day !== today && 'text-muted-foreground'
                                )}>
                                {number.format(date)}
                            </span>
                            <span
                                aria-hidden="true"
                                className="flex h-5 items-center justify-center">
                                {count > 0 ? (
                                    <>
                                        <span className="flex gap-0.5 max-page-sm:hidden">
                                            {marks.slice(0, 3).map(id => {
                                                const channel = channelsById.get(id)
                                                return channel ? (
                                                    <ChannelAvatar
                                                        key={id}
                                                        channel={channel}
                                                        size="xs"
                                                    />
                                                ) : null
                                            })}
                                        </span>
                                        <span className="ms-1.5 text-xs tabular-nums text-muted-foreground max-page-sm:ms-0">
                                            {formatNumber(count, locale)}
                                        </span>
                                    </>
                                ) : canEdit ? (
                                    <AddIcon
                                        aria-hidden="true"
                                        className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                                    />
                                ) : null}
                            </span>
                        </>
                    )
                    return (
                        <li key={day}>
                            {opensDay ? (
                                <Link
                                    className={className}
                                    params={{ projectId }}
                                    search={{ date: day, view: 'day' }}
                                    to="/dashboard/projects/$projectId/calendar">
                                    {face}
                                </Link>
                            ) : (
                                <Link
                                    className={className}
                                    params={{ projectId }}
                                    search={{ date: day }}
                                    to="/dashboard/projects/$projectId/publications/new">
                                    {face}
                                </Link>
                            )}
                        </li>
                    )
                })}
            </ol>
        </Block>
    )
}
