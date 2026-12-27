import { Box, DropdownMenu, Host, RNHostView } from '@expo/ui/jetpack-compose'
import { fillMaxSize, width } from '@expo/ui/jetpack-compose/modifiers'
import { useRef, useState, type ComponentRef } from 'react'
import { Pressable, useWindowDimensions, View } from 'react-native'

import { popoverPlace } from '../../lib/popover-place'
import { useApp } from '../../lib/state'
import { RADIUS } from '../../lib/theme'
import type { PopoverProps } from './popover-types'
import { useKeptKeyboard } from './use-kept-keyboard'

/** Clear of what holds the button. */
const GAP = 20

/** A few facts beside the button that shows them, where a sheet would cover the page. */
export function Popover({ label, value, trigger, style, children }: PopoverProps) {
    const { theme, dark, rtl } = useApp()
    const button = useRef<ComponentRef<typeof View>>(null)
    const window = useWindowDimensions()
    const [place, setPlace] = useState<ReturnType<typeof popoverPlace> | null>(null)
    const close = () => setPlace(null)
    const { keepsKeyboard, onOpen } = useKeptKeyboard(place !== null, close, close)
    return (
        <View ref={button} collapsable={false}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityValue={value}
                hitSlop={4}
                onPress={() => {
                    onOpen()
                    button.current?.measureInWindow((x, _y, across) =>
                        setPlace(popoverPlace({ x, width: across }, window.width, rtl))
                    )
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }, style]}>
                {trigger}
            </Pressable>
            {place === null ? null : (
                // Android lines a menu up with what opens it, and leaves no margin where it does
                // not fit: it is held to a line that already has the margins of the screen.
                <View
                    pointerEvents="none"
                    style={{
                        position: 'absolute',
                        top: -GAP,
                        bottom: -GAP,
                        start: place.start,
                        width: place.width,
                    }}>
                    <Host
                        colorScheme={dark ? 'dark' : 'light'}
                        layoutDirection={rtl ? 'rightToLeft' : 'leftToRight'}
                        style={{ flex: 1 }}>
                        <DropdownMenu
                            expanded
                            onDismissRequest={close}
                            // On dark, what stands over a page is lighter than it: a shadow does not show.
                            color={dark ? theme.selected : theme.surface}
                            cornerRadius={RADIUS}
                            shadowElevation={4}
                            properties={{ focusable: !keepsKeyboard }}>
                            <DropdownMenu.Trigger>
                                <Box modifiers={[fillMaxSize()]} />
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Items>
                                {/* Its width is told: it is placed before the content is measured. */}
                                <Box modifiers={[width(place.width)]}>
                                    <RNHostView matchContents>
                                        <View
                                            style={{
                                                width: place.width,
                                                paddingHorizontal: 16,
                                                paddingVertical: 8,
                                                gap: 12,
                                                direction: rtl ? 'rtl' : 'ltr',
                                            }}>
                                            {children}
                                        </View>
                                    </RNHostView>
                                </Box>
                            </DropdownMenu.Items>
                        </DropdownMenu>
                    </Host>
                </View>
            )}
        </View>
    )
}
