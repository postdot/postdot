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
    detail,
    detailLines = 2,
    actions = false,
    fill = false,
    disabled = false,
}: {
    readonly label: string
    /** What is chosen, at the end of the row; a longer one goes under the label as `detail`. */
    readonly value?: string
    readonly detail?: string
    readonly detailLines?: number
    readonly icon?: ReactNode
    readonly groups: MenuProps['groups']
    /** What the menu holds is done, not chosen: a single one is still worth opening. */
    readonly actions?: boolean
    /** Choices only: the chosen one is filled instead of marked. */
    readonly fill?: boolean
    readonly disabled?: boolean
}) {
    const { locale, theme } = useApp()
    // One choice is no choice.
    const alone = groups.flat().length < (actions ? 1 : 2)
    return (
        <Menu
            row
            fill={fill}
            label={`${label}: ${value ?? detail ?? ''}`}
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
                <View style={{ minWidth: 24, alignItems: 'center' }}>{icon}</View>
            )}
            <View style={value === undefined ? { flex: 1, gap: 2 } : { maxWidth: '60%', gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        ...contentTextStyle(label),
                    }}>
                    {label}
                </Text>
                {detail === undefined ? null : (
                    <Text
                        numberOfLines={detailLines}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                            ...contentTextStyle(detail),
                        }}>
                        {detail}
                    </Text>
                )}
            </View>
            {value === undefined ? null : (
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            ...contentTextStyle(value),
                        }}>
                        {value}
                    </Text>
                </View>
            )}
            {alone ? null : <SolarIcon name="chevronDown" color={theme.muted} size={16} />}
        </Menu>
    )
}
