import * as Haptics from 'expo-haptics'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { PublicationCard } from '../components/queue/PublicationCard'
import { ErrorBanner, LoadingRow, Screen, Segmented, TitleRow } from '../components/ui'
import {
    channelImageUrl,
    getProjectAnalytics,
    getProjectEngagement,
    isAuthenticationError,
    isTimeoutError,
    listChannels,
    listPublicationsPage,
    type ProjectAnalytics,
    type PublicationsPage,
} from '../lib/api'
import { formatLocaleNumber } from '../lib/dates'
import {
    deliveryCounters,
    deliveryCoverageIncomplete,
    deliveryDayLabel,
    deliveryDays,
    deliveryDestinations,
    deliveryPeriodLabel,
    engagementIsUnmeasured,
    interactionWeeks,
    isEmptyDeliveryReport,
    type DeliveryCounters,
} from '../lib/performance'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_MD } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

const chartHeight = 96

function nativeHaptic(run: () => Promise<void>) {
    if (process.env.EXPO_OS !== 'web') void run().catch(() => undefined)
}

function CounterCell({
    label,
    value,
    danger = false,
}: {
    readonly label: string
    readonly value: number
    readonly danger?: boolean
}) {
    const { theme, locale } = useApp()
    return (
        <View style={{ width: '48%', gap: 2 }}>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 12,
                }}>
                {label}
            </Text>
            <Text
                style={{
                    color: danger ? theme.danger : theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 22,
                    fontVariant: ['tabular-nums'],
                }}>
                {formatLocaleNumber(locale, value)}
            </Text>
        </View>
    )
}

/**
 * The publishing glance: the same project analytics projection Studio's
 * Performance page reads, over 7 or 30 days. Headline counters, one plain
 * bar per day, the busiest channels and the latest publications. A period
 * with nothing in it says so plainly instead of drawing empty charts.
 */
