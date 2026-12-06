import type { AssistantBlock } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { AssistantChoices } from '@/components/assistant-choices'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { PublicationRow } from '@/components/dashboard-publication-parts'
import { EngagementHistoryChart } from '@/components/engagement-history-chart'
import { PostChannelPreview } from '@/components/post-composer/post-channel-preview'
import { PublicationCalendar } from '@/components/publication-calendar'
import { api } from '@/lib/api'
import { assistantBlockHref } from '@/lib/assistant-block-navigation'
import { formatDate } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-realtime'
import { calendarDateFromKey, formatCalendarTitle } from '@/lib/publication-calendar'
import { canEditPublication } from '@/lib/publication-lifecycle'
import { defaultPublicationQueueSort } from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

type DataBlock = Exclude<
    AssistantBlock,
    { kind: 'choices' | 'memory-saved' | 'guideline-saved' | 'web-sources' }
>
type WebSources = Extract<AssistantBlock, { kind: 'web-sources' }>
type PublicationBlock = Extract<DataBlock, { kind: 'calendar-extract' | 'publication-list' }>
const emptySelection = new Set<string>()
const noop = () => {}

export function AssistantBlockView({
    block,
    choice,
    disabled,
    onChoose,
}: {
    readonly block: AssistantBlock
    readonly choice?: string
    readonly disabled: boolean
    readonly onChoose: (option: string) => void
}) {
    return (
        <div data-assistant-block={block.kind} className="min-w-0 rounded-md bg-surface-raised p-3">
            {block.kind === 'choices' ? (
                <AssistantChoices
                    block={block}
                    choice={choice}
                    disabled={disabled}
                    onChoose={onChoose}
                />
            ) : block.kind === 'post-preview' ? (
                <PreviewBlock block={block} />
            ) : block.kind === 'performance-chart' ? (
                <PerformanceBlock block={block} />
            ) : block.kind === 'web-sources' ? (
                <WebSourcesBlock block={block} />
            ) : block.kind === 'memory-saved' || block.kind === 'guideline-saved' ? null : (
                <PublicationBlockView block={block} />
            )}
        </div>
    )
}

/** The web pages a draft relies on, with the day Postdot read them; never part of the post. */
function WebSourcesBlock({ block }: { readonly block: WebSources }) {
    const { locale } = useLanguage()
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return (
        <section className="min-w-0 space-y-2">
            <h3 className="text-sm font-medium">{m.assistant_web_sources_title()}</h3>
            <ul className="min-w-0 space-y-1.5">
                {block.sources.map(source => {
                    const url = new URL(source.url)
                    return (
                        <li key={source.url} className="min-w-0 text-sm">
                            <a
                                href={url.href}
                                className="break-words text-primary underline underline-offset-2"
                                rel="noopener noreferrer nofollow"
                                target="_blank">
                                {source.title}
                            </a>
                            <span className="block text-xs text-muted-foreground">
                                <bdi dir="ltr">{url.host}</bdi>
                                {' · '}
                                {m.assistant_web_sources_retrieved({
                                    date: formatDate(source.retrievedAt, timeZone, locale),
                                })}
                            </span>
                        </li>
                    )
                })}
            </ul>
            <p className="text-xs text-muted-foreground">{m.assistant_web_sources_note()}</p>
        </section>
    )
}

function Unavailable() {
    return <p className="text-sm text-muted-foreground">{m.assistant_display_unavailable()}</p>
}

function Loading() {
    return (
        <p role="status" className="text-sm text-muted-foreground">
            {m.common_loading()}
        </p>
    )
}

function BlockContent({
    block,
    children,
}: {
    readonly block: DataBlock
    readonly children: ReactNode
}) {
    const href = assistantBlockHref(block)!
    return (
        <>
            {children}
            <div className="mt-2 flex justify-end">
                <AssistantOpenButton
                    href={href}
                    showAll={block.kind === 'publication-list' && block.more}
                />
            </div>
        </>
    )
}

export function AssistantOpenButton({
    href,
    showAll,
}: {
    readonly href: string
    readonly showAll?: boolean
}) {
    const workspace = useAssistantWorkspace()
    return (
        <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void workspace.openBeside(href)}>
            {showAll
                ? m.assistant_show_all_queue()
                : workspace.mobile
                  ? m.assistant_open_page()
                  : m.assistant_open_beside()}
        </Button>
    )
}

function PreviewBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'post-preview' }>
}) {
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.publicationEditors(block.projectId),
            'assistant-preview',
            block.publicationId,
        ],
        queryFn: () => api.getPublicationEditor(block.projectId, block.publicationId),
        retry: false,
        refetchOnMount: 'always',
    })
    if (query.isError) return <Unavailable />
    if (!query.isFetchedAfterMount || !query.data) return <Loading />
    const { editor } = query.data
    if (editor.post.id !== block.postId) return <Unavailable />
    const locked = !canEditPublication(editor.publication.state)
    const content = locked
        ? (editor.selectedTarget?.content ?? editor.draft.content)
        : editor.draft.content
    return (
        <BlockContent block={block}>
            <PostChannelPreview editor={editor} content={content} locked={locked} />
        </BlockContent>
    )
}

function PublicationBlockView({ block }: { readonly block: PublicationBlock }) {
    const { locale } = useLanguage()
    const calendar = block.kind === 'calendar-extract'
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.publicationQueues(block.projectId),
            'assistant-display',
            block,
        ],
        queryFn: async () => {
            const [page, { channels }] = await Promise.all([
                api.listPublications(
                    block.projectId,
                    calendar
                        ? {
                              from: block.from,
                              to: block.to,
                              limit: 100,
                              sort: 'scheduled_asc',
                              state: 'scheduled',
                          }
                        : {
                              limit: 10,
                              channelId: block.channelId,
                              sort: defaultPublicationQueueSort(block.state ?? 'all'),
                              state: block.state,
                          }
                ),
                api.listChannels(block.projectId),
            ])
            return { page, channels }
        },
        retry: false,
        refetchOnMount: 'always',
    })
    if (query.isError) return <Unavailable />
    if (!query.isFetchedAfterMount || !query.data) return <Loading />
    const { page, channels } = query.data
    const byId = new Map(page.publications.map(item => [item.id, item]))
    const publications = block.publicationIds.flatMap(id => {
        const publication = byId.get(id)
        return publication ? [publication] : []
    })
    if (publications.length !== block.publicationIds.length) return <Unavailable />
    if (calendar) {
        const { timeZone, from, to, view } = block
        const date = calendarDateFromKey(block.date, timeZone)
        if (!date) return <Unavailable />
        const activeRange = { start: new Date(from), end: new Date(to) }
        return (
            <BlockContent block={block}>
                <h3 className="mb-2 text-sm font-medium">
                    {formatCalendarTitle(view, date, activeRange, locale, timeZone)}
                </h3>
                {publications.length ? (
                    <PublicationCalendar
                        calendarDate={date}
                        channels={channels}
                        duePublicationIds={emptySelection}
                        extractDays={view === 'week' ? 7 : 31}
                        loading={false}
                        locale={locale}
                        onSelectedPublicationIdsChange={noop}
                        projectId={block.projectId}
                        publications={publications}
                        readOnly
                        selectedPublicationIds={emptySelection}
                        timeZone={timeZone}
                    />
                ) : (
                    <p className="text-sm text-muted-foreground">{m.assistant_no_publications()}</p>
                )}
            </BlockContent>
        )
    }
    const channelsById = new Map(channels.map(channel => [channel.id, channel]))
    return (
        <BlockContent block={block}>
            {publications.length ? (
                <ul className="space-y-2">
                    {publications.map(publication => (
                        <li key={publication.id}>
                            <PublicationRow
                                publication={publication}
                                channelIdentity={channelsById.get(publication.channelId)}
                                timeZone={block.timeZone}
                            />
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-sm text-muted-foreground">{m.assistant_no_publications()}</p>
            )}
        </BlockContent>
    )
}

function PerformanceBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'performance-chart' }>
}) {
    const { locale } = useLanguage()
    const { projectId, publicationId, provider, metric, from, to } = block
    const capability = providerRegistry.get(provider)?.analytics
    const label = capability?.metrics.find(item => item.key === metric)?.label()
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.providerAnalytics(projectId, provider),
            'assistant-display',
            block,
        ],
        queryFn: () =>
            Promise.all([
                api.getPublicationEditor(projectId, publicationId),
                capability!.listHistory(api, projectId, publicationId, metric, undefined, {
                    from,
                    to,
                }),
            ]),
        enabled: capability !== undefined && label !== undefined,
        retry: false,
        refetchOnMount: 'always',
    })
    if (!capability || !label || query.isError) return <Unavailable />
    if (!query.isFetchedAfterMount || !query.data) return <Loading />
    const [{ editor }, history] = query.data
    const ids = new Set(block.observationIds)
    const observations = history.observations.filter(item => ids.has(item.id))
    if (observations.length !== ids.size) return <Unavailable />
    return (
        <BlockContent block={block}>
            <h3 className="mb-2 text-sm font-medium wrap-break-word">
                {editor.post.title ?? editor.channel.name}
            </h3>
            <EngagementHistoryChart
                observations={observations}
                metricLabel={label}
                scope="block"
                locale={locale}
                timeZone={block.timeZone}
            />
        </BlockContent>
    )
}
