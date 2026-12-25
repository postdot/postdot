import { Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { MutedText } from '../ui'

/** A person or a group with the role it has. What can be changed opens beside the row. */
export function PersonRow({
    name,
    second = '',
    word,
    note = '',
    disabled,
    groups = [],
}: {
    readonly name: string
    readonly second?: string
    readonly word: string
    readonly note?: string
    readonly disabled: boolean
    /** Absent or empty, the row opens nothing. */
    readonly groups?: MenuProps['groups']
}) {
    const { theme, locale } = useApp()
    return (
        <Menu
            row
            label={[name, second, note, word].filter(Boolean).join(', ')}
            disabled={disabled || groups.flat().length === 0}
            groups={groups}
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                minHeight: 68,
                paddingHorizontal: 20,
                paddingVertical: 8,
            }}>
            <ChannelAvatar
                name={name}
                size={40}
                backgroundColor={theme.recessed}
                foregroundColor={theme.ink}
            />
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(name),
                    }}>
                    {name}
                </Text>
                {second === '' ? null : (
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            ...contentTextStyle(second),
                        }}>
                        {second}
                    </Text>
                )}
                {note === '' ? null : <MutedText>{note}</MutedText>}
            </View>
            <Text style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                {word}
            </Text>
        </Menu>
    )
}

/** What the rows under it have in common. */
export function PeopleHeading({ title }: { readonly title: string }) {
    const { theme, locale } = useApp()
    return (
        <Text
            accessibilityRole="header"
            style={{
                paddingHorizontal: 20,
                paddingTop: 24,
                paddingBottom: 4,
                color: theme.ink,
                fontFamily: fontFor(600, locale),
                fontSize: 15,
            }}>
            {title}
        </Text>
    )
}
