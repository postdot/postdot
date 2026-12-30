import * as Clipboard from 'expo-clipboard'
import { Image } from 'expo-image'
import { useCallback, useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import {
    getProjectAnalytics,
    getPublicationEditor,
    listChannels,
    listProviderAnalytics,
    listPublisherConnections,
    listUserNotifications,
} from '../lib/api'
import {
    analyticsBlockCounters,
    channelBlockRows,
    metricLabel,
    notificationBlockRows,
    type AssistantBlock,
} from '../lib/assistant-blocks'
import { formatDateTime, formatDay, formatLocaleNumber } from '../lib/dates'
import { isRtlLocale, type MessageKey } from '../lib/i18n'
import { designPreviewSource, listDesigns } from '../lib/image-designs'
import { editImage } from '../lib/image-editing'
import { formatList } from '../lib/list-format'
import { deliveryCounters, deliveryDays } from '../lib/performance'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { BotReady } from './bots/BotProposal'
import { LibraryPictures } from './bots/LibraryPictures'
import { ChannelAvatar } from './brand/ChannelAvatar'
import { providerLabel } from './brand/provider-brand-marks'
import { SolarIcon } from './Icon'
import { ActionButton } from './primitives/ActionButton'
import { showToast } from './Toast'
import { LoadingRow } from './ui'

const stateKeys: Record<string, MessageKey> = {
    draft: 'state_draft',
    planned: 'state_planned',
    scheduled: 'state_scheduled',
    ready: 'state_ready',
    publishing: 'state_publishing',
    published: 'state_published',
    failed: 'state_failed',
    ambiguous: 'state_ambiguous',
    cancelled: 'state_cancelled',
}

/**
 * The rich blocks on one assistant answer, rendered as calm cards below the
 * answer text. Data blocks fetch what Studio fetches (the editor, the queue
 * page, provider observations) and degrade to the unavailable line when the
 * record is gone; kinds the parser does not know never reach this component,
 * so the answer text remains their fallback.
 */
export function AssistantBlocks({
    blocks,
    onChooseOption,
    onOpenPublication,
    onOpenPost,
    onOpenPerformance,
    onUndoMemory,
    onOpenDesign,
}: {
    readonly blocks: readonly AssistantBlock[]
    readonly onChooseOption?: (option: string) => void
    /** Open the publication list, a post, or the performance screen from a block. */
    readonly onOpenPublication?: (projectId: string, publicationId: string) => void
    readonly onOpenPost?: (projectId: string, postId: string) => void
    readonly onOpenPerformance?: () => void
    /** Takes back what was just kept; false when that is no longer possible. */
    readonly onUndoMemory?: () => Promise<boolean>
    /** Opens a design; null where it can only be looked at. */
    readonly onOpenDesign?: ((designId: string) => void) | null
}) {
    return (
        <>
            {blocks.map((block, index) => (
                <AssistantBlockView
                    key={`${block.kind}-${index}`}
                    block={block}
                    onChooseOption={onChooseOption}
                    onOpenPublication={onOpenPublication}
                    onOpenPost={onOpenPost}
                    onOpenPerformance={onOpenPerformance}
                    onUndoMemory={onUndoMemory}
                    onOpenDesign={onOpenDesign}
                />
            ))}
        </>
    )
}

function AssistantBlockView({
    block,
    onChooseOption,
    onOpenPublication,
    onOpenPost,
    onOpenPerformance,
    onUndoMemory,
    onOpenDesign,
}: {
    readonly block: AssistantBlock
    readonly onChooseOption?: (option: string) => void
    readonly onOpenPublication?: (projectId: string, publicationId: string) => void
    readonly onOpenPost?: (projectId: string, postId: string) => void
    readonly onOpenPerformance?: () => void
    readonly onUndoMemory?: () => Promise<boolean>
    /** Opens a design; null where it can only be looked at. */
    readonly onOpenDesign?: ((designId: string) => void) | null
}) {
    switch (block.kind) {
        case 'choices':
            return <ChoicesBlock block={block} onChoose={onChooseOption} />
        case 'web-sources':
            return <WebSourcesBlock block={block} />
        case 'memory-saved':
        case 'guideline-saved':
            return <SavedBlock block={block} onUndo={onUndoMemory} />
        case 'post-preview':
            return <PostPreviewBlock block={block} onOpenPost={onOpenPost} />
        case 'publication-list':
            return <PublicationListBlock block={block} onOpen={onOpenPublication} />
        case 'calendar-extract':
            return <CalendarExtractBlock block={block} onOpen={onOpenPublication} />
        case 'performance-chart':
            return <PerformanceBlock block={block} onOpen={onOpenPublication} />
        case 'channel-list':
            return <ChannelListBlock block={block} onOpenPerformance={onOpenPerformance} />
        case 'analytics-overview':
            return <AnalyticsOverviewBlock block={block} onOpenPerformance={onOpenPerformance} />
        case 'image-design':
            return <ImageDesignBlock block={block} onOpen={onOpenDesign} />
        case 'notification-inbox':
            return <NotificationInboxBlock block={block} />
        case 'media-picture':
        case 'media-asset':
            return (
                <LibraryPictures
                    projectId={block.projectId}
                    ids={[block.mediaAssetId]}
                    label={block.kind === 'media-picture' ? block.name : block.prompt}
                />
            )
        case 'media-generation-job':
            return <GenerationBlock block={block} />
        case 'comment':
            return <CommentBlock block={block} />
        case 'bot':
            return <BotReady id={block.dotId} fallback={block} />
    }
}

function sourceHost(url: string): string {
    try {
        return new URL(url).host
    } catch {
        return url
    }
}

function BlockCard({ children }: { readonly children: React.ReactNode }) {
    const { theme } = useApp()
    return (
        <View
            style={{
                backgroundColor: theme.surface,
                borderRadius: RADIUS,
                padding: 12,
                gap: 8,
                marginTop: 10,
            }}>
            {children}
        </View>
    )
}

function BlockLoading() {
    const { t } = useApp()
    return (
        <BlockCard>
            <LoadingRow label={t('common_loading')} />
        </BlockCard>
    )
}

function BlockUnavailable() {
    const { t, theme, locale } = useApp()
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    ...contentTextStyle(t('assistant_display_unavailable')),
                }}>
                {t('assistant_display_unavailable')}
            </Text>
        </BlockCard>
    )
}

