import type { ReactNode } from 'react'
import type { AccessibilityValue, StyleProp, ViewStyle } from 'react-native'

export interface PopoverProps {
    readonly label: string
    readonly value?: AccessibilityValue
    readonly trigger: ReactNode
    readonly style?: StyleProp<ViewStyle>
    readonly children: ReactNode
}
