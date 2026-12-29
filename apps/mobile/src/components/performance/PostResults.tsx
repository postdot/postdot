import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View, type GestureResponderEvent } from 'react-native'
import Svg, { Circle, Polyline } from 'react-native-svg'

import {
    collectPostResults,
    isAuthenticationError,
    isTimeoutError,
    listProviderAnalytics,
} from '../../lib/api'
import { formatDateTime, formatLocaleNumber } from '../../lib/dates'
import {
    curvePoints,
    metricsHelp,
    postMetrics,
    postResults,
    postResultsState,
    type PostReading,
} from '../../lib/post-results'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { showToast } from '../Toast'
import { ErrorBanner } from '../ui'
import { Note } from './panels'

const curveHeight = 72

/**
 * What came back from a published post: its numbers, and the curve of the one that is pressed.
 * Nothing is asked of the network until somebody presses refresh: some of them bill each read.
 */
export function PostResults({
    projectId,
    channelId,
    publicationId,
    provider,
    canRefresh,
}: {
    readonly projectId: string
    readonly channelId: string
    readonly publicationId: string
    readonly provider: string
    readonly canRefresh: boolean
}) {
    const { say, t, client, theme, locale, projectTimeZone, expireSession } = useApp()
    const [opened, setOpened] = useState<string | null>(null)
    const [refreshing, setRefreshing] = useState(false)
    const query = useCachedQuery(
        queryKeys.postResults(projectId, publicationId),
        async (signal): Promise<readonly PostReading[]> =>
            client === null
                ? []
                : (
                      await listProviderAnalytics(client, projectId, provider, {
                          postdotEntityId: publicationId,
                          signal,
                      })
                  ).observations
    )
    const signedOut = isAuthenticationError(query.error)
    useEffect(() => {
        if (signedOut) void expireSession()
    }, [signedOut, expireSession])

    const observations = query.data ?? []
    const { results, readAt } = postResults(provider, observations)
    if (postMetrics[provider] === undefined || client === null) return null
    const state = postResultsState(canRefresh, observations, query.error)
    if (state === 'hidden') return null
    // Retry the saved readings only. Collecting new ones can cost the account money.
    if (state === 'retry')
        return (
            <ErrorBanner
                message={t('performance_load_failed')}
                onRetry={() => void query.refresh()}
            />
        )
    const chosen = results.find(({ key }) => key === opened)
    const newest = observations.reduce<PostReading | null>(
        (last, item) => (last === null || item.fetchedAt > last.fetchedAt ? item : last),
        null
    )
    const off =
        newest !== null &&
        ['disabled', 'not_authorized', 'blocked', 'not_configured'].includes(newest.availability)

    async function refresh() {
        if (client === null) return
        setRefreshing(true)
        try {
            await collectPostResults(client, projectId, provider, { channelId, publicationId })
            await query.refresh()
        } catch (error) {
            if (isAuthenticationError(error)) return void expireSession()
            showToast(
                isTimeoutError(error) ? t('request_timeout') : say('performance_refresh_failed')
            )
        } finally {
            setRefreshing(false)
        }
    }

    const note =
        results.length > 0 && readAt !== null
            ? say('performance_updated_at', {
                  date: formatDateTime(locale, readAt, projectTimeZone),
              })
            : query.error !== null
              ? t('performance_load_failed')
              : query.data === undefined
                ? t('common_loading')
                : off && metricsHelp[provider] !== undefined
                  ? say(metricsHelp[provider])
                  : say('performance_no_reading_yet')

    return (
        <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ flex: 1, gap: 2 }}>
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 15,
                        }}>
                        {say('performance_title')}
                    </Text>
                    <Note>{note}</Note>
                </View>
                {canRefresh ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('performance_refresh')}
                        accessibilityState={{ busy: refreshing }}
                        disabled={refreshing}
                        onPress={() => void refresh()}
                        style={({ pressed }) => ({
                            width: 44,
                            height: 44,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS,
                            backgroundColor: pressed ? theme.recessed : 'transparent',
                        })}>
                        {refreshing ? (
                            <ActivityIndicator color={theme.muted} size="small" />
                        ) : (
                            <SolarIcon name="restart" color={theme.muted} size={20} />
                        )}
                    </Pressable>
                ) : null}
            </View>
            {results.length === 0 ? null : (
                <View
                    // The numbers stand under the title; what a press colors goes a little beyond.
                    style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -12 }}>
                    {results.map(({ key, label, value }) => {
                        const selected = key === chosen?.key
                        return (
                            <Pressable
                                key={key}
                                accessibilityRole="button"
                                accessibilityLabel={`${say(label)}: ${formatLocaleNumber(locale, value)}`}
                                accessibilityHint={say('engagement_history')}
                                accessibilityState={{ selected, expanded: selected }}
                                onPress={() => setOpened(selected ? null : key)}
                                style={({ pressed }) => ({
                                    flexGrow: 1,
                                    minWidth: '30%',
                                    paddingHorizontal: 12,
                                    paddingVertical: 8,
                                    borderRadius: RADIUS,
                                    borderCurve: 'continuous',
                                    backgroundColor:
                                        selected || pressed ? theme.recessed : 'transparent',
                                })}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 22,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {formatLocaleNumber(locale, value)}
                                </Text>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 12,
                                    }}>
                                    {say(label)}
                                </Text>
                            </Pressable>
                        )
                    })}
                </View>
            )}
            {chosen === undefined ? null : chosen.readings.length < 2 ? (
                <Note>{say('engagement_single_snapshot')}</Note>
            ) : (
                <Curve
                    label={say(chosen.label)}
                    readings={chosen.readings}
                    timeZone={projectTimeZone}
                />
            )}
        </View>
    )
}