function ChoicesBlock({
    block,
    onChoose,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'choices' }>
    readonly onChoose?: (option: string) => void
}) {
    const { theme, locale } = useApp()
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                    ...contentTextStyle(block.question),
                }}>
                {block.question}
            </Text>
            {block.options.map(option => (
                <Pressable
                    key={option}
                    accessibilityRole="button"
                    accessibilityLabel={option}
                    disabled={onChoose === undefined}
                    onPress={() => onChoose?.(option)}
                    style={({ pressed }) => ({
                        minHeight: 44,
                        justifyContent: 'center',
                        paddingHorizontal: 12,
                        borderRadius: RADIUS,
                        backgroundColor: theme.selected,
                        opacity: onChoose === undefined ? 0.5 : pressed ? 0.75 : 1,
                    })}>
                    <Text
                        numberOfLines={2}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            ...contentTextStyle(option),
                        }}>
                        {option}
                    </Text>
                </Pressable>
            ))}
        </BlockCard>
    )
}

function WebSourcesBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'web-sources' }>
}) {
    const { t, theme, locale } = useApp()
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {t('assistant_web_sources_title')}
            </Text>
            {block.sources.map(source => (
                <Pressable
                    key={source.url}
                    accessibilityRole="link"
                    accessibilityLabel={source.title}
                    onPress={() => {
                        void Linking.openURL(source.url).catch(() => undefined)
                    }}
                    style={({ pressed }) => ({ paddingVertical: 4, opacity: pressed ? 0.7 : 1 })}>
                    <Text
                        numberOfLines={2}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                            ...contentTextStyle(source.title),
                        }}>
                        {source.title}
                    </Text>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 12,
                            ...contentTextStyle(sourceHost(source.url)),
                        }}>
                        {sourceHost(source.url)}
                    </Text>
                </Pressable>
            ))}
        </BlockCard>
    )
}

