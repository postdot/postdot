import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { collectPostResults, isAuthenticationError, isTimeoutError } from '../../lib/api'
import { formatDateTime, formatLocaleNumber } from '../../lib/dates'
import { readingRefusal } from '../../lib/full-report'
import type { PostReading, PostResult } from '../../lib/post-results'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { showToast } from '../Toast'
import { Note } from './panels'

/** The last numbers of a post on one channel, or of an account, and the way to read them again. */
export function ReportRow({
    name,
    detail,
    provider,
    observations,
    results,
    readAt,
    reconnect,
    subject,
    canRefresh,
    onOpen,
    onReconnect,
}: {
    readonly name: string
    /** What stands beside the name, such as the day a post went out. */
    readonly detail?: string
    /** Null where the network reports nothing. */
    readonly provider: string | null
    /** Null while they are not known, because they could not be read. */
    readonly observations: readonly PostReading[] | null
    readonly results: readonly PostResult[]
    readonly readAt: number | null
    readonly reconnect: boolean
    readonly subject: { readonly channelId: string; readonly publicationId?: string }
    readonly canRefresh: boolean
    readonly onOpen?: () => void
    readonly onReconnect: () => void
}) {
    const { say, t, client, projectId, theme, locale, projectTimeZone, expireSession } = useApp()
    const [refreshing, setRefreshing] = useState(false)
    const refusal =
        provider === null || observations === null ? null : readingRefusal(provider, observations)
    const mustReconnect = reconnect || refusal === 'performance_reconnect_for_insights'

    async function refresh() {
        if (client === null || projectId === null || provider === null || refreshing) return
        setRefreshing(true)
        try {
            // The page reads itself again after a write.
            await collectPostResults(client, projectId, provider, subject)
        } catch (error) {
            if (isAuthenticationError(error)) return void expireSession()
            showToast(
                isTimeoutError(error) ? t('request_timeout') : say('performance_refresh_failed')
            )
        } finally {
            setRefreshing(false)
        }
    }

    const word: StudioMessageKey | null =
        provider === null
            ? studioKey('performance_status_not_supported')
            : observations === null
              ? studioKey('performance_read_failed')
              : (refusal ?? (results.length === 0 ? studioKey('performance_no_reading_yet') : null))
    const status = mustReconnect
        ? null
        : word !== null
          ? say(word)
          : readAt === null
            ? null
            : say('performance_updated_at', {
                  date: formatDateTime(locale, readAt, projectTimeZone),
              })
    return (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
            <Pressable
                accessibilityRole={onOpen === undefined ? undefined : 'button'}
                disabled={onOpen === undefined}
                onPress={onOpen}
                style={({ pressed }) => ({
                    flex: 1,
                    gap: 6,
                    paddingStart: 16,
                    paddingEnd: 8,
                    paddingVertical: 12,
                    backgroundColor: pressed ? theme.recessed : 'transparent',
                })}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                    <Text
                        numberOfLines={1}
                        style={{
                            flexShrink: 1,
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                            ...contentTextStyle(name),
                        }}>
                        {name}
                    </Text>
                    {detail === undefined ? null : <Note>{detail}</Note>}
                </View>
                {results.length === 0 ? null : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 }}>
                        {results.map(({ key, label, value }) => (
                            <View
                                key={key}
                                accessible
                                accessibilityLabel={`${say(label)}: ${formatLocaleNumber(locale, value)}`}
                                style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}>
                                <Note>{say(label)}</Note>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 14,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {formatLocaleNumber(locale, value)}
                                </Text>
                            </View>
                        ))}
                    </View>
                )}
                {status === null ? null : <Note>{status}</Note>}
                {mustReconnect ? (
                    <>
                        <Note>{say('performance_reconnect_for_insights')}</Note>
                        <Text
                            accessibilityRole="button"
                            onPress={onReconnect}
                            style={{
                                alignSelf: 'flex-start',
                                paddingVertical: 6,
                                color: theme.accent,
                                fontFamily: fontFor(600, locale),
                                fontSize: 13,
                            }}>
                            {say('performance_reconnect_action')}
                        </Text>
                    </>
                ) : null}
            </Pressable>
            {canRefresh && provider !== null && !reconnect ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${say('performance_refresh')}: ${name}`}
                    accessibilityState={{ busy: refreshing }}
                    disabled={refreshing}
                    onPress={() => void refresh()}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS,
                        backgroundColor: pressed ? theme.recessed : 'transparent',
                    })}>
                    {refreshing ? (
                        <ActivityIndicator color={theme.muted} size="small" />
                    ) : (
                        <SolarIcon name="restart" color={theme.muted} size={18} />
                    )}
                </Pressable>
            ) : null}
        </View>
    )
}
