import { StyleSheet, View } from 'react-native'

import { useApp } from '../../lib/state'

/**
 * The line between a bar and the page. A view of its own rather than a border: these bars stay
 * mounted when the theme changes, and a phone was seen keeping the light border in the dark.
 */
export function Edge({ side }: { readonly side: 'top' | 'bottom' }) {
    const { theme } = useApp()
    return (
        <View
            pointerEvents="none"
            style={{
                position: 'absolute',
                start: 0,
                end: 0,
                [side]: 0,
                height: StyleSheet.hairlineWidth * 2,
                backgroundColor: theme.border,
            }}
        />
    )
}