function SavedBlock({
    block,
    onUndo,
}: {
    readonly onUndo?: () => Promise<boolean>
    readonly block: Extract<AssistantBlock, { kind: 'memory-saved' | 'guideline-saved' }>
}) {
    const { say, t, theme, locale } = useApp()
    const guideline = block.kind === 'guideline-saved'
    const [state, setState] = useState<'kept' | 'undoing' | 'undone' | 'failed'>('kept')
    const scopeLine = (block.projectName ?? '').trim()
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {state === 'undone'
                    ? guideline
                        ? say('guideline_undone')
                        : say('memory_undone')
                    : guideline
                      ? t('guideline_saved')
                      : t('memory_saved')}
            </Text>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    ...contentTextStyle(block.statement),
                }}>
                {block.statement}
            </Text>
            {scopeLine.length > 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 12,
                        ...contentTextStyle(scopeLine),
                    }}>
                    {scopeLine}
                </Text>
            ) : null}
            {state === 'failed' ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {guideline ? say('guideline_undo_failed') : say('memory_undo_failed')}
                </Text>
            ) : null}
            {onUndo === undefined || state === 'undone' || state === 'failed' ? null : (
                <ActionButton
                    variant="secondary"
                    label={say('common_undo')}
                    loading={state === 'undoing'}
                    onPress={() => {
                        setState('undoing')
                        onUndo().then(
                            done => setState(done ? 'undone' : 'failed'),
                            () => setState('failed')
                        )
                    }}
                />
            )}
        </BlockCard>
    )
}

/** A picture or a video being made: what was asked for, until it is in the library. */
function GenerationBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'media-generation-job' }>
}) {
    const { say, theme, locale } = useApp()
    return (
        <BlockCard>
            <Text style={{ color: theme.muted, fontFamily: fontFor(500, locale), fontSize: 13 }}>
                {say('assistant_action_generate_video_label')}
            </Text>
            <Text
                numberOfLines={4}
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    lineHeight: 21,
                    ...contentTextStyle(block.prompt),
                }}>
                {block.prompt}
            </Text>
        </BlockCard>
    )
}

/**
 * A public comment. When Postdot cannot answer it, the reply that was prepared stands under it: one
 * press copies the text, the other opens the place where it goes.
 */
function CommentBlock({ block }: { readonly block: Extract<AssistantBlock, { kind: 'comment' }> }) {
    const { say, theme, locale } = useApp()
    const { author, channelName, publishedAt, text, reply, url } = block
    const words = (content: string) => ({
        color: theme.ink,
        fontFamily: fontFor(400, locale),
        fontSize: 15,
        lineHeight: 23,
        ...contentTextStyle(content),
    })
    const about = formatList(locale, [channelName, formatDateTime(locale, publishedAt)])
    return (
        <BlockCard>
            <View>
                <Text
                    numberOfLines={1}
                    style={{
                        alignSelf: 'flex-start',
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 14,
                        lineHeight: 20,
                        ...contentTextStyle(author),
                    }}>
                    {author}
                </Text>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 19,
                        ...contentTextStyle(about),
                    }}>
                    {about}
                </Text>
            </View>
            <Text selectable style={words(text)}>
                {text}
            </Text>
            {reply === undefined ? null : (
                <View
                    style={{
                        marginStart: 14,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                    }}>
                    <Text selectable style={words(reply)}>
                        {reply}
                    </Text>
                </View>
            )}
            {reply === undefined && url === undefined ? null : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
                    {reply === undefined ? null : (
                        <ActionButton
                            icon="copy"
                            label={say('dot_comment_copy_button')}
                            style={{ flexGrow: 1 }}
                            onPress={() =>
                                void Clipboard.setStringAsync(reply).then(() =>
                                    showToast(say('two_factor_copied'))
                                )
                            }
                        />
                    )}
                    {url === undefined ? null : (
                        <ActionButton
                            variant="secondary"
                            label={say('dot_comment_open_site_button', {
                                site: sourceHost(url).replace(/^www\./u, ''),
                            })}
                            style={{ flexGrow: 1 }}
                            onPress={() => void Linking.openURL(url).catch(() => undefined)}
                        />
                    )}
                </View>
            )}
        </BlockCard>
    )
}

