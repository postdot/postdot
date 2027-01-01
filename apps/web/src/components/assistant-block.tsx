import { nowhere, type AssistantBlock, type BlockPlace } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { AssistantChoices } from '@/components/assistant-choices'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { ApplyToComposerButton } from '@/components/composer-assistant-actions'
import { ConnectCard } from '@/components/connect-card'
import { PublicationRow } from '@/components/dashboard-publication-parts'
import { BotReady } from '@/components/dots/bot-card'
import { EngagementHistoryChart } from '@/components/engagement-history-chart'
import { ChannelAvatar } from '@/components/identity-visuals'
import { DesignPicture } from '@/components/image-editor/panels/design-starts'
import {
    isAiGeneratedMediaAsset,
    MediaAiGeneratedBadge,
} from '@/components/media-ai-generated-badge'
import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { MethodBlock } from '@/components/methods/method-block'
import { PostChannelPreview } from '@/components/post-composer/post-channel-preview'
import { PostVersionsBlock } from '@/components/post-versions'
import { PublicationCalendar } from '@/components/publication-calendar'
import { PublicationDaysChart } from '@/components/publication-days-chart'
import { VoiceNoteBlock } from '@/components/voice-note'
import { api } from '@/lib/api'
import type {
    ChannelListItem,
    MediaReference,
    Notification,
    ProjectAnalytics,
    PublisherConnection,
} from '@/lib/api'
import { assistantBlockHref, assistantProjectPath } from '@/lib/assistant-block-navigation'
import { copyToClipboard } from '@/lib/clipboard'
import { formatViewerDateTime } from '@/lib/date-time'
import { deliveryCounters, deliveryDays } from '@/lib/delivery-analytics'
import { formatDate, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { imageDesignsKey, listImageDesigns } from '@/lib/image-designs'
import { notificationContent } from '@/lib/notification-content'
import { notificationQueryKeys, projectQueryKeys } from '@/lib/project-query-keys'
import { calendarDateFromKey, formatCalendarTitle } from '@/lib/publication-calendar'
import { canEditPublication } from '@/lib/publication-lifecycle'
import { getTargetPreviewBody } from '@/lib/publication-preview'
import { defaultPublicationQueueSort } from '@/lib/publication-queue'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'
import { providerRegistry } from '@/providers/registry'

type DataBlock = Exclude<
    AssistantBlock,
    {
        kind:
            | 'choices'
            | 'memory-saved'
            | 'guideline-saved'
            | 'web-sources'
            | 'bot'
            | 'versions'
            | 'voice-note'
            | 'method'
            | 'connect'
    }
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
    onConnected,
    place = nowhere,
}: {
    readonly block: AssistantBlock
    readonly choice?: string
    readonly disabled: boolean
    readonly onChoose: (option: string) => void
    /** Tells the conversation what was just connected, where the server does not. */
    readonly onConnected?: ((said: string) => void) | undefined
    /** Where it stands in the conversation. */
    readonly place?: BlockPlace
}) {
    if (block.kind === 'connect')
        return (
            <div data-assistant-block={block.kind} className="min-w-0">
                <ConnectCard block={block} place={place} onConnected={onConnected} />
            </div>
        )
    if (block.kind === 'method')
        return (
            <div data-assistant-block={block.kind} className="min-w-0">
                <MethodBlock projectId={block.projectId} methodId={block.methodId} place={place} />
            </div>
        )
    if (block.kind === 'versions')
        return (
            <div data-assistant-block={block.kind} className="min-w-0">
                <PostVersionsBlock
                    projectId={block.projectId}
                    versionsId={block.versionsId}
                    place={place}
                />
            </div>
        )
    if (block.kind === 'voice-note')
        return (
            <div data-assistant-block={block.kind} className="min-w-0">
                <VoiceNoteBlock projectId={block.projectId} noteId={block.noteId} place={place} />
            </div>
        )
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
            ) : block.kind === 'media-asset' ? (
                <MediaAssetBlock block={block} />
            ) : block.kind === 'image-design' ? (
                <ImageDesignBlock block={block} />
            ) : block.kind === 'media-generation-job' ? (
                <MediaGenerationJobBlock block={block} />
            ) : block.kind === 'channel-list' ? (
                <ChannelListBlock block={block} />
            ) : block.kind === 'analytics-overview' ? (
                <AnalyticsOverviewBlock block={block} />
            ) : block.kind === 'notification-inbox' ? (
                <NotificationInboxBlock block={block} />
            ) : block.kind === 'web-sources' ? (
                <WebSourcesBlock block={block} />
            ) : block.kind === 'media-picture' ? (
                <MediaPictureBlock block={block} />
            ) : block.kind === 'comment' ? (
                <CommentBlock block={block} />
            ) : block.kind === 'bot' ? (
                <BotReady bot={block} />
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
                                {', '}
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

/** A picture or a clip of the library, as it is there now. */
function MediaPictureBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'media-picture' }>
}) {
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.data(block.projectId),
            'media',
            block.mediaAssetId,
            'assistant-display',
        ],
        queryFn: () => api.getMedia(block.projectId, block.mediaAssetId),
        retry: false,
        refetchOnMount: 'always',
    })
    if (query.isError) return <Unavailable />
    if (query.data === undefined) return <Loading />
    return (
        <BlockContent block={block}>
            <MediaPreview
                projectId={block.projectId}
                asset={query.data}
                representation={readyRepresentation(query.data)}
                variant="preview"
                alt={query.data.asset.defaultAccessibilityText ?? block.name}
                className="max-h-96 w-full rounded-md bg-surface-inset object-contain"
            />
        </BlockContent>
    )
}

