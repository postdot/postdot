import {
    Box,
    DropdownMenu,
    DropdownMenuItem,
    HorizontalDivider,
    Host,
    Icon,
    RNHostView,
    Text,
} from '@expo/ui/jetpack-compose'
import {
    background,
    clip,
    defaultMinSize,
    fillMaxSize,
    padding,
    Shapes,
} from '@expo/ui/jetpack-compose/modifiers'
import * as Haptics from 'expo-haptics'
import { Fragment, useEffect, useRef, useState, type ComponentRef } from 'react'
import { Dimensions, Pressable, View } from 'react-native'

import { shortValue, submenuAt } from '../../lib/menu-path'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Bars } from './Bars'
import { MENU_ICONS } from './menu-icons'
import type { MenuItem, MenuProps } from './menu-types'
import { CountBadge, MENU_MARK, MenuMark } from './MenuMark'
import { useKeptKeyboard } from './use-kept-keyboard'

const START: readonly string[] = []

/** As long as Android takes to fold a menu. */
const LEAVE_MS = 250

/**
 * A button that is only an icon is wider than what it shows, and often reaches the edge of the
 * screen: its menu lines up with the icon, or it would touch that edge.
 */
const ICON_BUTTON_MAX = 56
const ICON_INSET = 10
/** What a held menu needs at its side: its own width, and a margin. */
const HELD_ROOM = 228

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
    fill = false,
    hold = false,
    style,
    children,
}: MenuProps) {
    const { theme, dark, locale, rtl } = useApp()
    const [open, setOpen] = useState(false)
    const [mounted, setMounted] = useState(false)
    const [inset, setInset] = useState(0)
    const frame = useRef<ComponentRef<typeof View>>(null)
    /** Where the finger holds. */
    const [held, setHeld] = useState<{ readonly x: number; readonly y: number } | null>(null)
    // The submenus gone through, from the first.
    const [path, setPath] = useState<readonly string[]>(START)
    const goBack = () => setPath(before => before.slice(0, -1))
    const closeMenu = () => {
        setOpen(false)
        setPath(START)
    }
    useEffect(() => {
        if (open || !mounted) return
        const timer = setTimeout(() => setMounted(false), LEAVE_MS)
        return () => clearTimeout(timer)
    }, [open, mounted])
    const { keepsKeyboard, onOpen } = useKeptKeyboard(
        open,
        () => (path.length > 0 ? goBack() : closeMenu()),
        closeMenu,
        path.length > 0
    )

    const shown = groups.filter(items => items.length > 0)
    const submenu = submenuAt(shown, path)
    const row = (item: MenuItem) => {
        if (item.heading === true)
            return (
                <Text
                    key={item.id}
                    color={theme.muted}
                    modifiers={[padding(12, 8, 12, 4)]}
                    style={{ fontFamily: fontFor(500, locale), fontSize: 13 }}>
                    {item.label}
                </Text>
            )
        const hasChildren = item.items !== undefined && item.items.length > 0
        const filled = fill && item.selected === true
        const color = filled
            ? theme.actionInk
            : item.disabled === true
              ? theme.muted
              : item.destructive === true
                ? theme.danger
                : theme.ink
        return (
            <DropdownMenuItem
                key={item.id}
                enabled={item.disabled !== true}
                modifiers={[
                    ...(fill ? [padding(4, 0, 4, 0), clip(Shapes.RoundedCorner(RADIUS))] : []),
                    ...(filled ? [background(theme.action)] : []),
                    defaultMinSize({ minWidth: 200, minHeight: 48 }),
                ]}
                onClick={() => {
                    if (hasChildren) {
                        setPath(before => [...before, item.id])
                        return
                    }
                    closeMenu()
                    item.onPress?.()
                }}>
                <DropdownMenuItem.Text>
                    <Text
                        color={color}
                        style={{ fontFamily: fontFor(filled ? 600 : 500, locale), fontSize: 15 }}>
                        {item.label}
                    </Text>
                </DropdownMenuItem.Text>
                {item.picture !== undefined ? (
                    <DropdownMenuItem.LeadingIcon>
                        <RNHostView matchContents>
                            <View style={{ width: MENU_MARK, height: MENU_MARK }}>
                                <MenuMark picture={item.picture} />
                            </View>
                        </RNHostView>
                    </DropdownMenuItem.LeadingIcon>
                ) : item.bars !== undefined ? (
                    <DropdownMenuItem.LeadingIcon>
                        <RNHostView matchContents>
                            <View style={{ width: 18, height: 12, alignItems: 'center' }}>
                                <Bars {...item.bars} color={color} />
                            </View>
                        </RNHostView>
                    </DropdownMenuItem.LeadingIcon>
                ) : item.icon === undefined ? null : (
                    <DropdownMenuItem.LeadingIcon>
                        <Icon source={MENU_ICONS[item.icon]} size={20} tint={color} />
                    </DropdownMenuItem.LeadingIcon>
                )}
                {item.count !== undefined && item.count > 0 ? (
                    <DropdownMenuItem.TrailingIcon>
                        <RNHostView matchContents>
                            <View
                                accessible
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    alignSelf: 'flex-start',
                                    gap: 8,
                                }}>
                                <CountBadge count={item.count} />
                                {item.selected === true ? (
                                    <SolarIcon name="check" color={theme.ink} size={20} />
                                ) : null}
                            </View>
                        </RNHostView>
                    </DropdownMenuItem.TrailingIcon>
                ) : item.selected === true && !fill ? (
                    <DropdownMenuItem.TrailingIcon>
                        <Icon source={MENU_ICONS.check} size={20} tint={theme.ink} />
                    </DropdownMenuItem.TrailingIcon>
                ) : hasChildren ? (
                    <DropdownMenuItem.TrailingIcon>
                        {item.value !== undefined && item.value.length > 0 ? (
                            <Text
                                color={theme.muted}
                                style={{ fontFamily: fontFor(400, locale), fontSize: 13 }}>
                                {shortValue(item.value)}
                            </Text>
                        ) : (
                            <Icon
                                source={MENU_ICONS[rtl ? 'chevronLeft' : 'chevronRight']}
                                size={18}
                                tint={theme.muted}
                            />
                        )}
                    </DropdownMenuItem.TrailingIcon>
                ) : null}
            </DropdownMenuItem>
        )
    }

    const show = () => {
        void Haptics.selectionAsync().catch(() => undefined)
        onOpen()
        setPath(START)
        setMounted(true)
        setOpen(true)
    }

    return (
        <View ref={frame} collapsable={false}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ disabled, expanded: open }}
                disabled={disabled}
                onLayout={event =>
                    setInset(event.nativeEvent.layout.width <= ICON_BUTTON_MAX ? ICON_INSET : 0)
                }
                {...(hold
                    ? {
                          onLongPress: ({ nativeEvent: { pageX, pageY } }) =>
                              frame.current?.measureInWindow((x, y) => {
                                  // Under the finger, and never against the edge of the screen.
                                  const most = Dimensions.get('window').width - HELD_ROOM
                                  setHeld({ x: Math.min(pageX, most) - x, y: pageY - y })
                                  show()
                              }),
                      }
                    : { onPress: show })}
                style={({ pressed }) => [{ opacity: pressed && !hold ? 0.6 : 1 }, style]}>
                {children}
            </Pressable>
            {mounted ? (
                <View
                    pointerEvents="none"
                    style={{
                        position: 'absolute',
                        ...(held !== null
                            ? { top: held.y, left: held.x, width: 1, height: 1 }
                            : {
                                  top: 0,
                                  bottom: 0,
                                  ...(wide ? { end: 16, width: 48 } : { start: inset, end: inset }),
                              }),
                    }}>
                    <Host
                        colorScheme={dark ? 'dark' : 'light'}
                        layoutDirection={rtl ? 'rightToLeft' : 'leftToRight'}
                        style={{ flex: 1 }}>
                        <DropdownMenu
                            expanded={open}
                            onDismissRequest={closeMenu}
                            // On dark, what stands over a page is lighter than it: a shadow does not show.
                            color={dark ? theme.selected : theme.surface}
                            cornerRadius={RADIUS}
                            // Android leaves 16 points around a menu: a higher shadow is cut under it.
                            shadowElevation={4}
                            properties={{ focusable: !keepsKeyboard }}>
                            <DropdownMenu.Trigger>
                                <Box modifiers={[fillMaxSize()]} />
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Items>
                                {submenu !== undefined ? (
                                    <>
                                        <DropdownMenuItem
                                            key="__back__"
                                            modifiers={[
                                                defaultMinSize({ minWidth: 200, minHeight: 48 }),
                                            ]}
                                            onClick={goBack}>
                                            <DropdownMenuItem.LeadingIcon>
                                                <Icon
                                                    source={
                                                        MENU_ICONS[
                                                            rtl ? 'chevronRight' : 'chevronLeft'
                                                        ]
                                                    }
                                                    size={18}
                                                    tint={theme.muted}
                                                />
                                            </DropdownMenuItem.LeadingIcon>
                                            <DropdownMenuItem.Text>
                                                <Text
                                                    color={theme.muted}
                                                    style={{
                                                        fontFamily: fontFor(600, locale),
                                                        fontSize: 14,
                                                    }}>
                                                    {submenu.label}
                                                </Text>
                                            </DropdownMenuItem.Text>
                                        </DropdownMenuItem>
                                        <HorizontalDivider
                                            color={theme.border}
                                            modifiers={[padding(0, 6, 0, 6)]}
                                        />
                                        {(submenu.items ?? []).map(row)}
                                    </>
                                ) : (
                                    shown.map((items, index) => (
                                        <Fragment key={items[0]!.id}>
                                            {index === 0 ? null : (
                                                <HorizontalDivider
                                                    color={theme.border}
                                                    modifiers={[padding(0, 6, 0, 6)]}
                                                />
                                            )}
                                            {items.map(row)}
                                        </Fragment>
                                    ))
                                )}
                            </DropdownMenu.Items>
                        </DropdownMenu>
                    </Host>
                </View>
            ) : null}
        </View>
    )
}