function PostPreviewBlock({
    block,
    onOpenPost,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'post-preview' }>
    readonly onOpenPost?: (projectId: string, postId: string) => void
}) {
    const { t, theme, client, locale } = useApp()
    const { projectId, publicationId } = block
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null ? null : getPublicationEditor(client, projectId, publicationId, signal),
        [client, projectId, publicationId]
    )
    const query = useCachedQuery(
        queryKeys.assistantBlock(projectId, `preview:${publicationId}`),
        load
    )
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const editor = query.data
    const title = editor.post.title?.trim() || editor.channel.name
    const excerpt =
        editor.post.sourceContent.body?.text?.trim() ||
        editor.post.sourceContent.headline?.trim() ||
        ''
    const stateKey = stateKeys[editor.publication.state] ?? 'state_draft'
    const line = formatList(locale, [editor.channel.name, t(stateKey)])
    return (
        <BlockCard>
            <Pressable
                accessibilityRole={onOpenPost === undefined ? undefined : 'button'}
                accessibilityLabel={title}
                disabled={onOpenPost === undefined}
                onPress={() => onOpenPost?.(projectId, block.postId)}
                style={({ pressed }) => ({ gap: 6, opacity: pressed ? 0.7 : 1 })}>
                <Text
                    numberOfLines={2}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 14,
                        ...contentTextStyle(title),
                    }}>
                    {title}
                </Text>
                {excerpt.length > 0 ? (
                    <Text
                        numberOfLines={8}
                        style={{
                            color: editor.post.title?.trim() ? theme.muted : theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            lineHeight: 21,
                            ...contentTextStyle(excerpt),
                        }}>
                        {excerpt}
                    </Text>
                ) : null}
                <LibraryPictures
                    projectId={projectId}
                    ids={(editor.post.sourceContent.media ?? []).map(({ assetId }) => assetId)}
                />
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 12,
                        ...contentTextStyle(line),
                    }}>
                    {line}
                </Text>
            </Pressable>
        </BlockCard>
    )
}

function usePublicationBlockPage(
    block: Extract<AssistantBlock, { kind: 'publication-list' | 'calendar-extract' }>
) {
    const { client } = useApp()
    const { projectId, publicationIds } = block
    // Load each listed publication by id, like the post preview does. A page
    // query would wrongly hide blocks whose items fall outside the first page.
    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null) return null
            const editors = await Promise.all(
                publicationIds.map(id =>
                    getPublicationEditor(client, projectId, id, signal).catch(() => null)
                )
            )
            const rows = editors.flatMap((editor, index) =>
                editor === null
                    ? []
                    : [
                          {
                              id: publicationIds[index],
                              postTitle: editor.post.title ?? null,
                              sourceExcerpt:
                                  editor.post.sourceContent.body?.text ??
                                  editor.post.sourceContent.headline ??
                                  null,
                              channelName: editor.channel.name,
                              state: editor.publication.state,
                              scheduledAt: editor.publication.scheduledAt,
                              publishedAt: editor.publication.publishedAt,
                          },
                      ]
            )
            return publicationIds.length > 0 && rows.length === 0 ? null : rows
        },
        [client, projectId, publicationIds]
    )
    return useCachedQuery(
        queryKeys.assistantBlock(projectId, `${block.kind}:${publicationIds.join(',')}`),
        load
    )
}

function PublicationListBlock({
    block,
    onOpen,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'publication-list' }>
    readonly onOpen?: (projectId: string, publicationId: string) => void
}) {
    const { t, theme, locale } = useApp()
    const query = usePublicationBlockPage(block)
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    if (query.data.length === 0) {
        return (
            <BlockCard>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(t('assistant_no_publications')),
                    }}>
                    {t('assistant_no_publications')}
                </Text>
            </BlockCard>
        )
    }
    return (
        <BlockCard>
            {query.data.map(item => {
                const title =
                    item.postTitle?.trim() || item.sourceExcerpt?.trim() || t('trash_untitled')
                const stateKey = stateKeys[item.state] ?? 'state_draft'
                const at = item.scheduledAt ?? item.publishedAt
                const line = formatList(
                    locale,
                    [
                        item.channelName,
                        t(stateKey),
                        at === null ? '' : formatDateTime(locale, at, block.timeZone),
                    ].filter(part => part.length > 0)
                )
                return (
                    <Pressable
                        key={item.id}
                        accessibilityRole={onOpen === undefined ? undefined : 'button'}
                        accessibilityLabel={title}
                        disabled={onOpen === undefined}
                        onPress={() => onOpen?.(block.projectId, item.id)}
                        style={({ pressed }) => ({
                            gap: 2,
                            opacity: pressed ? 0.7 : 1,
                        })}>
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 14,
                                ...contentTextStyle(title),
                            }}>
                            {title}
                        </Text>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                                ...contentTextStyle(line),
                            }}>
                            {line}
                        </Text>
                    </Pressable>
                )
            })}
        </BlockCard>
    )
}

