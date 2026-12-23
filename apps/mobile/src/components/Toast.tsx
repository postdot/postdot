import { useEffect, useSyncExternalStore } from 'react'
import { AccessibilityInfo, Text } from 'react-native'
import Animated, { FadeInDown, FadeOutDown, useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { SolarIcon } from './Icon'

const SHOWN_FOR = 3_000

let current: { readonly text: string } | null = null
const listeners = new Set<() => void>()

function publish(next: typeof current): void {
    current = next
    for (const listener of listeners) listener()
}

/** Confirms what was just done, wherever the person lands after it. */
export function showToast(text: string): void {
    publish({ text })
    AccessibilityInfo.announceForAccessibility(text)
}

export function ToastHost() {
    const { theme, locale } = useApp()
    const insets = useSafeAreaInsets()
    const reducedMotion = useReducedMotion()
    const toast = useSyncExternalStore(
        listener => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        () => current,
        () => current
    )
    useEffect(() => {
        if (toast === null) return
        const timer = setTimeout(() => publish(null), SHOWN_FOR)
        return () => clearTimeout(timer)
    }, [toast])
    if (toast === null) return null
    return (
        <Animated.View
            pointerEvents="none"
            {...(reducedMotion
                ? {}
                : { entering: FadeInDown.duration(180), exiting: FadeOutDown.duration(140) })}
            style={{
                position: 'absolute',
                start: 16,
                end: 16,
                bottom: insets.bottom + 72,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: 48,
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderRadius: RADIUS_SM,
                borderCurve: 'continuous',
                backgroundColor: theme.ink,
            }}>
            <SolarIcon name="check" color={theme.background} size={18} />
            <Text
                style={{
                    flexShrink: 1,
                    color: theme.background,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                }}>
                {toast.text}
            </Text>
        </Animated.View>
    )
}