/**
 * A public comment. When Postdot cannot answer it, the reply that was prepared stands under it: one
 * press copies the text, the other opens the place where it goes.
 */
function CommentBlock({ block }: { readonly block: Extract<AssistantBlock, { kind: 'comment' }> }) {
    const { locale } = useLanguage()
    const [copied, setCopied] = useState(false)
    const { reply, url } = block
    return (
        <figure className="flex min-w-0 flex-col gap-2 text-sm">
            <figcaption className="flex flex-wrap items-baseline gap-x-2 text-[13px] text-muted-foreground">
                <bdi className="font-medium text-foreground">{block.author}</bdi>
                <bdi>{block.channelName}</bdi>
                <time className="ms-auto" dateTime={new Date(block.publishedAt).toISOString()}>
                    {formatViewerDateTime(block.publishedAt, locale)}
                </time>
            </figcaption>
            <blockquote dir="auto" className="leading-6 break-words whitespace-pre-wrap">
                {withFixedSpaces(block.text)}
            </blockquote>
            {reply === undefined ? null : (
                <p
                    dir="auto"
                    data-prepared-reply
                    className="ms-4 rounded-md bg-surface-inset px-3 py-2 leading-6 break-words whitespace-pre-wrap">
                    {withFixedSpaces(reply)}
                </p>
            )}
            {reply === undefined && url === undefined ? null : (
                <div className="mt-1 flex flex-wrap gap-2">
                    {reply === undefined ? null : (
                        <Button
                            size="lg"
                            className="flex-1"
                            onClick={() => void copyToClipboard(reply).then(setCopied)}>
                            {copied ? m.access_copied() : m.dot_comment_copy_button()}
                        </Button>
                    )}
                    {url === undefined ? null : (
                        <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={buttonVariants({
                                variant: 'secondary',
                                size: 'lg',
                                className: 'flex-1',
                            })}>
                            <bdi>
                                {m.dot_comment_open_site_button({
                                    site: new URL(url).hostname.replace(/^www\./u, ''),
                                })}
                            </bdi>
                            <ArrowRightUpIcon
                                aria-hidden="true"
                                className="size-4 rtl:-scale-x-100"
                            />
                            <span className="sr-only">{m.dot_new_tab_label()}</span>
                        </a>
                    )}
                </div>
            )}
        </figure>
    )
}

type MediaAssetBlockData = Extract<AssistantBlock, { kind: 'media-asset' }>

/**
 * A generated image now in the media library, read live with the person's
 * access. The stored prompt and model stay readable while the asset loads
 * or when it is gone, so the block never goes blank over a missing file.
 */