function CalendarExtractBlock({
    block,
    onOpen,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'calendar-extract' }>
    readonly onOpen?: (projectId: string, publicationId: string) => void
}) {
    const { t, theme, locale } = useApp()
    const query = usePublicationBlockPage(block)
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const heading = `${formatDateTime(locale, block.from, block.timeZone)} – ${formatDateTime(locale, block.to, block.timeZone)}`
    const groups = new Map<string, { label: string; rows: { id: string; title: string }[] }>()
    for (const item of query.data) {
        const at = item.scheduledAt ?? item.publishedAt
        if (at === null) continue
        const label = formatDay(locale, at, block.timeZone)
        const title = item.postTitle?.trim() || item.sourceExcerpt?.trim() || t('trash_untitled')
        const group = groups.get(label) ?? { label, rows: [] }
        group.rows.push({ id: item.id, title })
        groups.set(label, group)
    }
    return (
        <BlockCard>
            <Text
                numberOfLines={1}
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                    ...contentTextStyle(heading),
                }}>
                {heading}
            </Text>
            {groups.size === 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(t('assistant_no_publications')),
                    }}>
                    {t('assistant_no_publications')}
                </Text>
            ) : (
                [...groups.values()].map(group => (
                    <View key={group.label} style={{ gap: 2 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 12,
                                ...contentTextStyle(group.label),
                            }}>
                            {group.label}
                        </Text>
                        {group.rows.map(row => (
                            <Pressable
                                key={row.id}
                                accessibilityRole={onOpen === undefined ? undefined : 'button'}
                                accessibilityLabel={row.title}
                                disabled={onOpen === undefined}
                                onPress={() => onOpen?.(block.projectId, row.id)}
                                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        ...contentTextStyle(row.title),
                                    }}>
                                    {row.title}
                                </Text>
                            </Pressable>
                        ))}
                    </View>
                ))
            )}
        </BlockCard>
    )
}

function PerformanceBlock({
    block,
    onOpen,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'performance-chart' }>
    readonly onOpen?: (projectId: string, publicationId: string) => void
}) {
    const { theme, client, locale } = useApp()
    const { projectId, publicationId, provider, metric, from, to, observationIds, timeZone } = block
    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null) return null
            const [editor, page] = await Promise.all([
                getPublicationEditor(client, projectId, publicationId, signal),
                listProviderAnalytics(client, projectId, provider, {
                    postdotEntityId: publicationId,
                    metricName: metric,
                    from,
                    to,
                    limit: 100,
                    signal,
                }),
            ])
            const wanted = new Set(observationIds)
            const observations = page.observations
                .filter(item => wanted.has(item.id) && item.value !== null)
                .sort((a, b) => (a.observedAt ?? a.fetchedAt) - (b.observedAt ?? b.fetchedAt))
            return observations.length === wanted.size ? { editor, observations } : null
        },
        [client, from, metric, observationIds, projectId, provider, publicationId, to]
    )
    const query = useCachedQuery(
        queryKeys.assistantBlock(projectId, `performance:${publicationId}:${metric}`),
        load
    )
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const { editor, observations } = query.data
    const title = editor.post.title?.trim() || editor.channel.name
    const shown = observations.slice(-24)
    const max = Math.max(1, ...shown.map(item => item.value ?? 0))
    const latest = shown[shown.length - 1]
    const firstAt = shown[0] === undefined ? null : (shown[0].observedAt ?? shown[0].fetchedAt)
    const lastAt = latest === undefined ? null : (latest.observedAt ?? latest.fetchedAt)
    const caption =
        firstAt === null || lastAt === null || latest === undefined
            ? ''
            : `${formatDateTime(locale, firstAt, timeZone)} – ${formatDateTime(locale, lastAt, timeZone)}, ${formatLocaleNumber(locale, latest.value ?? 0)}`
    return (
        <BlockCard>
            <Pressable
                accessibilityRole={onOpen === undefined ? undefined : 'button'}
                accessibilityLabel={title}
                disabled={onOpen === undefined}
                onPress={() => onOpen?.(projectId, publicationId)}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
                <Text
                    numberOfLines={2}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 14,
                        ...contentTextStyle(title),
                    }}>
                    {title}
                </Text>
            </Pressable>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 12,
                    ...contentTextStyle(metricLabel(metric)),
                }}>
                {metricLabel(metric)}
            </Text>
            <View
                accessibilityLabel={`${metricLabel(metric)}: ${caption}`}
                style={{
                    flexDirection: 'row',
                    alignItems: 'flex-end',
                    gap: 2,
                    height: 56,
                }}>
                {shown.map(item => (
                    <View
                        key={item.id}
                        style={{
                            flex: 1,
                            height: Math.max(4, Math.round((56 * (item.value ?? 0)) / max)),
                            backgroundColor: theme.action,
                            borderRadius: RADIUS,
                        }}
                    />
                ))}
            </View>
            {caption.length > 0 ? (
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 12,
                        ...contentTextStyle(caption),
                    }}>
                    {caption}
                </Text>
            ) : null}
        </BlockCard>
    )
}

