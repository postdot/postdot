import {
    Box,
    DropdownMenu,
    DropdownMenuItem,
    HorizontalDivider,
    Host,
    Icon,
    Text,
} from '@expo/ui/jetpack-compose'
import { defaultMinSize, fillMaxSize, padding } from '@expo/ui/jetpack-compose/modifiers'
import * as Haptics from 'expo-haptics'
import { Fragment, useEffect, useState } from 'react'
import { BackHandler, Pressable, View } from 'react-native'
import { KeyboardController, useKeyboardState } from 'react-native-keyboard-controller'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { MENU_ICONS } from './menu-icons'
import type { MenuItem, MenuProps } from './menu-types'

/** As long as Android takes to fold a menu. */
const LEAVE_MS = 250

/**
 * A button that is only an icon is wider than what it shows, and often reaches the edge of the
 * screen: its menu lines up with the icon, or it would touch that edge.
 */
const ICON_BUTTON_MAX = 56
const ICON_INSET = 10

/**
 * Android's own menu, held to the button that opens it: for a few actions or choices, where a
 * sheet would cover the page. Android places it, over the button when there is no room under it.
 * It is only there while it is open, so a list can have one per row.
 */
export function Menu({
    label,
    groups,
    disabled = false,
    row: wide = false,
    style,
    children,
}: MenuProps) {
    const { theme, dark, locale, rtl } = useApp()
    const [open, setOpen] = useState(false)
    const [mounted, setMounted] = useState(false)
    const [inset, setInset] = useState(0)
    // A menu that took the focus would put the keyboard away, and the page would move under it.
    const typing = useKeyboardState(state => state.isVisible)
    const [keepsKeyboard, setKeepsKeyboard] = useState(false)
    useEffect(() => {
        if (open || !mounted) return
        const timer = setTimeout(() => setMounted(false), LEAVE_MS)
        return () => clearTimeout(timer)
    }, [open, mounted])
    useEffect(() => {
        if (!open || !keepsKeyboard) return
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            setOpen(false)
            return true
        })
        return () => back.remove()
    }, [open, keepsKeyboard])

    // The button moves down with the keyboard: a menu opened over it has lost its place.
    useEffect(() => {
        if (keepsKeyboard && !typing) setOpen(false)
    }, [keepsKeyboard, typing])

    const shown = groups.filter(items => items.length > 0)
    const row = (item: MenuItem) => {
        const color =
            item.disabled === true
                ? theme.muted
                : item.destructive === true
                  ? theme.danger
                  : theme.ink
        return (
            <DropdownMenuItem
                key={item.id}
                enabled={item.disabled !== true}
                modifiers={[defaultMinSize({ minWidth: 200, minHeight: 48 })]}
                onClick={() => {
                    setOpen(false)
                    item.onPress()
                }}>
                <DropdownMenuItem.Text>
                    <Text color={color} style={{ fontFamily: fontFor(500, locale), fontSize: 15 }}>
                        {item.label}
                    </Text>
                </DropdownMenuItem.Text>
                {item.icon === undefined ? null : (
                    <DropdownMenuItem.LeadingIcon>
                        <Icon source={MENU_ICONS[item.icon]} size={20} tint={color} />
                    </DropdownMenuItem.LeadingIcon>
                )}
                {item.selected === true ? (
                    <DropdownMenuItem.TrailingIcon>
                        <Icon source={MENU_ICONS.check} size={20} tint={theme.ink} />
                    </DropdownMenuItem.TrailingIcon>
                ) : null}
            </DropdownMenuItem>
        )
    }

    return (
        <View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ disabled, expanded: open }}
                disabled={disabled}
                onLayout={event =>
                    setInset(event.nativeEvent.layout.width <= ICON_BUTTON_MAX ? ICON_INSET : 0)
                }
                onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined)
                    setKeepsKeyboard(typing && KeyboardController.isVisible())
                    setMounted(true)
                    setOpen(true)
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }, style]}>
                {children}
            </Pressable>
            {mounted ? (
                <View
                    pointerEvents="none"
                    style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        ...(wide ? { end: 16, width: 48 } : { start: inset, end: inset }),
                    }}>
                    <Host
                        colorScheme={dark ? 'dark' : 'light'}
                        layoutDirection={rtl ? 'rightToLeft' : 'leftToRight'}
                        style={{ flex: 1 }}>
                        <DropdownMenu
                            expanded={open}
                            onDismissRequest={() => setOpen(false)}
                            // On dark, what stands over a page is lighter than it: a shadow does not show.
                            color={dark ? theme.selected : theme.surface}
                            cornerRadius={14}
                            shadowElevation={8}
                            properties={{ focusable: !keepsKeyboard }}>
                            <DropdownMenu.Trigger>
                                <Box modifiers={[fillMaxSize()]} />
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Items>
                                {shown.map((items, index) => (
                                    <Fragment key={items[0]!.id}>
                                        {index === 0 ? null : (
                                            <HorizontalDivider
                                                color={theme.border}
                                                modifiers={[padding(0, 6, 0, 6)]}
                                            />
                                        )}
                                        {items.map(row)}
                                    </Fragment>
                                ))}
                            </DropdownMenu.Items>
                        </DropdownMenu>
                    </Host>
                </View>
            ) : null}
        </View>
    )
}