function MediaAssetBlock({ block }: { readonly block: MediaAssetBlockData }) {
    const { locale } = useLanguage()
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.data(block.projectId),
            'media',
            block.mediaAssetId,
            'assistant-display',
            block.jobId,
        ],
        queryFn: () => api.getMedia(block.projectId, block.mediaAssetId),
        retry: false,
        refetchOnMount: 'always',
    })
    return (
        <BlockContent block={block}>
            {query.data !== undefined ? (
                <MediaAssetBlockView block={block} asset={query.data} locale={locale} />
            ) : (
                <MediaAssetBlockFallback block={block} />
            )}
        </BlockContent>
    )
}

/** A design as it is saved now, also after later changes: a click continues it in the editor. */
function ImageDesignBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'image-design' }>
}) {
    const { data: designs } = useQuery({
        queryKey: imageDesignsKey(block.projectId),
        queryFn: () => listImageDesigns(block.projectId),
        refetchOnMount: 'always',
    })
    const design = designs?.find(({ id }) => id === block.designId)
    return (
        <BlockContent block={block}>
            <div className="min-w-0 space-y-2">
                {design === undefined ? null : (
                    <DesignPicture
                        key={design.revision}
                        design={design}
                        className="max-h-72 min-h-24 w-full rounded-md"
                    />
                )}
                <p className="min-w-0 truncate text-sm font-medium" dir="auto">
                    {design?.name ?? block.name}
                </p>
            </div>
        </BlockContent>
    )
}

type MediaGenerationJobBlockData = Extract<AssistantBlock, { kind: 'media-generation-job' }>

/**
 * A queued long-running generation: there is no asset to read yet, so the card
 * shows the approved prompt with its model, shape and live status. Studio
 * replaces it with the media card once the runner reports completion.
 */
function MediaGenerationJobBlock({ block }: { readonly block: MediaGenerationJobBlockData }) {
    const shape =
        block.durationSeconds === undefined
            ? null
            : `${block.durationSeconds}s${block.aspectRatio === undefined ? '' : `, ${block.aspectRatio}`}`
    return (
        <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 text-sm">{block.prompt}</p>
                <MediaAiGeneratedBadge />
            </div>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <bdi>{block.model}</bdi>
                {shape === null ? null : <bdi>{shape}</bdi>}
                <span>{block.status}</span>
            </p>
        </div>
    )
}

/** The generation record alone: prompt, model and the AI mark the block itself proves. */
function MediaAssetBlockFallback({ block }: { readonly block: MediaAssetBlockData }) {
    return (
        <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 text-sm">{block.prompt}</p>
                <MediaAiGeneratedBadge />
            </div>
            <p className="text-xs text-muted-foreground">
                <bdi>{block.model}</bdi>
            </p>
        </div>
    )
}

/**
 * The generated image with its file name, dimensions and provenance. Every
 * asset field is optional here: a missing representation or dimension simply
 * drops that line instead of failing the block.
 */
export function MediaAssetBlockView({
    asset,
    block,
    locale,
}: {
    readonly asset: MediaReference
    readonly block: MediaAssetBlockData
    readonly locale: string
}) {
    const representation = readyRepresentation(asset)
    const dimensions =
        representation?.width !== null &&
        representation?.width !== undefined &&
        representation.height !== null &&
        representation.height !== undefined
            ? `${formatNumber(representation.width, locale)} × ${formatNumber(representation.height, locale)}`
            : null
    return (
        <div className="min-w-0 space-y-2">
            <MediaPreview
                projectId={block.projectId}
                asset={asset}
                representation={representation}
                variant="preview"
                alt={asset.asset.originalFilename}
                className="w-full max-h-72 rounded-md bg-surface-inset object-contain"
            />
            <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 text-sm font-medium">
                    <bdi>{asset.asset.originalFilename}</bdi>
                </p>
                {isAiGeneratedMediaAsset(asset.asset) ? <MediaAiGeneratedBadge /> : null}
            </div>
            {dimensions !== null ? (
                <p className="text-xs text-muted-foreground">{dimensions}</p>
            ) : null}
            <p className="min-w-0 text-sm">{block.prompt}</p>
            <p className="text-xs text-muted-foreground">
                <bdi>{block.model}</bdi>
            </p>
        </div>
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
            variant="secondary"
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
    const profile = locked
        ? (editor.selectedTargetProfile ?? editor.profile).profile
        : editor.profile.profile
    return (
        <BlockContent block={block}>
            <PostChannelPreview editor={editor} content={content} locked={locked} />
            <ApplyToComposerButton
                text={getTargetPreviewBody(profile, content)}
                projectId={block.projectId}
            />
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

/** The project's channels with their connection state; Studio reads them live. */
function ChannelListBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'channel-list' }>
}) {
    const query = useQuery({
        queryKey: [...projectQueryKeys.channels(block.projectId), 'assistant-display', block],
        queryFn: async () => {
            const [channelList, connectionList] = await Promise.all([
                api.listChannels(block.projectId),
                api.listPublisherConnections(block.projectId),
            ])
            return { channels: channelList.channels, connections: connectionList.connections }
        },
        retry: false,
        refetchOnMount: 'always',
    })
    if (query.isError) return <Unavailable />
    if (!query.isFetchedAfterMount || !query.data) return <Loading />
    const selected = selectChannelBlockRows(query.data.channels, block)
    if (selected === null) return <Unavailable />
    return (
        <BlockContent block={block}>
            <h3 className="mb-2 text-sm font-medium">{m.nav_channels()}</h3>
            <ChannelListView channels={selected} connections={query.data.connections} />
        </BlockContent>
    )
}

