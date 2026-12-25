import { exportProjectPerformanceCsv, type TopPublications } from '@postdot/client'
import { delta, engagementComparisonIsHonest } from '@postdot/core'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { SolarIcon } from '../components/Icon'
import {
    ChannelResults,
    Figures,
    Note,
    Panel,
    TopPosts,
    WhenItLands,
    type Figure,
} from '../components/performance/panels'
import { WorkspaceResults } from '../components/performance/WorkspaceResults'
import { ActionButton } from '../components/primitives/ActionButton'
import { Menu } from '../components/primitives/Menu'
import { channelPicture } from '../components/primitives/menu-types'
import { showToast } from '../components/Toast'
import { ErrorBanner, LoadingRow, Screen, Segmented } from '../components/ui'
import {
    getBestTimeMatrix,
    getProjectAnalytics,
    getProjectEngagement,
    isAuthenticationError,
    isTimeoutError,
    listChannels,
    listProjectInboxPage,
    listTopPublications,
    type PerformanceQuery,
    unwrap,
} from '../lib/api'
import {
    channelResults,
    deliveryCounters,
    deliveryCoverageIncomplete,
    deliveryDayLabel,
    deliveryDays,
    deliveryDestinations,
    deliveryPeriodLabel,
    engagementIsUnmeasured,
    interactionWeeks,
    isEmptyDeliveryReport,
    previousDeliveryRange,
    type DeliveryDay,
} from '../lib/performance'
import { queryCache, queryKeys } from '../lib/query-cache'
import { saveCsv } from '../lib/share'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const chartHeight = 96
const PERIODS = ['7', '30', '90'] as const
const TOP_POSTS = 5

