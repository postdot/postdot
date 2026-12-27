import { View } from 'react-native'

import { circle } from '../../lib/theme'

/** How much of something there is, as small bars that fill up. */
export function Bars({
    filled,
    of,
    color,
}: {
    readonly filled: number
    readonly of: number
    readonly color: string
}) {
    return (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
            {Array.from({ length: of }, (_, bar) => (
                <View
                    key={bar}
                    style={{
                        width: 2,
                        height: 4 + (8 * bar) / Math.max(1, of - 1),
                        borderRadius: circle(2),
                        backgroundColor: color,
                        opacity: bar < filled ? 1 : 0.25,
                    }}
                />
            ))}
        </View>
    )
}