/**
 * The stored selection read against the live channel list: the rows in the stored order, or
 * null when a stored channel is gone (the block then shows the unavailable note).
 */
export function selectChannelBlockRows(
    channels: readonly ChannelListItem[],
    block: Extract<AssistantBlock, { kind: 'channel-list' }>
): readonly ChannelListItem[] | null {
    const byId = new Map(channels.map(channel => [channel.id, channel]))
    const selected = block.channelIds.flatMap(id => {
        const channel = byId.get(id)
        return channel ? [channel] : []
    })
    return selected.length === block.channelIds.length ? selected : null
}

/** The channel rows: avatar and provider mark, name, connection state in muted text. */
export function ChannelListView({
    channels,
    connections,
}: {
    readonly channels: readonly ChannelListItem[]
    readonly connections: readonly PublisherConnection[]
}) {
    const connectionByChannel = new Map(
        connections.map(connection => [connection.channelId, connection])
    )
    if (channels.length === 0)
        return <p className="text-sm text-muted-foreground">{m.channels_empty_title()}</p>
    return (
        <ul className="space-y-2">
            {channels.map(channel => {
                const provider = providerRegistry.get(channel.profileId)
                const connection = connectionByChannel.get(channel.id)
                // Muted text, never a pill: the block stays quiet (DESIGN.md).
                const state =
                    channel.state === 'archived'
                        ? m.channel_archived()
                        : channel.executionMode === 'manual'
                          ? m.channel_manual()
                          : connection?.state === 'active'
                            ? m.channel_connected()
                            : connection?.state === 'revoked'
                              ? m.publisher_access_revoked()
                              : connection?.state === 'reconnect_required'
                                ? m.publisher_reconnect_required_status()
                                : m.channel_needs_connection()
                return (
                    <li key={channel.id} className="flex items-center gap-2">
                        <ChannelAvatar channel={channel} size="sm" />
                        <div className="min-w-0">
                            <p className="break-words text-sm">
                                <bdi>{channel.name}</bdi>
                            </p>
                            <p className="text-xs text-muted-foreground">
                                {provider ? <bdi>{provider.name}</bdi> : null}
                                {provider ? ', ' : null}
                                {state}
                            </p>
                        </div>
                    </li>
                )
            })}
        </ul>
    )
}

/**
 * The same delivery projection the Performance page shows: key numbers and the daily bar
 * series, read live for the stored period. No bordered cards inside the block frame.
 */
function AnalyticsOverviewBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'analytics-overview' }>
}) {
    const { locale } = useLanguage()
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(block.projectId),
            'assistant-display',
            block,
        ],
        queryFn: () =>
            api.getProjectAnalytics(block.projectId, {
                days: block.days,
                channelId: block.channelId,
            }),
        retry: false,
        refetchOnMount: 'always',
    })
    if (query.isError) return <Unavailable />
    if (!query.isFetchedAfterMount || !query.data) return <Loading />
    return (
        <BlockContent block={block}>
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <h3 className="text-sm font-medium">{m.queue_publications()}</h3>
                <p className="text-[13px] text-muted-foreground">
                    {m.delivery_period_days({ days: formatNumber(block.days, locale) })}
                </p>
            </div>
            <AnalyticsOverviewView report={query.data} locale={locale} />
        </BlockContent>
    )
}