/** One bar per day; a press reads it out. The newest day is on the right in every language. */
function DailyBars({ days }: { readonly days: readonly DeliveryDay[] }) {
    const { t, theme, locale } = useApp()
    const [selectedDate, setSelectedDate] = useState<string | null>(null)
    const maximum = Math.max(1, ...days.map(day => day.published + day.failed + day.ambiguous))
    const selectedDay = days.find(day => day.date === selectedDate) ?? days.at(-1) ?? null
    const label = (day: DeliveryDay) =>
        deliveryDayLabel(
            locale,
            t('delivery_day_label'),
            day.date,
            day.published,
            day.failed,
            day.ambiguous
        )
    const segment = (count: number) =>
        count > 0 ? Math.max(3, (count / maximum) * chartHeight) : 0
    return (
        <>
            <View
                accessibilityLabel={t('delivery_daily')}
                style={{
                    direction: 'ltr',
                    flexDirection: 'row',
                    alignItems: 'flex-end',
                    gap: days.length > 31 ? 1 : 2,
                    height: chartHeight,
                }}>
                {days.map(day => {
                    const selected = selectedDay?.date === day.date
                    return (
                        <Pressable
                            key={day.date}
                            accessibilityRole="button"
                            accessibilityLabel={label(day)}
                            accessibilityState={{ selected }}
                            onPress={() => {
                                if (process.env.EXPO_OS !== 'web')
                                    void Haptics.selectionAsync().catch(() => undefined)
                                setSelectedDate(day.date)
                            }}
                            style={{
                                flex: 1,
                                height: chartHeight,
                                justifyContent: 'flex-end',
                                opacity: selected ? 1 : 0.55,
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
                            {day.published + day.failed + day.ambiguous === 0 ? (
                                <View style={{ height: 2, backgroundColor: theme.border }} />
                            ) : null}
                        </Pressable>
                    )
                })}
            </View>
            {selectedDay === null ? null : (
                <View accessibilityLiveRegion="polite">
                    <Note>{label(selectedDay)}</Note>
                </View>
            )}
        </>
    )
}

/** Interactions of each week of the period, from the readings somebody collected. */
function WeeklyInteractions({
    weeks,
}: {
    readonly weeks: readonly { readonly start: string; readonly interactions: number }[]
}) {
    const { theme } = useApp()
    const peak = Math.max(1, ...weeks.map(({ interactions }) => interactions))
    return (
        <View
            style={{
                direction: 'ltr',
                flexDirection: 'row',
                alignItems: 'flex-end',
                gap: 4,
                height: 64,
            }}>
            {weeks.map(week => (
                <View
                    key={week.start}
                    style={{
                        flex: 1,
                        // One week alone is a bar too, not a wall.
                        maxWidth: 48,
                        height: Math.max(3, (week.interactions / peak) * 64),
                        borderRadius: RADIUS,
                        backgroundColor: theme.published,
                    }}
                />
            ))}
        </View>
    )
}

/**
 * Did we show up, what worked, where, and when: the questions of Studio's Performance page, in
 * the order a phone reads them. Publishing is recorded as it happens; what came back is only
 * as recent as the last collection, so a number nobody measured is left out.
 */
export function PerformanceScreen() {
    const { t, say, client, projectId, projectTimeZone, theme, locale } = useApp()
    const { expireSession, openPublication, projects, setProjectId } = useApp()
    const router = useRouter()
    const [days, setDays] = useState<(typeof PERIODS)[number]>('30')
    const [channelId, setChannelId] = useState<string | null>(null)
    /** Every project of the workspace, in place of this one. */
    const [everything, setEverything] = useState(false)
    const [timedChannelId, setTimedChannelId] = useState<string | null>(null)

    const period: PerformanceQuery = {
        days: Number(days),
        ...(channelId === null ? {} : { channelId }),
    }
    /** One read of this page, kept by what it asks for. */
    function useRead<T>(
        part: string,
        span: number | string,
        channel: string | null,
        read: (signal: AbortSignal) => Promise<T>
    ) {
        const wanted = client !== null && projectId !== null
        return useCachedQuery(
            wanted ? queryKeys.performance(projectId, part, span, channel) : null,
            useCallback(
                async (signal: AbortSignal) => read(signal),
                // The key says everything the read depends on.
                [part, span, channel, client, projectId]
            )
        )
    }
    const project = projectId ?? ''
    const analytics = useRead('delivery', days, channelId, signal =>
        getProjectAnalytics(client!, project, { ...period, signal })
    )
    const engagement = useRead('engagement', days, channelId, signal =>
        getProjectEngagement(client!, project, { ...period, signal })
    )
    const top = useRead<TopPublications>('top', days, channelId, signal =>
        listTopPublications(client!, project, { ...period, limit: TOP_POSTS, signal })
    )
    const report = analytics.data ?? null
    const before = report === null ? null : previousDeliveryRange(report.range)
    // The period ends now, so its bounds move with every read. By the hour, one comparison lasts.
    const beforeKey = `before-${days}-${before === null ? '' : Math.floor(before.from / 3_600_000)}`
    const earlier = useRead(beforeKey, days, channelId, async signal => {
        if (before === null) return null
        const window = { ...before, ...(channelId === null ? {} : { channelId }), signal }
        const [delivery, response] = await Promise.all([
            getProjectAnalytics(client!, project, window),
            getProjectEngagement(client!, project, window),
        ])
        return { delivery, response }
    })
    const waiting = useRead('waiting', 'now', null, signal =>
        listProjectInboxPage(client!, project, { limit: 1, signal })
    )
    const channels = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        useCallback(
            async (signal: AbortSignal) =>
                client === null || projectId === null
                    ? []
                    : listChannels(client, projectId, signal),
            [client, projectId]
        )
    )

    const response = engagement.data ?? null
    const measured = response !== null && !engagementIsUnmeasured(response)
    /** Channels whose posts were measured, the most measured first. */
    const timed = [...(response?.channels ?? [])]
        .filter(channel => channel.measuredPublications > 0)
        .sort((one, two) => two.measuredPublications - one.measuredPublications)
    const timedChannel =
        timed.find(channel => channel.channelId === timedChannelId) ?? timed[0] ?? null
    const matrix = useRead('hours', 'all', timedChannel?.channelId ?? null, async signal =>
        timedChannel === null
            ? null
            : getBestTimeMatrix(client!, project, timedChannel.channelId, signal)
    )

    const failures = [analytics, engagement, top, earlier, waiting, matrix].map(
        query => query.error
    )
    const signedOut = failures.some(isAuthenticationError)
    useEffect(() => {
        if (signedOut) void expireSession()
    }, [signedOut, expireSession])

    const counters = report === null ? null : deliveryCounters(report)
    const empty = counters !== null && isEmptyDeliveryReport(counters) && !measured
    const nameOf = (id: string) => channels.data?.find(channel => channel.id === id)?.name ?? id
    const incomplete = report !== null && deliveryCoverageIncomplete(report.coverage)
    const previous = earlier.data ?? null
    const results = report === null ? [] : channelResults(deliveryDestinations(report), response)

    const figures: Figure[] = []
    if (counters !== null) {
        const comparable =
            previous !== null &&
            !incomplete &&
            !deliveryCoverageIncomplete(previous.delivery.coverage)
        figures.push({
            label: t('delivery_published'),
            value: counters.published,
            change: delta({
                current: counters.published,
                previous: previous === null ? 0 : deliveryCounters(previous.delivery).published,
                comparable,
            }),
        })
        if (measured)
            figures.push({
                label: t('performance_interactions'),
                value: response.interactionTotal,
                change: delta({
                    current: response.interactionTotal,
                    previous: previous?.response.interactionTotal ?? 0,
                    comparable:
                        comparable &&
                        before !== null &&
                        engagementComparisonIsHonest(previous.response, before),
                }),
            })
        if (measured && response.reachTotal !== null)
            figures.push({ label: say('performance_reach'), value: response.reachTotal })
        const unanswered = waiting.data?.unrepliedCount ?? 0
        if (unanswered > 0)
            figures.push({
                label: say('inbox_unreplied_tab'),
                value: unanswered,
                onPress: () => router.navigate('/(tabs)/inbox'),
            })
        const troubled = counters.failed + counters.ambiguous
        if (troubled > 0)
            figures.push({ label: say('nav_needs_attention'), value: troubled, tone: 'danger' })
    }

    const workspaceId = projects.find(({ id }) => id === projectId)?.workspaceId ?? null
    const refreshAll = () => {
        if (everything && workspaceId !== null)
            queryCache.invalidate(queryKeys.workspaceResults(workspaceId, days))
        for (const query of [analytics, engagement, top, earlier, waiting, matrix])
            void query.refresh()
    }
    const channelOptions = channels.data ?? []
    const pictureOf = (id: string) =>
        channelPicture({
            ...channelOptions.find(channel => channel.id === id),
            id,
            name: nameOf(id),
        })
    const several =
        workspaceId !== null &&
        projects.filter(project => project.workspaceId === workspaceId).length > 1
    const scope = everything
        ? say('nav_all_projects')
        : channelId === null
          ? say('delivery_all_destinations')
          : nameOf(channelId)
    const [exporting, setExporting] = useState(false)
    async function exportCsv() {
        if (client === null || report === null || exporting) return
        setExporting(true)
        try {
            const { csv, filename } = unwrap(
                await exportProjectPerformanceCsv(client, project, {
                    from: report.range.from,
                    to: report.range.to,
                    ...(channelId === null ? {} : { channelId }),
                })
            )
            if (await saveCsv(filename, csv)) showToast(say('performance_export_done'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('performance_export_failed'))
        } finally {
            setExporting(false)
        }
    }
    const choose = (channel: string | null) => {
        setEverything(false)
        setChannelId(channel)
    }

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 40,
                    gap: 28,
                }}
                refreshControl={
                    <RefreshControl
                        refreshing={analytics.isRefreshing}
                        onRefresh={refreshAll}
                        tintColor={theme.action}
                    />
                }>
                <View style={{ gap: 8 }}>
                    <Segmented
                        label={t('delivery_results_heading')}
                        value={days}
                        onChange={setDays}
                        options={PERIODS.map(value => ({
                            value,
                            label: deliveryPeriodLabel(
                                locale,
                                Number(value),
                                t('delivery_period_days')
                            ),
                        }))}
                    />
                    {channelOptions.length < 2 && !several ? null : (
                        <Menu
                            label={say('delivery_destination')}
                            groups={[
                                [
                                    {
                                        id: 'all',
                                        icon: 'layers' as const,
                                        label: say('delivery_all_destinations'),
                                        selected: !everything && channelId === null,
                                        onPress: () => choose(null),
                                    },
                                    ...channelOptions.map(({ id }) => ({
                                        id,
                                        label: nameOf(id),
                                        picture: pictureOf(id),
                                        selected: !everything && id === channelId,
                                        onPress: () => choose(id),
                                    })),
                                ],
                                ...(several
                                    ? [
                                          [
                                              {
                                                  id: 'projects',
                                                  icon: 'folder' as const,
                                                  label: say('nav_all_projects'),
                                                  selected: everything,
                                                  onPress: () => setEverything(true),
                                              },
                                          ],
                                      ]
                                    : []),
                            ]}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                                minHeight: 44,
                            }}>
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 14,
                                    ...contentTextStyle(scope),
                                }}>
                                {scope}
                            </Text>
                            <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                        </Menu>
                    )}
                </View>

                {everything && workspaceId !== null ? (
                    <WorkspaceResults
                        workspaceId={workspaceId}
                        days={days}
                        onOpen={id => {
                            choose(null)
                            void setProjectId(id)
                        }}
                    />
                ) : report === null ? (
                    analytics.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={
                                isTimeoutError(analytics.error)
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
                        <View style={{ gap: 8 }}>
                            <Figures figures={figures} />
                            {incomplete ? <Note>{t('delivery_incomplete')}</Note> : null}
                        </View>
                        <Panel title={t('delivery_daily')}>
                            <DailyBars days={deliveryDays(report)} />
                        </Panel>
                        {!measured || top.data === undefined || top.data === null ? null : (
                            <TopPosts
                                top={top.data}
                                timeZone={projectTimeZone}
                                onOpen={publicationId => openPublication(project, publicationId)}
                            />
                        )}
                        {response === null ? null : (
                            <Panel
                                title={say('performance_engagement_over_time')}
                                note={t('performance_collection_note')}>
                                {measured ? (
                                    <WeeklyInteractions weeks={interactionWeeks(response)} />
                                ) : (
                                    <Note>{t('performance_not_collected')}</Note>
                                )}
                            </Panel>
                        )}
                        {results.length === 0 ? null : (
                            <ChannelResults
                                title={say('performance_where_it_went_heading')}
                                channels={results}
                            />
                        )}
                        {timedChannel === null ? null : (
                            <WhenItLands
                                key={timedChannel.channelId}
                                matrix={matrix.data ?? null}
                                channelName={nameOf(timedChannel.channelId)}
                                {...(timed.length < 2
                                    ? {}
                                    : {
                                          channels: timed.map(({ channelId: id }) => ({
                                              id,
                                              label: nameOf(id),
                                              picture: pictureOf(id),
                                              selected: id === timedChannel?.channelId,
                                              onPress: () => setTimedChannelId(id),
                                          })),
                                      })}
                            />
                        )}
                        <ActionButton
                            variant="secondary"
                            label={
                                exporting
                                    ? say('performance_export_pending')
                                    : say('performance_export_csv')
                            }
                            loading={exporting}
                            disabled={exporting || report === null}
                            onPress={() => void exportCsv()}
                        />
                    </>
                )}
            </ScrollView>
        </Screen>
    )
}
