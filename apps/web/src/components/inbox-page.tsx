import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { ChatDotsIcon } from '@solar-icons/react/linear/chat-dots'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import { PageFrame } from '@/components/page-frame'
import { QueryErrorState } from '@/components/query-error-state'
import { api, ApiError, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatDateTime, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type InboxStatus = 'all' | 'unreplied'

type InboxComment = Awaited<ReturnType<typeof api.listProjectInbox>>['comments'][number]

/**
 * A comment URI is unique on its platform, not across channels: two channels can
 * carry the same id, so every per-comment interaction keys on both.
 */
function inboxCommentKey(comment: InboxComment) {
    return `${comment.publicationId}:${comment.id}`
}

/**
 * Filters appear only when there is something to filter (ADR-103 §2). A project
 * with no comments at all gets one quiet empty state: no toolbar, no refresh.
 * The toolbar appears once comments exist, on error it gives way to the retry
 * state, and it stays whenever a filter is active so the view can be cleared.
 */
export function shouldShowInboxToolbar(input: {
    readonly filtered: boolean
    readonly isError: boolean
    readonly isPending: boolean
    readonly total: number
}): boolean {
    if (input.isPending || input.isError) return false
    return input.total > 0 || input.filtered
}

/**
 * Every comment of a project in one list (ADR-103): the operator reads what
 * arrived on each channel and answers inline, without opening publications one
 * by one. Filters live in the route search so a link keeps its view.
 */
export function InboxPage({
    channelId,
    status = 'all',
}: {
    readonly channelId?: string
    readonly status?: InboxStatus
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/inbox' })
    const { channels, project, projectRole } = useProjectDashboard()
    const [search, setSearch] = useState('')
    const [searchTerm, setSearchTerm] = useState('')
    // Status and channel live in the address bar, so refresh, sharing and the
    // browser's back button all land on the same view.
    const changeFilters = (next: { status?: InboxStatus; channelId?: string }) => {
        void navigate({
            search: previous => ({
                ...previous,
                ...(next.status === undefined
                    ? {}
                    : { status: next.status === 'all' ? undefined : next.status }),
                ...(next.channelId === undefined ? {} : { channelId: next.channelId || undefined }),
            }),
            replace: true,
        })
    }
    const canReply = projectRole === 'owner' || projectRole === 'editor'
    // Typing must not refetch on every keystroke; the list settles once.
    useEffect(() => {
        const timer = setTimeout(() => setSearchTerm(search.trim()), 250)
        return () => clearTimeout(timer)
    }, [search])
    const key = ['project', project.id, 'inbox'] as const
    const inbox = useInfiniteQuery({
        queryKey: [...key, status, channelId ?? null, searchTerm] as const,
        queryFn: ({ pageParam }) =>
            api.listProjectInbox(project.id, {
                ...(channelId === undefined ? {} : { channelId }),
                ...(status === 'all' ? {} : { status }),
                ...(searchTerm.length === 0 ? {} : { q: searchTerm }),
                offset: pageParam,
            }),
        initialPageParam: 0,
        getNextPageParam: page => page.nextOffset ?? undefined,
        staleTime: 15_000,
    })
    const comments = inbox.data?.pages.flatMap(page => page.comments) ?? []
    const filtered = channelId !== undefined || status !== 'all' || searchTerm.length > 0
    const replies = useReplyComposer(
        project.id,
        () => void queryClient.invalidateQueries({ queryKey: key })
    )
    // Counts cover the whole filter, so every page reports the same header numbers.
    const total = inbox.data?.pages[0]?.total ?? 0
    const unreplied = inbox.data?.pages[0]?.unrepliedCount ?? 0
    const channelItems = {
        all: m.inbox_channel_all(),
        ...Object.fromEntries(channels.map(channel => [channel.id, channel.name])),
    }
    const showToolbar = shouldShowInboxToolbar({
        filtered,
        isError: inbox.isError,
        isPending: inbox.isPending,
        total,
    })

    return (
        <PageFrame
            column="management"
            action={
                showToolbar ? (
                    <Button
                        aria-busy={inbox.isFetching}
                        disabled={inbox.isFetching}
                        onClick={() => void inbox.refetch()}
                        type="button"
                        variant="outline">
                        <RefreshIcon aria-hidden="true" />
                        {m.inbox_refresh()}
                    </Button>
                ) : undefined
            }
            title={m.inbox_title()}>
            {showToolbar ? (
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                    <Tabs
                        aria-label={m.inbox_filter_aria()}
                        className="shrink-0"
                        value={status}
                        onValueChange={value => {
                            if (value !== 'all' && value !== 'unreplied') return
                            changeFilters({ status: value })
                        }}>
                        <TabsList className="w-auto flex-nowrap gap-x-4" variant="line">
                            <TabsTrigger value="all">
                                {m.inbox_filter_all()}{' '}
                                <span className="text-xs font-normal tabular-nums text-muted-foreground">
                                    {formatNumber(total, locale)}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="unreplied">
                                {m.inbox_unreplied_tab()}{' '}
                                <span className="text-xs font-normal tabular-nums text-muted-foreground">
                                    {formatNumber(unreplied, locale)}
                                </span>
                            </TabsTrigger>
                        </TabsList>
                    </Tabs>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
                        <Select
                            items={channelItems}
                            value={channelId ?? 'all'}
                            onValueChange={value =>
                                changeFilters({
                                    channelId: value === null || value === 'all' ? '' : value,
                                })
                            }>
                            <SelectTrigger aria-label={m.inbox_channel_filter()}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="start">
                                <SelectItem value="all">{m.inbox_channel_all()}</SelectItem>
                                {channels.map(channel => (
                                    <SelectItem key={channel.id} value={channel.id}>
                                        {channel.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Input
                            aria-label={m.inbox_search_label()}
                            className="min-w-0 flex-1 basis-full min-[420px]:flex-none min-[420px]:basis-56"
                            placeholder={m.inbox_search_placeholder()}
                            type="search"
                            value={search}
                            onChange={event => setSearch(event.target.value)}
                        />
                    </div>
                </div>
            ) : null}

            <div className="mt-4 flex min-h-0 min-w-0 flex-1 flex-col">
                {inbox.isPending ? (
                    <SkeletonRegion
                        className="space-y-3"
                        data-inbox-loading="true"
                        label={m.common_loading()}>
                        <div aria-hidden="true" className="space-y-3">
                            {[0, 1, 2].map(index => (
                                <div
                                    key={index}
                                    className="rounded-lg border border-border/70 bg-surface-raised/40 px-4 py-3.5">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <Skeleton className="size-4 shrink-0 rounded-full" />
                                        <Skeleton className="h-3 w-28" />
                                        <Skeleton className="ms-auto h-4 w-16 shrink-0 rounded-full" />
                                    </div>
                                    <div className="mt-2 space-y-2">
                                        <Skeleton className="h-3.5 w-full" />
                                        <Skeleton className="h-3.5 w-3/4" />
                                    </div>
                                    <div className="mt-2.5 flex min-w-0 items-center gap-3">
                                        <Skeleton className="h-3 w-40" />
                                        <Skeleton className="ms-auto h-7 w-16 shrink-0" />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </SkeletonRegion>
                ) : inbox.isError ? (
                    <QueryErrorState onRetry={() => void inbox.refetch()} />
                ) : comments.length === 0 ? (
                    filtered ? (
                        <EmptyState
                            action={
                                <Button
                                    onClick={() => {
                                        setSearch('')
                                        setSearchTerm('')
                                        void navigate({ search: {}, replace: true })
                                    }}
                                    size="sm"
                                    type="button"
                                    variant="ghost">
                                    {m.inbox_clear_filters()}
                                </Button>
                            }
                            description={m.inbox_no_results_body()}
                            icon={<ChatDotsIcon aria-hidden="true" className="size-5" />}
                            layout="compact"
                            title={m.inbox_no_results_title()}
                        />
                    ) : (
                        <EmptyState
                            description={m.inbox_empty_body()}
                            icon={<ChatDotsIcon aria-hidden="true" className="size-5" />}
                            title={m.inbox_empty_title()}
                        />
                    )
                ) : (
                    <ul className="min-w-0 space-y-3">
                        {comments.map(comment => (
                            <li key={inboxCommentKey(comment)}>
                                <InboxCommentCard
                                    canReply={canReply}
                                    comment={comment}
                                    projectId={project.id}
                                    composing={replies.composingKey === inboxCommentKey(comment)}
                                    locale={locale}
                                    onCancel={() => replies.cancel()}
                                    onCompose={() => replies.compose(comment)}
                                    onSend={text => replies.send(comment, text)}
                                    sending={replies.sendingKey === inboxCommentKey(comment)}
                                    state={replies.state}
                                    timeZone={project.timeZone}
                                    channel={channels.find(
                                        channel => channel.id === comment.channelId
                                    )}
                                />
                            </li>
                        ))}
                    </ul>
                )}
                {inbox.hasNextPage ? (
                    <div className="mt-4 flex justify-center">
                        <Button
                            aria-busy={inbox.isFetchingNextPage}
                            disabled={inbox.isFetchingNextPage}
                            onClick={() => void inbox.fetchNextPage()}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.inbox_load_more()}
                        </Button>
                    </div>
                ) : null}
            </div>
        </PageFrame>
    )
}

function InboxCommentCard({
    canReply,
    channel,
    comment,
    composing,
    locale,
    onCancel,
    onCompose,
    onSend,
    projectId,
    sending,
    state,
    timeZone,
}: {
    readonly canReply: boolean
    readonly channel: ReturnType<typeof useProjectDashboard>['channels'][number] | undefined
    readonly comment: InboxComment
    readonly composing: boolean
    readonly locale: string
    readonly onCancel: () => void
    readonly onCompose: () => void
    readonly onSend: (text: string) => void
    readonly projectId: string
    readonly sending: boolean
    readonly state: ReplyComposerState
    readonly timeZone: string
}) {
    const author = comment.authorName ?? comment.authorHandle
    return (
        <article className="group min-w-0 rounded-lg border border-border/70 bg-surface-raised/40 px-4 py-3.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {channel === undefined ? null : <ChannelAvatar channel={channel} size="xs" />}
                <span className="font-medium text-foreground">{comment.channelName}</span>
                {author === null ? null : <span className="min-w-0 truncate">{author}</span>}
                <time dateTime={new Date(comment.publishedAt).toISOString()}>
                    {formatDateTime(comment.publishedAt, timeZone, locale)}
                </time>
                {/* The unsettled state carries the emphasis; an answered comment recedes.
                    A quiet word, never a filled capsule on every row (RC QA). */}
                <span className="ms-auto text-muted-foreground">
                    {comment.replied ? m.inbox_replied_label() : m.inbox_unreplied_label()}
                </span>
            </div>
            <p
                dir="auto"
                className="mt-2 min-w-0 whitespace-pre-wrap break-words text-sm leading-6">
                {comment.body}
            </p>
            <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
                <Link
                    dir="auto"
                    className="min-w-0 max-w-full truncate underline-offset-4 hover:text-foreground hover:underline"
                    params={{ projectId, publicationId: comment.publicationId }}
                    to="/dashboard/projects/$projectId/publications/$publicationId">
                    {comment.parentPublicationSnippet}
                </Link>
                {canReply && comment.canReply && !composing ? (
                    <Button
                        className="ms-auto opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                        onClick={onCompose}
                        size="sm"
                        type="button"
                        variant="ghost">
                        {m.inbox_reply()}
                    </Button>
                ) : null}
            </div>
            {composing ? (
                <ReplyComposer
                    onCancel={onCancel}
                    onSend={onSend}
                    sending={sending}
                    state={state}
                />
            ) : null}
        </article>
    )
}

function ReplyComposer({
    onCancel,
    onSend,
    sending,
    state,
}: {
    readonly onCancel: () => void
    readonly onSend: (text: string) => void
    readonly sending: boolean
    readonly state: ReplyComposerState
}) {
    const [text, setText] = useState('')
    return (
        <div className="mt-3 space-y-2 border-t border-border/60 pt-3">
            <Textarea
                aria-label={m.inbox_reply_label()}
                autoFocus
                className="min-h-20"
                maxLength={8000}
                placeholder={m.inbox_reply_placeholder()}
                value={text}
                onChange={event => setText(event.target.value)}
            />
            {state.error === null ? null : (
                <p className="text-xs text-state-failed" role="alert">
                    {state.error}
                </p>
            )}
            <div className="flex items-center gap-2">
                <Button
                    disabled={sending || text.trim().length === 0}
                    onClick={() => onSend(text)}
                    size="sm"
                    type="button">
                    {sending ? m.inbox_reply_sending() : m.inbox_reply_send()}
                </Button>
                <Button
                    disabled={sending}
                    onClick={onCancel}
                    size="sm"
                    type="button"
                    variant="ghost">
                    {m.common_cancel()}
                </Button>
            </div>
        </div>
    )
}

interface ReplyComposerState {
    readonly error: string | null
}

interface ReplyRequest {
    /** The composite publication and comment key, never the bare comment id. */
    readonly key: string
    readonly comment: InboxComment
    readonly text: string
    readonly requestId: string
}

/** One open composer at a time, with its own pending and failure state. */
function useReplyComposer(projectId: string, onAnswered: () => void) {
    const [composingKey, setComposingKey] = useState<string | null>(null)
    const [state, setState] = useState<ReplyComposerState>({ error: null })
    const [request, setRequest] = useState<ReplyRequest | null>(null)
    const send = useMutation({
        mutationFn: (input: { comment: InboxComment; text: string; requestId: string }) =>
            api.sendPublicationReply(projectId, input.comment.publicationId, {
                requestId: input.requestId,
                parentUri: input.comment.id,
                text: input.text,
            }),
        onSuccess: () => {
            setComposingKey(null)
            setRequest(null)
            setState({ error: null })
            toast.add({ title: m.inbox_reply_sent(), type: 'success' })
            onAnswered()
        },
        onError: error => {
            setState({ error: formatApiError(error) })
            // Retrying keeps the same request id so a delivered reply is never sent twice.
            if (!(error instanceof ApiError) || error.status >= 500 || error.status === 0) return
            setRequest(null)
        },
    })
    return {
        composingKey,
        // Pending is per comment, so only that card shows its sending state.
        sendingKey: send.isPending ? (request?.key ?? null) : null,
        state,
        compose: (comment: InboxComment) => {
            setComposingKey(inboxCommentKey(comment))
            setState({ error: null })
            send.reset()
        },
        cancel: () => {
            setComposingKey(null)
            setState({ error: null })
            // A discarded draft must not inherit the previous request id.
            setRequest(null)
            send.reset()
        },
        send: (comment: InboxComment, text: string) => {
            const key = inboxCommentKey(comment)
            // A retry after an uncertain outcome reuses the original request id.
            const requestId =
                request?.key === key && request.text === text
                    ? request.requestId
                    : crypto.randomUUID()
            setRequest({ key, comment, text, requestId })
            send.mutate({ comment, text, requestId })
        },
    }
}