/** A design the assistant made or changed, as it is saved now. A press continues it. */
function ImageDesignBlock({
    block,
    onOpen = designId => void editImage({ kind: 'design', designId, asCopy: false }),
}: {
    readonly block: Extract<AssistantBlock, { kind: 'image-design' }>
    readonly onOpen?: ((designId: string) => void) | null
}) {
    const { client, connection, theme, locale, projectId: current } = useApp()
    const { projectId, designId } = block
    const query = useCachedQuery(queryKeys.imageDesigns(projectId), async () =>
        client === null ? [] : listDesigns(client, projectId)
    )
    const design = query.data?.find(({ id }) => id === designId)
    if (design === undefined || connection === null)
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={design.name}
            // The editor works in the project that is open.
            disabled={onOpen === null || projectId !== current}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            onPress={() => onOpen?.(designId)}>
            <BlockCard>
                <Image
                    source={designPreviewSource(
                        connection.serverUrl,
                        connection.credentials,
                        design
                    )}
                    contentFit="contain"
                    style={{
                        width: '100%',
                        height: 180,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                    }}
                />
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 14,
                        ...contentTextStyle(design.name),
                    }}>
                    {design.name}
                </Text>
            </BlockCard>
        </Pressable>
    )
}

/** The project's channels with their connection state, read live like Studio's block. */
function ChannelListBlock({
    block,
    onOpenPerformance,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'channel-list' }>
    readonly onOpenPerformance?: () => void
}) {
    const { t, theme, client, locale } = useApp()
    const { projectId, channelIds } = block
    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null) return null
            const [channels, connections] = await Promise.all([
                listChannels(client, projectId, signal),
                listPublisherConnections(client, projectId, signal),
            ])
            return { channels, connections }
        },
        [client, projectId]
    )
    const query = useCachedQuery(
        queryKeys.assistantBlock(projectId, `channels:${channelIds.join(',')}`),
        load
    )
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const rows = channelBlockRows(query.data.channels, query.data.connections, block)
    if (rows === null) return <BlockUnavailable />
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {t('channels_label')}
            </Text>
            {rows.length === 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(t('channels_empty_title')),
                    }}>
                    {t('channels_empty_title')}
                </Text>
            ) : (
                rows.map(row => {
                    const line = formatList(
                        locale,
                        [providerLabel(row.profileId) ?? '', t(row.stateKey)].filter(
                            part => part.length > 0
                        )
                    )
                    return (
                        <Pressable
                            key={row.id}
                            accessibilityRole={
                                onOpenPerformance === undefined ? undefined : 'button'
                            }
                            accessibilityLabel={row.name}
                            disabled={onOpenPerformance === undefined}
                            onPress={onOpenPerformance}
                            style={({ pressed }) => ({
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                opacity: pressed ? 0.7 : 1,
                            })}>
                            <ChannelAvatar
                                name={row.name}
                                imageUrl={row.imageUrl}
                                profileId={row.profileId}
                                size={28}
                                showBadge
                            />
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                        ...contentTextStyle(row.name),
                                    }}>
                                    {row.name}
                                </Text>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 12,
                                        ...contentTextStyle(line),
                                    }}>
                                    {line}
                                </Text>
                            </View>
                        </Pressable>
                    )
                })
            )}
        </BlockCard>
    )
}