export function PerformanceScreen() {
    const { t, client, projectId, theme, connection, locale, expireSession } = useApp()
    const [days, setDays] = useState<7 | 30>(30)
    const [selectedDate, setSelectedDate] = useState<string | null>(null)
    const [selectedPublication, setSelectedPublication] = useState<string | null>(null)
    // M11: the summoning card's top edge, so the sheet opens from it.
    const [sheetOriginY, setSheetOriginY] = useState<number | null>(null)

    const loadAnalytics = useCallback(
        async (signal: AbortSignal): Promise<ProjectAnalytics> => {
            if (client === null || projectId === null) {
                throw new Error('unavailable')
            }
            return getProjectAnalytics(client, projectId, { days, signal })
        },
        [client, projectId, days]
    )
    const analytics = useCachedQuery(
        projectId === null ? null : queryKeys.analytics(projectId, days),
        loadAnalytics
    )
    const loadRecent = useCallback(
        async (signal: AbortSignal): Promise<PublicationsPage> => {
            if (client === null || projectId === null) return { publications: [], nextCursor: null }
            return listPublicationsPage(client, projectId, {
                limit: 5,
                sort: 'updated_desc',
                state: 'published',
                signal,
            })
        },
        [client, projectId]
    )
    const loadEngagement = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) throw new Error('unavailable')
            return getProjectEngagement(client, projectId, { days, signal })
        },
        [client, projectId, days]
    )
    const engagement = useCachedQuery(
        projectId === null ? null : queryKeys.engagement(projectId, days),
        loadEngagement
    )
    const recent = useCachedQuery(
        projectId === null ? null : queryKeys.recentPublished(projectId),
        loadRecent
    )
    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannels(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelList = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        loadChannels
    )
    const avatarByChannelId = useMemo(() => {
        const map = new Map(
            (channelList.data ?? []).map(channel => [
                channel.id,
                channelAvatarSource({
                    channelId: channel.id,
                    imageUrl: channelImageUrl(channel),
                    serverUrl: connection?.serverUrl ?? null,
                    credentials: connection?.credentials ?? null,
                }),
            ])
        )
        return map
    }, [channelList.data, connection])

    useEffect(() => {
        if (isAuthenticationError(analytics.error)) void expireSession()
        if (isAuthenticationError(recent.error)) void expireSession()
        if (isAuthenticationError(engagement.error)) void expireSession()
    }, [analytics.error, recent.error, engagement.error, expireSession])

    const report = analytics.data ?? null
    const counters: DeliveryCounters | null = report === null ? null : deliveryCounters(report)
    const empty = counters !== null && isEmptyDeliveryReport(counters)
    const daily = useMemo(() => (report === null ? [] : deliveryDays(report)), [report])
    const interactionReport = engagement.data ?? null
    const unmeasured = interactionReport !== null && engagementIsUnmeasured(interactionReport)
    const interactionRows = useMemo(
        () => (interactionReport === null ? [] : interactionWeeks(interactionReport)),
        [interactionReport]
    )
    const peakInteractions = Math.max(1, ...interactionRows.map(week => week.interactions))
    const destinations = useMemo(
        () => (report === null ? [] : deliveryDestinations(report)),
        [report]
    )
    const incomplete = report !== null && deliveryCoverageIncomplete(report.coverage)
    const maximum = Math.max(1, ...daily.map(day => day.published + day.failed + day.ambiguous))
    const selectedDay = daily.find(day => day.date === selectedDate) ?? daily.at(-1) ?? null
    const recentPublications = recent.data?.publications ?? []
    const selectedItem =
        selectedPublication === null
            ? null
            : (recentPublications.find(item => item.id === selectedPublication) ?? null)
    const error =
        analytics.error === null ? null : isTimeoutError(analytics.error) ? 'timeout' : 'error'

    const refreshAll = useCallback(() => {
        void analytics.refresh()
        void engagement.refresh()
        void recent.refresh()
    }, [analytics, engagement, recent])

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 32,
                    gap: 20,
                }}
                refreshControl={
                    <RefreshControl
                        refreshing={analytics.isRefreshing || recent.isRefreshing}
                        onRefresh={refreshAll}
                        tintColor={theme.action}
                    />
                }>
                <TitleRow title={t('performance_title')} />
                <Segmented
                    label={t('delivery_results_heading')}
                    value={String(days)}
                    onChange={value => {
                        setSelectedDate(null)
                        setDays(value === '7' ? 7 : 30)
                    }}
                    options={[
                        {
                            value: '7',
                            label: deliveryPeriodLabel(locale, 7, t('delivery_period_days')),
                        },
                        {
                            value: '30',
                            label: deliveryPeriodLabel(locale, 30, t('delivery_period_days')),
                        },
                    ]}
                />

                {report === null ? (
                    analytics.isLoading || error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={
                                error === 'timeout'
                                    ? t('request_timeout')
                                    : t('performance_load_failed')
                            }
                            onRetry={() => void analytics.refresh()}
                        />
                    )
                ) : empty ? (
                    <View
                        style={{
                            alignItems: 'center',
                            paddingVertical: 32,
                            paddingHorizontal: 8,
                            gap: 10,
                        }}>
                        <Text
                            accessibilityRole="header"
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 17,
                                textAlign: 'center',
                            }}>
                            {t('delivery_empty')}
                        </Text>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                textAlign: 'center',
                            }}>
                            {t('delivery_empty_description')}
                        </Text>
                    </View>
                ) : (
                    <>
                        {counters !== null ? (
                            <View style={{ gap: 6 }}>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                                    <CounterCell
                                        label={t('delivery_published')}
                                        value={counters.published}
                                    />
                                    {interactionReport === null || unmeasured ? null : (
                                        <CounterCell
                                            label={t('performance_interactions')}
                                            value={interactionReport.interactionTotal}
                                        />
                                    )}
                                    {counters.failed > 0 ? (
                                        <CounterCell
                                            label={t('delivery_failed')}
                                            value={counters.failed}
                                            danger
                                        />
                                    ) : null}
                                    {counters.ambiguous > 0 ? (
                                        <CounterCell
                                            label={t('delivery_ambiguous')}
                                            value={counters.ambiguous}
                                        />
                                    ) : null}
                                    {counters.retries > 0 ? (
                                        <CounterCell
                                            label={t('delivery_retries')}
                                            value={counters.retries}
                                        />
                                    ) : null}
                                </View>
                                {incomplete ? (
                                    <Text
                                        numberOfLines={2}
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 12,
                                            lineHeight: 17,
                                        }}>
                                        {t('delivery_incomplete')}
                                    </Text>
                                ) : null}
                            </View>
                        ) : null}

                        <View style={{ gap: 8 }}>
                            <Text
                                accessibilityRole="header"
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 12,
                                }}>
                                {t('delivery_daily')}
                            </Text>
                            <View
                                accessibilityLabel={t('delivery_daily')}
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'flex-end',
                                    gap: 2,
                                    height: chartHeight,
                                }}>
                                {daily.map(day => {
                                    const selected = selectedDay?.date === day.date
                                    const segment = (count: number) =>
                                        count > 0 ? Math.max(3, (count / maximum) * chartHeight) : 0
                                    return (
                                        <Pressable
                                            key={day.date}
                                            accessibilityRole="button"
                                            accessibilityLabel={deliveryDayLabel(
                                                locale,
                                                t('delivery_day_label'),
                                                day.date,
                                                day.published,
                                                day.failed,
                                                day.ambiguous
                                            )}
                                            accessibilityState={{ selected }}
                                            onPress={() => {
                                                nativeHaptic(() => Haptics.selectionAsync())
                                                setSelectedDate(day.date)
                                            }}
                                            style={{
                                                flex: 1,
                                                height: chartHeight,
                                                justifyContent: 'flex-end',
                                                opacity:
                                                    selectedDay === null || selected ? 1 : 0.45,
                                            }}>
                                            <View
                                                style={{
                                                    height: segment(day.ambiguous),
                                                    backgroundColor: theme.attention,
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
                                        </Pressable>
                                    )
                                })}
                            </View>
                            {selectedDay !== null ? (
                                <Text
                                    accessibilityLiveRegion="polite"
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {deliveryDayLabel(
                                        locale,
                                        t('delivery_day_label'),
                                        selectedDay.date,
                                        selectedDay.published,
                                        selectedDay.failed,
                                        selectedDay.ambiguous
                                    )}
                                </Text>
                            ) : null}
                        </View>

                        {interactionReport === null ? null : (
                            <View style={{ gap: 8 }}>
                                <Text
                                    accessibilityRole="header"
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 12,
                                    }}>
                                    {t('performance_interactions')}
                                </Text>
                                {unmeasured ? (
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                            lineHeight: 18,
                                        }}>
                                        {t('performance_not_collected')}
                                    </Text>
                                ) : (
                                    <View
                                        accessibilityLabel={t('performance_interactions')}
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'flex-end',
                                            gap: 2,
                                            height: 64,
                                        }}>
                                        {interactionRows.map(week => (
                                            <View
                                                key={week.start}
                                                style={{
                                                    flex: 1,
                                                    height: Math.max(
                                                        3,
                                                        (week.interactions / peakInteractions) * 64
                                                    ),
                                                    backgroundColor: theme.published,
                                                }}
                                            />
                                        ))}
                                    </View>
                                )}
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 12,
                                        lineHeight: 17,
                                    }}>
                                    {t('performance_collection_note')}
                                </Text>
                            </View>
                        )}

                        {destinations.length > 0 ? (
                            <View style={{ gap: 8 }}>
                                <Text
                                    accessibilityRole="header"
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 12,
                                    }}>
                                    {t('delivery_by_destination')}
                                </Text>
                                <View
                                    style={{
                                        backgroundColor: theme.surface,
                                        borderRadius: RADIUS_MD,
                                        borderCurve: 'continuous',
                                        overflow: 'hidden',
                                    }}>
                                    {destinations.map((destination, index) => (
                                        <View
                                            key={`${destination.channelId ?? destination.provider ?? 'unknown'}-${index}`}
                                            style={{
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                gap: 12,
                                                paddingHorizontal: 12,
                                                paddingVertical: 10,
                                                borderTopWidth: index === 0 ? 0 : 1,
                                                borderTopColor: theme.border,
                                            }}>
                                            <Text
                                                numberOfLines={1}
                                                style={{
                                                    flex: 1,
                                                    color: theme.ink,
                                                    fontFamily: fontFor(500, locale),
                                                    fontSize: 14,
                                                    ...contentTextStyle(
                                                        destination.name ??
                                                            destination.provider ??
                                                            ''
                                                    ),
                                                }}>
                                                {destination.name ?? destination.provider ?? ''}
                                            </Text>
                                            {destination.failed > 0 ? (
                                                <Text
                                                    style={{
                                                        color: theme.danger,
                                                        fontFamily: fontFor(500, locale),
                                                        fontSize: 13,
                                                        fontVariant: ['tabular-nums'],
                                                    }}>
                                                    {formatLocaleNumber(locale, destination.failed)}
                                                </Text>
                                            ) : null}
                                            <Text
                                                style={{
                                                    color: theme.ink,
                                                    fontFamily: fontFor(600, locale),
                                                    fontSize: 14,
                                                    fontVariant: ['tabular-nums'],
                                                }}>
                                                {formatLocaleNumber(locale, destination.published)}
                                            </Text>
                                        </View>
                                    ))}
                                </View>
                            </View>
                        ) : null}
                    </>
                )}

                {recentPublications.length > 0 ? (
                    <View style={{ gap: 8 }}>
                        <Text
                            accessibilityRole="header"
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(600, locale),
                                fontSize: 12,
                            }}>
                            {t('overview_recent_publications')}
                        </Text>
                        <View
                            style={{
                                backgroundColor: theme.surface,
                                borderRadius: RADIUS_MD,
                                borderCurve: 'continuous',
                                overflow: 'hidden',
                            }}>
                            {recentPublications.map(item => (
                                <PublicationCard
                                    key={item.id}
                                    item={item}
                                    onPress={(_pressed, originY) => {
                                        setSelectedPublication(item.id)
                                        setSheetOriginY(originY)
                                    }}
                                    channelImageSource={
                                        avatarByChannelId.get(item.channelId) ?? null
                                    }
                                />
                            ))}
                        </View>
                    </View>
                ) : null}
            </ScrollView>

            {selectedItem !== null ? (
                <PublicationSheet
                    key={selectedItem.id}
                    item={selectedItem}
                    onClose={() => {
                        setSelectedPublication(null)
                        setSheetOriginY(null)
                        if (projectId !== null) invalidateProjectQueries(projectId)
                    }}
                    onChanged={async () => {
                        if (projectId !== null) invalidateProjectQueries(projectId)
                        return true
                    }}
                    originY={sheetOriginY}
                />
            ) : null}
        </Screen>
    )
}
