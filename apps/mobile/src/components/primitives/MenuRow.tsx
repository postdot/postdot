import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Menu } from './Menu'
import type { MenuProps } from './menu-types'

/** A row of a grouped list that says what is chosen, and opens the other choices beside it. */
export function MenuRow({
    label,
    value,
    icon,
    groups,
    strong = false,
    disabled = false,
}: {
    readonly label: string
    readonly value: string
    readonly icon?: ReactNode
    readonly groups: MenuProps['groups']
    /** The value was chosen for this row alone: it reads as clearly as the label. */
    readonly strong?: boolean
    readonly disabled?: boolean
}) {
    const { locale, theme } = useApp()
    // One choice is no choice.
    const alone = groups.flat().length < 2
    return (
        <Menu
            row
            label={`${label}: ${value}`}
            disabled={disabled || alone}
            groups={groups}
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
                paddingVertical: 6,
                opacity: disabled ? 0.45 : 1,
            }}>
            {icon === undefined ? null : (
                <View style={{ width: 24, alignItems: 'center' }}>{icon}</View>
            )}
            <Text
                numberOfLines={1}
                style={{
                    flexShrink: 0,
                    maxWidth: '60%',
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                    ...contentTextStyle(label),
                }}>
                {label}
            </Text>
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: strong ? theme.ink : theme.muted,
                        fontFamily: fontFor(strong ? 500 : 400, locale),
                        fontSize: 15,
                        ...contentTextStyle(value),
                    }}>
                    {value}
                </Text>
            </View>
            {alone ? null : <SolarIcon name="chevronDown" color={theme.muted} size={16} />}
        </Menu>
    )
}
