import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from 'react'
import {
    AccessibilityInfo,
    findNodeHandle,
    Keyboard,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    Text,
    useWindowDimensions,
    View,
} from 'react-native'
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSpring,
    withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS_SHEET } from '../../lib/theme'
import { sheetDragOffset, sheetOpenOffset, sheetSpring, shouldDismissSheet } from './sheet-dismiss'

const HIDDEN_OFFSET = 1200

/**
 * Native-feeling modal sheet: dimmed backdrop, spring slide-up,
 * drag-to-dismiss from the grabber header, tap-outside dismiss, and
 * scrollable content capped at 88 percent of the screen height so a
 * long picker (21 languages) scrolls inside the sheet itself.
 */
export function BottomSheet({
    visible,
    onClose,
    title,
    canDismiss,
    onCloseRequest,
    scrollToEndOnOpen,
    originY,
    children,
}: {
    readonly visible: boolean
    readonly onClose: () => void
    readonly title?: string
    /**
     * Optional guard for work in flight: while it returns false, drag,
     * backdrop tap and hardware back spring the sheet back instead of
     * dismissing it.
     */
    readonly canDismiss?: () => boolean
    /**
     * Optional first step for the hardware back button: while it returns
     * true, back cancels the confirm step open inside the sheet and the
     * sheet stays, instead of closing the whole sheet past that step.
     * Drag and backdrop taps still dismiss outright.
     */
    readonly onCloseRequest?: () => boolean
    /**
     * Scrolls the sheet content to its end when this turns true, for a
     * confirmation step that opens inside the sheet: with the keyboard up
     * the lifted sheet is shorter than its content, and the confirm
     * actions must come into view instead of sitting below the fold.
     */
    readonly scrollToEndOnOpen?: boolean
    /**
     * Window Y of the summoning card's top edge. When set, the sheet's
     * top edge starts there, clamped to the screen, and springs to rest,
     * so the sheet opens from the card that summoned it (M11). Null or
     * undefined keeps the plain rise from below the screen. Dismiss
     * keeps the existing spring down either way.
     */
    readonly originY?: number | null
    readonly children: ReactNode
}) {
    const { locale, t, theme, rtl } = useApp()
    const insets = useSafeAreaInsets()
    const reducedMotion = useReducedMotion()
    const { height: windowHeight } = useWindowDimensions()
    const translateY = useSharedValue(HIDDEN_OFFSET)
    const backdropOpacity = useSharedValue(0)
    const sheetHeight = useSharedValue(0)
    const sheetNodeRef = useRef<number | null>(null)
    const entered = useRef(false)
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    // The sheet lifts by the keyboard height itself: a Modal window does
    // not reliably resize for KeyboardAvoidingView on Android, which left
    // confirm actions stranded below the keyboard (F7).
    const [keyboardHeight, setKeyboardHeight] = useState(0)
    const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null)

    useEffect(() => {
        if (scrollToEndOnOpen === true) {
            requestAnimationFrame(() => scrollViewRef.current?.scrollToEnd({ animated: true }))
        }
    }, [scrollToEndOnOpen])

    useEffect(() => {
        const show = Keyboard.addListener('keyboardDidShow', event => {
            setKeyboardHeight(event.endCoordinates.height)
        })
        const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0))
        return () => {
            show.remove()
            hide.remove()
        }
    }, [])

    useEffect(() => {
        if (!visible) return
        entered.current = false
        if (closeTimer.current !== null) {
            clearTimeout(closeTimer.current)
            closeTimer.current = null
        }
        if (reducedMotion) {
            translateY.set(0)
            backdropOpacity.set(0.45)
            entered.current = true
            focusSheet()
        } else {
            translateY.set(HIDDEN_OFFSET)
            backdropOpacity.set(0)
        }
    }, [visible, reducedMotion])

    useEffect(
        () => () => {
            if (closeTimer.current !== null) clearTimeout(closeTimer.current)
        },
        []
    )

    const backdropStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.get() }))
    const sheetStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: translateY.get() }],
    }))

    /**
     * Move screen-reader focus into the sheet as it lands, so a VoiceOver
     * or TalkBack user starts inside the sheet instead of behind it. Best
     * effort only: native focus APIs vary, and web has no equivalent call.
     */
    function focusSheet() {
        if (Platform.OS === 'web') return
        const handle = sheetNodeRef.current
        if (handle === null) return
        try {
            AccessibilityInfo.setAccessibilityFocus(handle)
        } catch {
            // Focus is a courtesy move; a failure must never break the sheet.
        }
    }

    function settleBack() {
        translateY.set(withSpring(0, sheetSpring))
        backdropOpacity.set(withTiming(0.45, { duration: 180 }))
    }

    function dismiss() {
        if (canDismiss !== undefined && !canDismiss()) {
            settleBack()
            return
        }
        if (reducedMotion) {
            onClose()
            return
        }
        translateY.set(withSpring(sheetHeight.value + 48, sheetSpring))
        backdropOpacity.set(withTiming(0, { duration: 180 }))
        closeTimer.current = setTimeout(onClose, 240)
    }

    function requestClose() {
        if (onCloseRequest !== undefined && onCloseRequest()) {
            settleBack()
            return
        }
        dismiss()
    }

    function finishDismiss() {
        if (canDismiss !== undefined && !canDismiss()) {
            settleBack()
            return
        }
        closeTimer.current = setTimeout(onClose, 240)
    }

    const pan = Gesture.Pan()
        .onUpdate(event => {
            translateY.set(sheetDragOffset(event.translationY))
        })
        .onEnd(event => {
            if (shouldDismissSheet(event.translationY, event.velocityY)) {
                translateY.set(withSpring(sheetHeight.value + 48, sheetSpring))
                backdropOpacity.set(withTiming(0, { duration: 180 }))
                scheduleOnRN(finishDismiss)
            } else {
                translateY.set(withSpring(0, sheetSpring))
            }
        })

    return (
        <Modal
            visible={visible}
            transparent
            animationType="none"
            statusBarTranslucent
            onRequestClose={requestClose}>
            {/* Android Modal mounts in a separate native window outside
                the root GestureHandlerRootView, so the drag gesture
                below needs its own root to receive touches. That window
                also starts as left to right, so the writing direction
                travels with it or an Arabic, Persian or Urdu sheet lays
                out against the rest of the app. */}
            <GestureHandlerRootView style={{ flex: 1, direction: rtl ? 'rtl' : 'ltr' }}>
                <View
                    style={{
                        flex: 1,
                        justifyContent: 'flex-end',
                        paddingBottom: keyboardHeight,
                    }}>
                    <Animated.View
                        style={[
                            {
                                position: 'absolute',
                                top: 0,
                                end: 0,
                                bottom: 0,
                                start: 0,
                                backgroundColor: '#000000',
                            },
                            backdropStyle,
                        ]}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('common_close')}
                            style={{ flex: 1 }}
                            onPress={dismiss}
                        />
                    </Animated.View>
                    <Animated.View
                        ref={(node: ComponentRef<typeof View> | null) => {
                            sheetNodeRef.current =
                                node === null ? null : (findNodeHandle(node) ?? null)
                        }}
                        accessibilityViewIsModal
                        onLayout={event => {
                            sheetHeight.set(event.nativeEvent.layout.height)
                            if (visible && !entered.current && !reducedMotion) {
                                entered.current = true
                                // The sheet's top edge at rest sits at
                                // restTop in window coordinates; a
                                // translateY of t puts it at restTop + t.
                                const restTop = windowHeight - keyboardHeight - sheetHeight.get()
                                translateY.set(
                                    sheetOpenOffset(
                                        originY,
                                        restTop,
                                        windowHeight,
                                        sheetHeight.get()
                                    )
                                )
                                backdropOpacity.set(withTiming(0.45, { duration: 200 }))
                                translateY.set(withSpring(0, sheetSpring))
                                focusSheet()
                            } else if (visible && reducedMotion && !entered.current) {
                                entered.current = true
                                backdropOpacity.set(0.45)
                                focusSheet()
                            }
                        }}
                        style={[
                            {
                                backgroundColor: theme.surface,
                                borderTopWidth: 1,
                                borderTopColor: theme.border,
                                borderTopLeftRadius: RADIUS_SHEET,
                                borderTopRightRadius: RADIUS_SHEET,
                                borderCurve: 'continuous',
                                maxHeight: '88%',
                            },
                            sheetStyle,
                        ]}>
                        <GestureDetector gesture={pan}>
                            {/* collapsable must stay false or Fabric flattens
                                this plain header view and the drag handler
                                never receives touches. */}
                            <View
                                collapsable={false}
                                style={{ alignItems: 'center', paddingTop: 8, paddingBottom: 4 }}>
                                <View
                                    style={{
                                        width: 36,
                                        height: 4,
                                        borderRadius: circle(4),
                                        backgroundColor: theme.border,
                                    }}
                                />
                                {title !== undefined ? (
                                    <Text
                                        accessibilityRole="header"
                                        style={{
                                            color: theme.ink,
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 17,
                                            marginTop: 10,
                                            ...contentTextStyle(title),
                                        }}>
                                        {title}
                                    </Text>
                                ) : null}
                            </View>
                        </GestureDetector>
                        <ScrollView
                            ref={scrollViewRef}
                            showsVerticalScrollIndicator={false}
                            keyboardShouldPersistTaps="handled"
                            contentContainerStyle={{
                                paddingHorizontal: 20,
                                paddingTop: 8,
                                paddingBottom: insets.bottom + 16,
                                gap: 16,
                            }}>
                            {children}
                        </ScrollView>
                    </Animated.View>
                </View>
            </GestureHandlerRootView>
        </Modal>
    )
}
