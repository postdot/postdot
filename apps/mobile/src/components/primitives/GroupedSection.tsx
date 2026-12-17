import { Children, Fragment, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS_MD } from '../../lib/theme'

/**
 * Inset grouped list: one raised surface with hairline dividers
 * between rows instead of a bordered box per row. The optional
 * title sits above the surface in small muted type.
 */
export function GroupedSection({
    title,
    children,
}: {
    readonly title?: string
    readonly children: ReactNode
}) {
    const { locale, theme } = useApp()
    const rows = Children.toArray(children)

    return (
        <View style={{ gap: 8 }}>
            {title !== undefined ? (
                <Text
                    accessibilityRole="header"
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(500, locale),
                        fontSize: 13,
                        paddingHorizontal: 4,
                    }}>
                    {title}
                </Text>
            ) : null}
            <View
                style={{
                    backgroundColor: theme.surface,
                    borderWidth: 1,
                    borderColor: theme.border,
                    borderRadius: RADIUS_MD,
                    borderCurve: 'continuous',
                    overflow: 'hidden',
                }}>
                {rows.map((row, index) => (
                    <Fragment key={index}>
                        {index > 0 ? (
                            <View
                                style={{
                                    height: StyleSheet.hairlineWidth,
                                    backgroundColor: theme.border,
                                    marginStart: 16,
                                }}
                            />
                        ) : null}
                        {row}
                    </Fragment>
                ))}
            </View>
        </View>
    )
}
