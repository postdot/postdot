import type { Channel, PublicationSummary } from '@postdot/client'
import { publicationTagFilterMaximumIds } from '@postdot/core'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import {
    isAuthenticationError,
    isTimeoutError,
    listAccountReadings,
    listChannels,
    listLatestPostReadings,
    listProjectTags,
    listPublicationsPage,
    listPublisherConnections,
} from '../../lib/api'
import { formatDay } from '../../lib/dates'
import {
    analyticsProvider,
    mustReconnect,
    publicationsByProvider,
    reportPosts,
} from '../../lib/full-report'
import { formatList } from '../../lib/list-format'
import {
    accountMetrics,
    accountResults,
    postResults,
    type PostReading,
} from '../../lib/post-results'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useConnectAgain } from '../../lib/use-connect-again'
import { useOpenPublication } from '../../lib/use-open-publication'
import { useCachedQuery } from '../../lib/use-query'
import { ActionButton } from '../primitives/ActionButton'
import { GroupedSection } from '../primitives/GroupedSection'
import { useProjectRole } from '../project/use-project-role'
import { publicationCardText } from '../queue/publication-card'
import { ErrorBanner, LoadingRow } from '../ui'
import { FilterButton } from './FilterButton'
import { Note, Panel } from './panels'
import { ReportRow } from './ReportRow'

/** As many as the server reads the numbers of at once. */
const PAGE = 25

interface Page {
    readonly publications: readonly PublicationSummary[]
    readonly nextCursor: string | null
    /** The readings of each post. Null when those of its network could not be read. */
    readonly readings: ReadonlyMap<string, readonly PostReading[] | null>
}

/** What came back, account by account and post by post, narrowed by tags. */
export function EngagementReport({
    tagIds,
    onTags,
}: {
    readonly tagIds: readonly string[]
    readonly onTags: (tagIds: readonly string[]) => void
}) {
    const { say, client, projectId, locale } = useApp()
    const role = useProjectRole()
    const project = projectId ?? ''
    const channels = useCachedQuery(
        projectId === null ? null : queryKeys.channels(project),
        signal => listChannels(client!, project, signal)
    )
    const connections = useCachedQuery(
        projectId === null ? null : queryKeys.performance(project, 'connections', 'now'),
        signal => listPublisherConnections(client!, project, signal)
    )
    const tags =
        useCachedQuery(projectId === null ? null : queryKeys.projectTags(project), signal =>
            listProjectTags(client!, project, signal)
        ).data ?? []
    const nameOf = (id: string) =>
        tags.find(tag => tag.id === id)?.name ?? say('performance_tag_filter_unavailable_tag')
    const full = tagIds.length >= publicationTagFilterMaximumIds
    const shared = {
        canRefresh: role === 'owner' || role === 'editor',
        reconnects: (channelId: string, provider: string) =>
            mustReconnect(
                provider,
                connections.data?.find(connection => connection.channelId === channelId)
            ),
    }
    if (channels.data === undefined) return null
    return (
        <>
            <Accounts channels={channels.data} connected={connections.data ?? []} {...shared} />
            <View style={{ gap: 12 }}>
                <Panel title={say('performance_grouped_description')}>
                    {tags.length === 0 && tagIds.length === 0 ? null : (
                        <FilterButton
                            label={say('taxonomy_tags')}
                            value={
                                tagIds.length === 0
                                    ? say('taxonomy_tags')
                                    : formatList(locale, tagIds.map(nameOf))
                            }
                            groups={[
                                tags.map(({ id, name }) => {
                                    const selected = tagIds.includes(id)
                                    return {
                                        id,
                                        label: name,
                                        selected,
                                        disabled: full && !selected,
                                        onPress: () =>
                                            onTags(
                                                selected
                                                    ? tagIds.filter(other => other !== id)
                                                    : [...tagIds, id]
                                            ),
                                    }
                                }),
                                tagIds.length === 0
                                    ? []
                                    : [
                                          {
                                              id: 'clear',
                                              icon: 'close' as const,
                                              label: say('taxonomy_clear_tags'),
                                              onPress: () => onTags([]),
                                          },
                                      ],
                            ]}
                        />
                    )}
                </Panel>
                {/* Another choice of tags is another list, from its first page. */}
                <Posts key={tagIds.join()} tagIds={tagIds} channels={channels.data} {...shared} />
            </View>
        </>
    )
}

