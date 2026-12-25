import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { SolarIcon } from '../Icon'

/** What few people need, under its name until it is asked for. */
export function Disclosure({
    label,
    children,
}: {
    readonly label: string
    readonly children: ReactNode
}) {
    const { theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    return (
        <View style={{ gap: 12 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ expanded: open }}
                onPress={() => setOpen(value => !value)}
                style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    minHeight: 48,
                    paddingHorizontal: 4,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 15,
                    }}>
                    {label}
                </Text>
                <View style={open ? { transform: [{ rotate: '180deg' }] } : undefined}>
                    <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                </View>
            </Pressable>
            {open ? children : null}
        </View>
    )
}
