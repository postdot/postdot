import { useCallback } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import {
    getPublicationEditor,
    listProviderAnalytics,
    listPublicationsPage,
} from '../lib/api'
import { metricLabel, publicationBlockSort, type AssistantBlock } from '../lib/assistant-blocks'
import { formatDateTime, formatDay, formatLocaleNumber } from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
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
}: {
    readonly blocks: readonly AssistantBlock[]
    readonly onChooseOption?: (option: string) => void
}) {
    return (
        <>
            {blocks.map((block, index) => (
                <AssistantBlockView
                    key={`${block.kind}-${index}`}
                    block={block}
                    onChooseOption={onChooseOption}
                />
            ))}
        </>
    )
}

function AssistantBlockView({
    block,
    onChooseOption,
}: {
    readonly block: AssistantBlock
    readonly onChooseOption?: (option: string) => void
}) {
    switch (block.kind) {
        case 'choices':
            return <ChoicesBlock block={block} onChoose={onChooseOption} />
        case 'web-sources':
            return <WebSourcesBlock block={block} />
        case 'memory-saved':
        case 'guideline-saved':
            return <SavedBlock block={block} />
        case 'post-preview':
            return <PostPreviewBlock block={block} />
        case 'publication-list':
            return <PublicationListBlock block={block} />
        case 'calendar-extract':
            return <CalendarExtractBlock block={block} />
        case 'performance-chart':
            return <PerformanceBlock block={block} />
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
                borderWidth: 1,
                borderColor: theme.border,
                borderRadius: RADIUS_SM,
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
                        borderWidth: 1,
                        borderColor: theme.border,
                        borderRadius: RADIUS_SM,
                        backgroundColor: theme.background,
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
}: {
    readonly block: Extract<AssistantBlock, { kind: 'memory-saved' | 'guideline-saved' }>
}) {
    const { t, theme, locale } = useApp()
    const scopeLine = (block.projectName ?? '').trim()
    return (
        <BlockCard>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {block.kind === 'guideline-saved' ? t('guideline_saved') : t('memory_saved')}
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
        </BlockCard>
    )
}

function PostPreviewBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'post-preview' }>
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
    return (
        <BlockCard>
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
                    numberOfLines={3}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(excerpt),
                    }}>
                    {excerpt}
                </Text>
            ) : null}
            <Text
                numberOfLines={1}
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 12,
                    ...contentTextStyle(`${editor.channel.name} · ${t(stateKey)}`),
                }}>
                {editor.channel.name} · {t(stateKey)}
            </Text>
        </BlockCard>
    )
}

function usePublicationBlockPage(
    block: Extract<AssistantBlock, { kind: 'publication-list' | 'calendar-extract' }>
) {
    const { client } = useApp()
    const calendar = block.kind === 'calendar-extract'
    const { projectId, publicationIds } = block
    const channelId = block.kind === 'publication-list' ? block.channelId : undefined
    const state = block.kind === 'publication-list' ? block.state : undefined
    const from = block.kind === 'calendar-extract' ? block.from : undefined
    const to = block.kind === 'calendar-extract' ? block.to : undefined
    const sort =
        block.kind === 'publication-list' ? publicationBlockSort(block.state) : 'scheduled_asc'
    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null) return null
            const page = await listPublicationsPage(client, projectId, {
                ...(calendar
                    ? { from, to, limit: 100, state: 'scheduled' as const }
                    : { limit: 10 }),
                sort,
                ...(channelId === undefined ? {} : { channelId }),
                ...(state === undefined ? {} : { state }),
                includeSummary: false,
                signal,
            })
            const byId = new Map(page.publications.map(item => [item.id, item]))
            const ordered = publicationIds.flatMap(id => {
                const item = byId.get(id)
                return item === undefined ? [] : [item]
            })
            return ordered.length === publicationIds.length ? ordered : null
        },
        [calendar, channelId, client, from, projectId, publicationIds, sort, state, to]
    )
    return useCachedQuery(
        queryKeys.assistantBlock(projectId, `${block.kind}:${publicationIds.join(',')}`),
        load
    )
}

function PublicationListBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'publication-list' }>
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
                const line = [
                    item.channelName,
                    t(stateKey),
                    at === null ? '' : formatDateTime(locale, at, block.timeZone),
                ]
                    .filter(part => part.length > 0)
                    .join(' · ')
                return (
                    <View key={item.id} style={{ gap: 2 }}>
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
                    </View>
                )
            })}
        </BlockCard>
    )
}

function CalendarExtractBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'calendar-extract' }>
}) {
    const { t, theme, locale } = useApp()
    const query = usePublicationBlockPage(block)
    if (query.data === null || query.data === undefined) {
        return query.isLoading && query.error === null ? <BlockLoading /> : <BlockUnavailable />
    }
    const heading = `${formatDateTime(locale, block.from, block.timeZone)} – ${formatDateTime(locale, block.to, block.timeZone)}`
    const groups = new Map<string, { label: string; titles: string[] }>()
    for (const item of query.data) {
        const at = item.scheduledAt ?? item.publishedAt
        if (at === null) continue
        const label = formatDay(locale, at, block.timeZone)
        const title = item.postTitle?.trim() || item.sourceExcerpt?.trim() || t('trash_untitled')
        const group = groups.get(label) ?? { label, titles: [] }
        group.titles.push(title)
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
                        {group.titles.map((title, index) => (
                            <Text
                                key={`${title}-${index}`}
                                numberOfLines={1}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    ...contentTextStyle(title),
                                }}>
                                {title}
                            </Text>
                        ))}
                    </View>
                ))
            )}
        </BlockCard>
    )
}

function PerformanceBlock({
    block,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'performance-chart' }>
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
            : `${formatDateTime(locale, firstAt, timeZone)} – ${formatDateTime(locale, lastAt, timeZone)} · ${formatLocaleNumber(locale, latest.value ?? 0)}`
    return (
        <BlockCard>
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
                            borderRadius: 1,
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
