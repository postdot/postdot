import { Box, DropdownMenu, Host, RNHostView } from '@expo/ui/jetpack-compose'
import { fillMaxSize } from '@expo/ui/jetpack-compose/modifiers'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { useApp } from '../../lib/state'
import { RADIUS } from '../../lib/theme'
import type { PopoverProps } from './popover-types'

const WIDTH = 280

/** A few facts beside the button that shows them, where a sheet would cover the page. */
export function Popover({ label, value, trigger, style, children }: PopoverProps) {
    const { theme, dark, rtl } = useApp()
    const [open, setOpen] = useState(false)
    return (
        <View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityValue={value}
                hitSlop={4}
                onPress={() => setOpen(true)}
                style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }, style]}>
                {trigger}
            </Pressable>
            {open ? (
                <View
                    pointerEvents="none"
                    style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 }}>
                    <Host
                        colorScheme={dark ? 'dark' : 'light'}
                        layoutDirection={rtl ? 'rightToLeft' : 'leftToRight'}
                        style={{ flex: 1 }}>
                        <DropdownMenu
                            expanded
                            onDismissRequest={() => setOpen(false)}
                            // On dark, what stands over a page is lighter than it: a shadow does not show.
                            color={dark ? theme.selected : theme.surface}
                            cornerRadius={RADIUS}
                            shadowElevation={4}>
                            <DropdownMenu.Trigger>
                                <Box modifiers={[fillMaxSize()]} />
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Items>
                                <RNHostView matchContents>
                                    <View
                                        style={{
                                            width: WIDTH,
                                            padding: 16,
                                            paddingVertical: 8,
                                            gap: 12,
                                            direction: rtl ? 'rtl' : 'ltr',
                                        }}>
                                        {children}
                                    </View>
                                </RNHostView>
                            </DropdownMenu.Items>
                        </DropdownMenu>
                    </Host>
                </View>
            ) : null}
        </View>
    )
}