/** The Performance page numbers in a quiet block: counters and one bar per day. */
function AnalyticsOverviewBlock({
    block,
    onOpenPerformance,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'analytics-overview' }>
    readonly onOpenPerformance?: () => void
}) {
    const { t, theme, client, locale } = useApp()
    const { projectId, days, channelId } = block
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null
                ? null
                : getProjectAnalytics(client, projectId, { days, channelId, signal }),
        [channelId, client, days, projectId]
    )
    const query = useCachedQuery(
        queryKeys.assistantBlock(projectId, `analytics:${days}:${channelId ?? ''}`),
        load
    )
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const counters = analyticsBlockCounters(deliveryCounters(query.data))
    const daily = deliveryDays(query.data)
    const maximum = Math.max(1, ...daily.map(day => day.published))
    const hasBars = daily.some(day => day.published || day.failed || day.ambiguous)
    const chartHeight = 44
    const segment = (count: number) =>
        count > 0 ? Math.max(2, (count / maximum) * chartHeight) : 0
    return (
        <BlockCard>
            <Pressable
                accessibilityRole={onOpenPerformance === undefined ? undefined : 'button'}
                accessibilityLabel={t('delivery_results_heading')}
                disabled={onOpenPerformance === undefined}
                onPress={onOpenPerformance}
                style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    opacity: pressed ? 0.7 : 1,
                })}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 13,
                    }}>
                    {t('delivery_results_heading')}
                </Text>
                {onOpenPerformance !== undefined ? (
                    <SolarIcon
                        name={isRtlLocale(locale) ? 'chevronLeft' : 'chevronRight'}
                        color={theme.muted}
                        size={14}
                    />
                ) : null}
            </Pressable>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                {counters.map(counter => (
                    <View key={counter.key} style={{ gap: 2, minWidth: 64 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                            }}>
                            {t(counter.labelKey)}
                        </Text>
                        <Text
                            style={{
                                color: counter.key === 'failed' ? theme.danger : theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 18,
                                fontVariant: ['tabular-nums'],
                            }}>
                            {formatLocaleNumber(locale, counter.value)}
                        </Text>
                    </View>
                ))}
            </View>
            {hasBars ? (
                <>
                    <View
                        accessibilityLabel={t('delivery_daily')}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'flex-end',
                            gap: 2,
                            height: chartHeight,
                        }}>
                        {daily.map(day => (
                            <View
                                key={day.date}
                                style={{
                                    flex: 1,
                                    height: chartHeight,
                                    justifyContent: 'flex-end',
                                }}>
                                <View
                                    style={{
                                        height: segment(day.ambiguous),
                                        backgroundColor: theme.draft,
                                    }}
                                />
                                <View
                                    style={{
                                        height: segment(day.failed),
                                        backgroundColor: theme.danger,
                                    }}
                                />
                                <View
                                    style={{
                                        height: segment(day.published),
                                        backgroundColor: theme.published,
                                    }}
                                />
                            </View>
                        ))}
                    </View>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 12,
                        }}>
                        {t('delivery_daily')}
                    </Text>
                </>
            ) : null}
        </BlockCard>
    )
}

/** The latest notifications, read live with the person's session like Studio's block. */
function NotificationInboxBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'notification-inbox' }>
}) {
    const { t, theme, client, locale } = useApp()
    const { projectId, limit } = block
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null ? null : listUserNotifications(client, { projectId, limit, signal }),
        [client, limit, projectId]
    )
    const query = useCachedQuery(
        queryKeys.assistantBlock(projectId ?? 'inbox', `notifications:${limit}`),
        load
    )
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const rows = notificationBlockRows(query.data.notifications)
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {t('notifications_title')}
            </Text>
            {rows.length === 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(t('notifications_empty')),
                    }}>
                    {t('notifications_empty')}
                </Text>
            ) : (
                rows.map(row => (
                    <View key={row.id} style={{ gap: 2 }}>
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                ...contentTextStyle(row.title),
                            }}>
                            {row.title}
                        </Text>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                            }}>
                            {formatDateTime(locale, row.createdAt)}
                        </Text>
                    </View>
                ))
            )}
        </BlockCard>
    )
}