interface Shared {
    readonly canRefresh: boolean
    readonly reconnects: (channelId: string, provider: string) => boolean
}

function Accounts({
    channels,
    connected,
    canRefresh,
    reconnects,
}: Shared & {
    readonly channels: readonly Channel[]
    readonly connected: readonly { readonly channelId: string }[]
}) {
    const { say, t, client, projectId } = useApp()
    const connectAgain = useConnectAgain()
    const accounts = channels.flatMap(channel => {
        const provider = analyticsProvider(channel)
        return channel.state === 'active' &&
            provider !== null &&
            accountMetrics[provider] !== undefined &&
            connected.some(({ channelId }) => channelId === channel.id)
            ? [{ channel, provider }]
            : []
    })
    const query = useCachedQuery(
        projectId === null || accounts.length === 0
            ? null
            : queryKeys.performance(
                  projectId,
                  'accounts',
                  accounts.map(({ channel }) => channel.id).join()
              ),
        async signal =>
            new Map(
                await Promise.all(
                    accounts.map(
                        async ({ channel, provider }) =>
                            [
                                channel.id,
                                await listAccountReadings(
                                    client!,
                                    projectId!,
                                    provider,
                                    channel.id,
                                    signal
                                ).catch(orUnread),
                            ] as const
                    )
                )
            )
    )
    useSignedOut(query.error)
    if (accounts.length === 0) return null
    return (
        <GroupedSection title={say('performance_accounts_title')}>
            {query.data === undefined ? (
                <LoadingRow label={t('common_loading')} />
            ) : (
                accounts.map(({ channel, provider }) => {
                    const observations = query.data?.get(channel.id) ?? null
                    return (
                        <ReportRow
                            key={channel.id}
                            name={channel.name}
                            provider={provider}
                            observations={observations}
                            {...accountResults(provider, observations ?? [])}
                            reconnect={reconnects(channel.id, provider)}
                            subject={{ channelId: channel.id }}
                            canRefresh={canRefresh}
                            onReconnect={() => connectAgain(channel.id)}
                        />
                    )
                })
            )}
        </GroupedSection>
    )
}

/** Somebody signed out is told so; any other refusal leaves the others to be read. */
function orUnread(error: unknown): null {
    if (isAuthenticationError(error)) throw error
    return null
}

function useSignedOut(error: unknown) {
    const { expireSession } = useApp()
    const signedOut = isAuthenticationError(error)
    useEffect(() => {
        if (signedOut) void expireSession()
    }, [signedOut, expireSession])
}

interface PostsProps extends Shared {
    readonly tagIds: readonly string[]
    readonly channels: readonly Channel[]
}

function Posts(props: PostsProps) {
    /** One for each page asked for. The first one has none. */
    const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
    return cursors.map((cursor, index) => (
        <PostsPage
            key={cursor ?? 'first'}
            {...props}
            cursor={cursor}
            {...(index < cursors.length - 1
                ? {}
                : { onMore: (next: string) => setCursors([...cursors, next]) })}
        />
    ))
}

