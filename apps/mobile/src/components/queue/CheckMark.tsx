import { View } from 'react-native'

import { useApp } from '../../lib/state'
import { circle, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'

/** The box of a choice: full, partly there, or empty. */
export function CheckMark({
    state,
    round = false,
}: {
    readonly state: 'all' | 'some' | 'none'
    /** For a choice among several, where one leaves the others. */
    readonly round?: boolean
}) {
    const { theme } = useApp()
    return (
        <View
            style={{
                width: 22,
                height: 22,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: round ? circle(22) : RADIUS,
                borderWidth: state === 'none' ? 1.5 : 0,
                borderColor: theme.muted,
                backgroundColor: state === 'none' ? 'transparent' : theme.action,
            }}>
            {state === 'all' ? (
                <SolarIcon name="check" color={theme.actionInk} size={16} />
            ) : state === 'some' ? (
                <View style={{ width: 10, height: 2, backgroundColor: theme.actionInk }} />
            ) : null}
        </View>
    )
}