/** The Performance page projection as a quiet block: key numbers and the days they fell on. */
export function AnalyticsOverviewView({
    report,
    locale,
}: {
    readonly report: ProjectAnalytics
    readonly locale: Locale
}) {
    const counters = deliveryCounters(report)
    const labels = {
        published: m.delivery_published(),
        failed: m.delivery_failed(),
        ambiguous: m.delivery_ambiguous(),
        retries: m.delivery_retries(),
    }
    const visibleKeys = (Object.keys(labels) as (keyof typeof labels)[]).filter(
        key => key === 'published' || counters[key] > 0
    )
    return (
        <>
            <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                {visibleKeys.map(key => (
                    <div key={key} className="flex flex-row-reverse items-baseline gap-2">
                        <dt className="text-sm">{labels[key]}</dt>
                        <dd className="text-2xl font-semibold tabular-nums">
                            {formatNumber(counters[key], locale)}
                        </dd>
                    </div>
                ))}
            </dl>
            <PublicationDaysChart days={deliveryDays(report)} locale={locale} />
        </>
    )
}

/**
 * The latest notifications with links. The tool stores no selection: this reads the inbox live
 * with the person's session, like the header panel does.
 */
function NotificationInboxBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'notification-inbox' }>
}) {
    const { locale } = useLanguage()
    const workspace = useAssistantWorkspace()
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const projectId = block.projectId ?? null
    const query = useQuery({
        queryKey: [...notificationQueryKeys.inbox(projectId), 'assistant-display', block],
        queryFn: () => api.listUserNotifications(projectId, { limit: block.limit }),
        retry: false,
        refetchOnMount: 'always',
    })
    if (query.isError) return <Unavailable />
    if (!query.isFetchedAfterMount || !query.data) return <Loading />
    return (
        <section className="min-w-0 space-y-2">
            <h3 className="text-sm font-medium">{m.notifications_title()}</h3>
            <NotificationListView
                notifications={query.data.notifications}
                locale={locale}
                timeZone={timeZone}
                onOpen={href => void workspace.openBeside(href)}
            />
        </section>
    )
}

/** The latest notifications with links; titles stay isolated with bdi (dir="auto"). */
export function NotificationListView({
    notifications,
    locale,
    timeZone,
    onOpen,
}: {
    readonly notifications: readonly Notification[]
    readonly locale: Locale
    readonly timeZone: string
    readonly onOpen: (href: string) => void
}) {
    if (notifications.length === 0)
        return <p className="text-sm text-muted-foreground">{m.notifications_empty()}</p>
    return (
        <ul className="min-w-0 space-y-1.5">
            {notifications.map(notification => {
                const context = notification.context
                const title = context
                    ? (context.postTitle ?? notification.title)
                    : notificationContent(notification, locale).title
                const href =
                    notification.projectId === null
                        ? undefined
                        : context
                          ? assistantProjectPath(
                                context.projectId,
                                `posts/${encodeURIComponent(context.postId)}`
                            )
                          : notification.subject.type === 'publication'
                            ? assistantProjectPath(
                                  notification.projectId,
                                  `publications/${encodeURIComponent(notification.subject.id)}`
                              )
                            : assistantProjectPath(notification.projectId, 'settings')
                return (
                    <li key={notification.id} className="min-w-0 text-sm">
                        {href === undefined ? (
                            <p className="break-words">
                                <bdi>{title}</bdi>
                            </p>
                        ) : (
                            <button
                                type="button"
                                className="break-words text-start text-primary underline underline-offset-2"
                                onClick={() => onOpen(href)}>
                                <bdi>{title}</bdi>
                            </button>
                        )}
                        <span className="block text-xs text-muted-foreground">
                            {formatDate(notification.createdAt, timeZone, locale)}
                        </span>
                    </li>
                )
            })}
        </ul>
    )
}
