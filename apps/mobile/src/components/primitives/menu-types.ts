import type { ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

export type MenuIcon =
    | 'camera'
    | 'check'
    | 'close'
    | 'copy'
    | 'cpu'
    | 'folder'
    | 'gallery'
    | 'layers'
    | 'lightbulb'
    | 'mention'
    | 'palette'
    | 'pen'
    | 'pin'
    | 'plug'
    | 'plus'
    | 'repeat'
    | 'restart'
    | 'settings'
    | 'share'
    | 'trash'
    | 'upload'

export interface MenuItem {
    readonly id: string
    readonly label: string
    readonly icon?: MenuIcon
    /** One of several choices: the chosen one is marked. */
    readonly selected?: boolean
    readonly destructive?: boolean
    readonly disabled?: boolean
    readonly onPress: () => void
}

export interface MenuProps {
    /** What the button says to a screen reader. */
    readonly label: string
    /** A group per array, with a line between them. */
    readonly groups: readonly (readonly MenuItem[])[]
    readonly disabled?: boolean
    /** A whole row opens it: it stands under the end of the row, clear of the screen's edge. */
    readonly row?: boolean
    readonly style?: StyleProp<ViewStyle>
    readonly children: ReactNode
}
