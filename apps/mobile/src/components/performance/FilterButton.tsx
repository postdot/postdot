import { Text } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'

/** What the numbers are narrowed to, in words, and the choices behind it. */
export function FilterButton({
    label,
    value,
    groups,
}: {
    readonly label: string
    readonly value: string
    readonly groups: MenuProps['groups']
}) {
    const { theme, locale } = useApp()
    return (
        <Menu
            label={`${label}: ${value}`}
            groups={groups}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <Text
                numberOfLines={1}
                style={{
                    flexShrink: 1,
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                    ...contentTextStyle(value),
                }}>
                {value}
            </Text>
            <SolarIcon name="chevronDown" color={theme.muted} size={16} />
        </Menu>
    )
}
