// cspell:ignore circlepath
// cspell:ignore xmark archivebox paintpalette powerplug gearshape subactions
import { MenuView, type MenuAction } from '@expo/ui/community/menu'
import { View } from 'react-native'

import { formatList } from '../../lib/list-format'
import { useApp } from '../../lib/state'
import type { MenuIcon, MenuItem, MenuProps } from './menu-types'

const SYMBOLS = {
    bot: 'sparkles',
    camera: 'camera',
    check: 'checkmark',
    checklist: 'checklist',
    chevronLeft: 'chevron.left',
    chevronRight: 'chevron.right',
    clock: 'clock',
    close: 'xmark',
    copy: 'doc.on.doc',
    cpu: 'cpu',
    download: 'arrow.down.doc',
    history: 'clock.arrow.circlepath',
    key: 'key',
    folder: 'archivebox',
    palette: 'paintpalette',
    repeat: 'arrow.left.arrow.right',
    restart: 'arrow.counterclockwise',
    arrowOut: 'arrow.up.right',
    gallery: 'photo',
    layers: 'square.stack',
    lightbulb: 'lightbulb',
    link: 'link',
    lock: 'lock',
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

/** iOS draws its own pictures in a menu: the initial in a square stands in, where there is one. */
function imageOf({ icon, picture }: MenuItem): Pick<MenuAction, 'image'> {
    if (icon !== undefined) return { image: SYMBOLS[icon] }
    const initial = picture?.of.name.trim()[0]?.toLowerCase() ?? ''
    return /[a-z0-9]/.test(initial)
        ? { image: `${initial}.square.fill` as MenuAction['image'] }
        : {}
}

function toAction(item: MenuItem, locale: string): MenuAction {
    const title =
        item.value !== undefined && item.value.length > 0
            ? formatList(locale, [item.label, item.value])
            : (item.count ?? 0) > 0
              ? `${item.label} (${item.count})`
              : item.label
    if (item.items !== undefined && item.items.length > 0) {
        return {
            id: item.id,
            title,
            ...imageOf(item),
            subactions: item.items.map(child => toAction(child, locale)),
        }
    }
    return {
        id: item.id,
        title,
        ...imageOf(item),
        ...(item.selected === undefined
            ? {}
            : { state: item.selected ? ('on' as const) : ('off' as const) }),
        attributes: {
            destructive: item.destructive === true,
            disabled: item.disabled === true,
        },
    }
}

function collectLeaves(items: readonly MenuItem[], out: Map<string, MenuItem>): void {
    for (const item of items) {
        if (item.items !== undefined && item.items.length > 0) collectLeaves(item.items, out)
        else out.set(item.id, item)
    }
}

/** The menu of iOS, held to the button that opens it. */
export function Menu({
    label,
    groups,
    disabled = false,
    hold = false,
    style,
    children,
}: MenuProps) {
    const { locale } = useApp()
    const leaves = new Map<string, MenuItem>()
    for (const group of groups) collectLeaves(group, leaves)
    if (disabled) return <View style={style}>{children}</View>
    return (
        <MenuView
            shouldOpenOnLongPress={hold}
            actions={groups
                .filter(group => group.length > 0)
                .map((group, index) => ({
                    id: `group-${index}`,
                    title: group[0]?.heading === true ? group[0].label : '',
                    displayInline: true,
                    subactions: group
                        .filter(item => item.heading !== true)
                        .map(item => toAction(item, locale)),
                }))}
            onPressAction={({ nativeEvent }) => leaves.get(nativeEvent.event)?.onPress?.()}>
            <View accessible accessibilityRole="button" accessibilityLabel={label} style={style}>
                {children}
            </View>
        </MenuView>
    )
}