function PostsPage({
    tagIds,
    channels,
    cursor,
    canRefresh,
    reconnects,
    onMore,
}: PostsProps & {
    readonly cursor: string | null
    readonly onMore?: (cursor: string) => void
}) {
    const { say, t, client, projectId, projectTimeZone, theme, locale } = useApp()
    const connectAgain = useConnectAgain()
    const open = useOpenPublication()
    const providerOf = (channelId: string) =>
        analyticsProvider(channels.find(({ id }) => id === channelId))
    const query = useCachedQuery(
        projectId === null
            ? null
            : queryKeys.performance(projectId, 'posts', `${tagIds.join()}:${cursor ?? ''}`),
        async (signal): Promise<Page> => {
            const { publications: found, nextCursor } = await listPublicationsPage(
                client!,
                projectId!,
                {
                    state: 'published',
                    sort: 'updated_desc',
                    limit: PAGE,
                    includeSummary: false,
                    tagIds: [...tagIds],
                    signal,
                    ...(cursor === null ? {} : { cursor }),
                }
            )
            const publications = found.filter(({ channelId }) => providerOf(channelId) !== null)
            const readings = new Map<string, PostReading[] | null>()
            await Promise.all(
                [...publicationsByProvider(publications, providerOf)].map(
                    async ([provider, ids]) => {
                        const read = await listLatestPostReadings(
                            client!,
                            projectId!,
                            provider,
                            ids,
                            signal
                        ).catch(orUnread)
                        for (const id of ids)
                            readings.set(
                                id,
                                read?.filter(({ postdotEntityId }) => postdotEntityId === id) ??
                                    null
                            )
                    }
                )
            )
            return { publications, nextCursor, readings }
        }
    )
    useSignedOut(query.error)
    if (query.data === undefined)
        return query.error === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <ErrorBanner
                message={
                    isTimeoutError(query.error)
                        ? t('request_timeout')
                        : t('performance_load_failed')
                }
                onRetry={() => void query.refresh()}
            />
        )
    const { publications, nextCursor, readings } = query.data
    const more =
        onMore === undefined || nextCursor === null ? null : (
            <ActionButton
                variant="secondary"
                label={say('performance_load_more')}
                onPress={() => onMore(nextCursor)}
            />
        )
    if (publications.length === 0 && cursor === null && nextCursor === null)
        return tagIds.length === 0 ? (
            <Note>{say('performance_never_published_description')}</Note>
        ) : (
            <Note>{say('performance_tag_filter_no_matches_title')}</Note>
        )
    return (
        <View style={{ gap: 20 }}>
            {reportPosts(publications).map(post => {
                const first = post.publications[0]!
                const { title, excerpt } = publicationCardText(first)
                const heading = title ?? excerpt ?? first.channelName
                return (
                    <View key={post.postId} style={{ gap: 8 }}>
                        <Text
                            accessibilityRole="header"
                            numberOfLines={2}
                            onPress={() => open({ lead: first })}
                            style={{
                                paddingHorizontal: 4,
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 14,
                                ...contentTextStyle(heading),
                            }}>
                            {heading}
                        </Text>
                        <GroupedSection>
                            {post.publications.map(publication => {
                                const provider = providerOf(publication.channelId)
                                const observations = readings.get(publication.id) ?? null
                                return (
                                    <ReportRow
                                        key={publication.id}
                                        name={publication.channelName}
                                        {...(publication.publishedAt === null
                                            ? {}
                                            : {
                                                  detail: formatDay(
                                                      locale,
                                                      publication.publishedAt,
                                                      projectTimeZone
                                                  ),
                                              })}
                                        provider={provider}
                                        observations={observations}
                                        {...postResults(provider ?? '', observations ?? [])}
                                        reconnect={
                                            provider !== null &&
                                            reconnects(publication.channelId, provider)
                                        }
                                        subject={{
                                            channelId: publication.channelId,
                                            publicationId: publication.id,
                                        }}
                                        canRefresh={canRefresh}
                                        onOpen={() => open({ lead: publication })}
                                        onReconnect={() => connectAgain(publication.channelId)}
                                    />
                                )
                            })}
                        </GroupedSection>
                    </View>
                )
            })}
            {more}
        </View>
    )
}
