import { useEffect, useSyncExternalStore } from 'react'
import { AccessibilityInfo, Pressable, Text } from 'react-native'
import Animated, { FadeInDown, FadeOutDown, useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { SolarIcon } from './Icon'

const SHOWN_FOR = 3_000
/** Long enough to read it, change one's mind and reach the button. */
const SHOWN_WITH_ACTION_FOR = 7_000

export interface ToastAction {
    readonly label: string
    readonly run: () => void
}

let current: { readonly text: string; readonly action?: ToastAction } | null = null
const listeners = new Set<() => void>()

function publish(next: typeof current): void {
    current = next
    for (const listener of listeners) listener()
}

/** Confirms what was just done, wherever the person lands after it. */
export function showToast(text: string, action?: ToastAction): void {
    publish(action === undefined ? { text } : { text, action })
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
        const timer = setTimeout(
            () => publish(null),
            toast.action === undefined ? SHOWN_FOR : SHOWN_WITH_ACTION_FOR
        )
        return () => clearTimeout(timer)
    }, [toast])
    if (toast === null) return null
    return (
        <Animated.View
            pointerEvents={toast.action === undefined ? 'none' : 'auto'}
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
                    flex: 1,
                    color: theme.background,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                }}>
                {toast.text}
            </Text>
            {toast.action === undefined ? null : (
                <Pressable
                    accessibilityRole="button"
                    hitSlop={14}
                    onPress={() => {
                        toast.action?.run()
                        publish(null)
                    }}
                    style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                    <Text
                        style={{
                            color: theme.background,
                            fontFamily: fontFor(600, locale),
                            fontSize: 14,
                            textDecorationLine: 'underline',
                        }}>
                        {toast.action.label}
                    </Text>
                </Pressable>
            )}
        </Animated.View>
    )
}
