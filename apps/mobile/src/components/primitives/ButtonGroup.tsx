import { createContext, use, type ReactNode } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'

import { useApp } from '../../lib/state'
import { RADIUS } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'

/** Studio's height of a button under a finger. */
export const BUTTON_HEIGHT = 44

const Grouped = createContext(false)

/** The corner of a button: the group has the corners when the button is in one. */
export const useButtonCorner = () => (use(Grouped) ? 0 : RADIUS)

/** The box of a button that is only an icon. */
export function useIconButtonBox(disabled = false): ViewStyle {
    const { theme } = useApp()
    return {
        width: BUTTON_HEIGHT,
        height: BUTTON_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: useButtonCorner(),
        backgroundColor: theme.selected,
        opacity: disabled ? 0.45 : 1,
    }
}

/** The look of an icon button, inside the menu that opens from it. */
export function IconButtonFace({
    icon,
    disabled = false,
}: {
    readonly icon: IconName
    readonly disabled?: boolean
}) {
    const { theme } = useApp()
    return (
        <View style={useIconButtonBox(disabled)}>
            <SolarIcon name={icon} color={theme.ink} size={20} />
        </View>
    )
}

/**
 * Buttons that act on the same thing, as one surface with a thin line between them. A choice
 * between going on and giving up is not one: those stay two buttons.
 */
export function ButtonGroup({
    children,
    style,
}: {
    readonly children: ReactNode
    readonly style?: StyleProp<ViewStyle>
}) {
    return (
        <Grouped value={true}>
            <View
                style={[
                    { flexDirection: 'row', gap: 1, borderRadius: RADIUS, overflow: 'hidden' },
                    style,
                ]}>
                {children}
            </View>
        </Grouped>
    )
}
