import type { ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

export type MenuIcon =
    | 'arrowOut'
    | 'key'
    | 'bot'
    | 'camera'
    | 'check'
    | 'checklist'
    | 'chevronLeft'
    | 'chevronRight'
    | 'clock'
    | 'close'
    | 'copy'
    | 'cpu'
    | 'download'
    | 'folder'
    | 'gallery'
    | 'history'
    | 'layers'
    | 'lightbulb'
    | 'link'
    | 'lock'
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

/** Something with a picture: a project, a workspace, a client, a channel, a person, a platform. */
export interface MenuPicture {
    readonly kind: 'place' | 'channel' | 'person' | 'platform' | 'bot'
    /** As the server gave it, with its picture. */
    readonly of: { readonly id: string; readonly name: string }
}

export const placePicture = (of: MenuPicture['of']): MenuPicture => ({ kind: 'place', of })
export const channelPicture = (of: MenuPicture['of']): MenuPicture => ({ kind: 'channel', of })

export const personPicture = (of: MenuPicture['of']): MenuPicture => ({ kind: 'person', of })

export const platformPicture = (of: MenuPicture['of']): MenuPicture => ({ kind: 'platform', of })

/** Somebody's bot, by its face. */
export const botPicture = (of: MenuPicture['of'] & { readonly face: string }): MenuPicture => ({
    kind: 'bot',
    of,
})

export interface MenuItem {
    readonly id: string
    readonly label: string
    /** Current value shown on a submenu entry. */
    readonly value?: string
    readonly icon?: MenuIcon
    /** In place of an icon. */
    readonly picture?: MenuPicture
    /** A strength, as small bars that fill up; `of: 0` only keeps their place. */
    readonly bars?: { readonly filled: number; readonly of: number }
    /** How many things wait for somebody there. */
    readonly count?: number
    /** The name of the group it opens: nothing to press. */
    readonly heading?: boolean
    /** One of several choices: the chosen one is marked. */
    readonly selected?: boolean
    readonly destructive?: boolean
    readonly disabled?: boolean
    /** Nested choices opened from this item instead of acting immediately. */
    readonly items?: readonly MenuItem[]
    readonly onPress?: () => void
}

export interface MenuProps {
    /** What the button says to a screen reader. */
    readonly label: string
    /** A group per array, with a line between them. */
    readonly groups: readonly (readonly MenuItem[])[]
    readonly disabled?: boolean
    /** A whole row opens it: it stands under the end of the row, clear of the screen's edge. */
    readonly row?: boolean
    /** Choices only: the chosen one is filled, and nothing beside it moves. */
    readonly fill?: boolean
    /** Opened by holding what it is about, and shown under the finger: for a message, a picture. */
    readonly hold?: boolean
    readonly style?: StyleProp<ViewStyle>
    readonly children: ReactNode
}
