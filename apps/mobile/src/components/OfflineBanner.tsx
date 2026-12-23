import { useSyncExternalStore } from 'react'
import { Pressable, Text, View } from 'react-native'

import { invalidateProjectQueries } from '../lib/query-cache'
import { reachability } from '../lib/reachability'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'

/** One line while the server does not answer: what is on screen may be old. */
export function OfflineBanner() {
    const { t, theme, locale, projectId } = useApp()
    const unreachable = useSyncExternalStore(
        reachability.subscribe,
        reachability.isUnreachable,
        reachability.isUnreachable
    )
    if (!unreachable) return null
    return (
        <View
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 8,
                backgroundColor: theme.recessed,
            }}>
            <Text
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                    lineHeight: 18,
                }}>
                {t('offline_banner')}
            </Text>
            <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                    if (projectId !== null) invalidateProjectQueries(projectId)
                }}
                style={({ pressed }) => ({ paddingVertical: 6, opacity: pressed ? 0.6 : 1 })}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 13,
                        textDecorationLine: 'underline',
                    }}>
                    {t('retry')}
                </Text>
            </Pressable>
        </View>
    )
}
