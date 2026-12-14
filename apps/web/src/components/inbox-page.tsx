import { Badge } from '@postdot/ui/components/badge'
import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Skeleton } from '@postdot/ui/components/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { ChatDotsIcon } from '@solar-icons/react/linear/chat-dots'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import { ProjectPage } from '@/components/project-page'
import { QueryErrorState } from '@/components/query-error-state'
import { api, ApiError, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatDateTime, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type InboxStatus = 'all' | 'unreplied'

type InboxComment = Awaited<ReturnType<typeof api.listProjectInbox>>['comments'][number]

/**
 * Every comment of a project in one list (ADR-103): the operator reads what
 * arrived on each channel and answers inline, without opening publications one
 * by one. Filters live in the route search so a link keeps its view.
 */
export function InboxPage({
    initialChannelId,
    initialStatus,
}: {
    readonly initialChannelId?: string
    readonly initialStatus?: 'unreplied'
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const { channels, project, projectRole } = useProjectDashboard()
    const [status, setStatus] = useState<InboxStatus>(initialStatus ?? 'all')
    const [channelId, setChannelId] = useState<string | null>(
        initialChannelId === undefined ? null : initialChannelId
    )
    const [search, setSearch] = useState('')
    const [searchTerm, setSearchTerm] = useState('')
    const canReply = projectRole === 'owner' || projectRole === 'editor'
    // Typing must not refetch on every keystroke; the list settles once.
    useEffect(() => {
        const timer = setTimeout(() => setSearchTerm(search.trim()), 250)
        return () => clearTimeout(timer)
    }, [search])
    const key = ['project', project.id, 'inbox'] as const
    const inbox = useInfiniteQuery({
        queryKey: [...key, status, channelId, searchTerm] as const,
        queryFn: ({ pageParam }) =>
            api.listProjectInbox(project.id, {
                ...(channelId === null ? {} : { channelId }),
                ...(status === 'unreplied' ? { status } : {}),
                ...(searchTerm.length === 0 ? {} : { q: searchTerm }),
                offset: pageParam,
            }),
        initialPageParam: 0,
        getNextPageParam: page => page.nextOffset ?? undefined,
        staleTime: 15_000,
    })
    const comments = inbox.data?.pages.flatMap(page => page.comments) ?? []
    const filtered = channelId !== null || status !== 'all' || searchTerm.length > 0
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

    return (
        <ProjectPage
            width="wide"
            action={
                <Button
                    aria-busy={inbox.isFetching}
                    disabled={inbox.isFetching}
                    onClick={() => void inbox.refetch()}
                    size="sm"
                    type="button"
                    variant="outline">
                    <RefreshIcon aria-hidden="true" />
                    {m.inbox_refresh()}
                </Button>
            }
            title={m.inbox_title()}>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
                <Badge variant={unreplied === 0 ? 'outline' : 'default'}>
                    {m.inbox_unreplied_badge({ count: formatNumber(unreplied, locale) })}
                </Badge>
                <Tabs
                    aria-label={m.inbox_filter_aria()}
                    value={status}
                    onValueChange={value => {
                        if (value !== 'all' && value !== 'unreplied') return
                        setStatus(value)
                    }}>
                    <TabsList variant="line">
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
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Select
                        items={channelItems}
                        value={channelId ?? 'all'}
                        onValueChange={value => setChannelId(value === 'all' ? null : value)}>
                        <SelectTrigger aria-label={m.inbox_channel_filter()} size="sm">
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
                        className="w-56 max-w-full"
                        placeholder={m.inbox_search_placeholder()}
                        type="search"
                        value={search}
                        onChange={event => setSearch(event.target.value)}
                    />
                </div>
            </div>

            <div className="mt-4 min-w-0">
                {inbox.isPending ? (
                    <div className="space-y-3" role="status" aria-busy="true">
                        <span className="sr-only">{m.common_loading()}</span>
                        {[0, 1, 2].map(index => (
                            <Skeleton key={index} className="h-24 w-full rounded-lg" />
                        ))}
                    </div>
                ) : inbox.isError ? (
                    <QueryErrorState onRetry={() => void inbox.refetch()} />
                ) : comments.length === 0 ? (
                    filtered ? (
                        <EmptyState
                            action={
                                <Button
                                    onClick={() => {
                                        setSearch('')
                                        setChannelId(null)
                                        setStatus('all')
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
                            <li key={`${comment.publicationId}:${comment.id}`}>
                                <InboxCommentCard
                                    canReply={canReply}
                                    comment={comment}
                                    projectId={project.id}
                                    composing={replies.composingId === comment.id}
                                    locale={locale}
                                    onCancel={() => replies.cancel()}
                                    onCompose={() => replies.compose(comment.id)}
                                    onSend={text => replies.send(comment, text)}
                                    sending={replies.sendingId === comment.id}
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
        </ProjectPage>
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
        <article className="min-w-0 rounded-lg border border-border/70 bg-surface-raised/40 px-4 py-3.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {channel === undefined ? null : <ChannelAvatar channel={channel} size="xs" />}
                <span className="font-medium text-foreground">{comment.channelName}</span>
                {author === null ? null : (
                    <>
                        <span aria-hidden="true">·</span>
                        <span className="min-w-0 truncate">{author}</span>
                    </>
                )}
                <span aria-hidden="true">·</span>
                <time dateTime={new Date(comment.publishedAt).toISOString()}>
                    {formatDateTime(comment.publishedAt, timeZone, locale)}
                </time>
                {/* The unsettled state carries the emphasis; an answered comment recedes. */}
                <Badge className="ml-auto" variant={comment.replied ? 'outline' : 'default'}>
                    {comment.replied ? m.inbox_replied_label() : m.inbox_unreplied_label()}
                </Badge>
            </div>
            <p className="mt-2 min-w-0 whitespace-pre-wrap break-words text-sm leading-6">
                {comment.body}
            </p>
            <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
                <Link
                    className="min-w-0 max-w-full truncate underline-offset-4 hover:text-foreground hover:underline"
                    params={{ projectId, publicationId: comment.publicationId }}
                    to="/dashboard/projects/$projectId/publications/$publicationId">
                    {comment.parentPublicationSnippet}
                </Link>
                {canReply && comment.canReply && !composing ? (
                    <Button
                        className="ml-auto"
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

/** One open composer at a time, with its own pending and failure state. */
function useReplyComposer(projectId: string, onAnswered: () => void) {
    const [composingId, setComposingId] = useState<string | null>(null)
    const [state, setState] = useState<ReplyComposerState>({ error: null })
    const [request, setRequest] = useState<{
        comment: InboxComment
        text: string
        requestId: string
    } | null>(null)
    const send = useMutation({
        mutationFn: (input: { comment: InboxComment; text: string; requestId: string }) =>
            api.sendPublicationReply(projectId, input.comment.publicationId, {
                requestId: input.requestId,
                parentUri: input.comment.id,
                text: input.text,
            }),
        onSuccess: () => {
            setComposingId(null)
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
        composingId,
        sendingId: send.isPending ? (request?.comment.id ?? null) : null,
        state,
        compose: (id: string) => {
            setComposingId(id)
            setState({ error: null })
            send.reset()
        },
        cancel: () => {
            setComposingId(null)
            setState({ error: null })
        },
        send: (comment: InboxComment, text: string) => {
            // A retry after an uncertain outcome reuses the original request id.
            const requestId =
                request?.comment.id === comment.id && request.text === text
                    ? request.requestId
                    : crypto.randomUUID()
            setRequest({ comment, text, requestId })
            send.mutate({ comment, text, requestId })
        },
    }
}
