// cspell:ignore xmark archivebox paintpalette powerplug gearshape subactions
import { MenuView } from '@expo/ui/community/menu'
import { View } from 'react-native'

import type { MenuIcon, MenuProps } from './menu-types'

const SYMBOLS = {
    camera: 'camera',
    check: 'checkmark',
    close: 'xmark',
    copy: 'doc.on.doc',
    cpu: 'cpu',
    folder: 'archivebox',
    palette: 'paintpalette',
    repeat: 'arrow.left.arrow.right',
    restart: 'arrow.counterclockwise',
    gallery: 'photo',
    layers: 'square.stack',
    lightbulb: 'lightbulb',
    mention: 'at',
    pen: 'pencil',
    pin: 'pin',
    plug: 'powerplug',
    plus: 'plus',
    settings: 'gearshape',
    share: 'square.and.arrow.up',
    trash: 'trash',
    upload: 'arrow.up.doc',
} as const satisfies Record<MenuIcon, string>

/** The menu of iOS, held to the button that opens it. */
export function Menu({ label, groups, disabled = false, style, children }: MenuProps) {
    const items = groups.flat()
    if (disabled) return <View style={style}>{children}</View>
    return (
        <MenuView
            actions={groups
                .filter(group => group.length > 0)
                .map((group, index) => ({
                    id: `group-${index}`,
                    title: '',
                    displayInline: true,
                    subactions: group.map(item => ({
                        id: item.id,
                        title: item.label,
                        ...(item.icon === undefined ? {} : { image: SYMBOLS[item.icon] }),
                        ...(item.selected === undefined
                            ? {}
                            : { state: item.selected ? ('on' as const) : ('off' as const) }),
                        attributes: {
                            destructive: item.destructive === true,
                            disabled: item.disabled === true,
                        },
                    })),
                }))}
            onPressAction={({ nativeEvent }) =>
                items.find(({ id }) => id === nativeEvent.event)?.onPress()
            }>
            <View accessible accessibilityRole="button" accessibilityLabel={label} style={style}>
                {children}
            </View>
        </MenuView>
    )
}