function Curve({
    label,
    readings,
    timeZone,
}: {
    readonly label: string
    readonly readings: Parameters<typeof curvePoints>[0]
    readonly timeZone: string | undefined
}) {
    const { say, theme, locale } = useApp()
    const [width, setWidth] = useState(0)
    /** The reading under the finger. It stays when the finger leaves. */
    const [touched, setTouched] = useState<number | null>(null)
    // The end of the line keeps its dot whole.
    const points = curvePoints(readings, Math.max(0, width - 8), curveHeight - 8)
    const held = touched === null ? undefined : readings[touched]
    const dot = held === undefined ? points.at(-1) : points[touched!]
    const read = ({ nativeEvent }: GestureResponderEvent) => {
        const away = points.map(({ x }) => Math.abs(x + 4 - nativeEvent.locationX))
        if (away.length > 0) setTouched(away.indexOf(Math.min(...away)))
    }
    const day = (at: number) => formatDateTime(locale, at, timeZone)
    return (
        <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={say('engagement_chart_readings', {
                metric: label,
                count: readings.length,
            })}
            // Time runs to the right in every language, as in the other charts.
            style={{ gap: 6, direction: 'ltr' }}
            onStartShouldSetResponder={() => true}
            onResponderGrant={read}
            onResponderMove={read}
            onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
            {/* Where the finger is counts from the curve, not from what is drawn in it. */}
            <Svg width={width} height={curveHeight} pointerEvents="none">
                <Polyline
                    points={points.map(({ x, y }) => `${x + 4},${y + 4}`).join(' ')}
                    fill="none"
                    stroke={theme.published}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                />
                {dot === undefined ? null : (
                    <Circle cx={dot.x + 4} cy={dot.y + 4} r={4} fill={theme.published} />
                )}
            </Svg>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                {held === undefined ? (
                    <>
                        <Note>{day(readings[0]!.at)}</Note>
                        <Note>{day(readings.at(-1)!.at)}</Note>
                    </>
                ) : (
                    <Note>{`${day(held.at)}: ${formatLocaleNumber(locale, held.value)}`}</Note>
                )}
            </View>
        </View>
    )
}
