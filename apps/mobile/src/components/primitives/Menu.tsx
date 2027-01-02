import { useState } from 'react'
import { Pressable } from 'react-native'

import { useApp } from '../../lib/state'
import { SolarIcon } from '../Icon'
import { BottomSheet } from './BottomSheet'
import type { MenuItem, MenuProps } from './menu-types'
import { MenuMark } from './MenuMark'
import { SettingsRow } from './SettingsRow'

/** The web preview has no menu of its own to borrow: it lists the same actions in a sheet. */
export function Menu({
    label,
    groups,
    disabled = false,
    hold = false,
    style,
    children,
}: MenuProps) {
    const { theme, rtl } = useApp()
    const [open, setOpen] = useState(false)
    const [submenuId, setSubmenuId] = useState<string | null>(null)
    const close = () => {
        setOpen(false)
        setSubmenuId(null)
    }
    const submenu =
        submenuId === null
            ? undefined
            : groups.flat().find(item => item.id === submenuId && (item.items?.length ?? 0) > 0)
    const visibleItems: readonly MenuItem[] = submenu?.items ?? groups.flat()

    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                disabled={disabled}
                {...{
                    [hold ? 'onLongPress' : 'onPress']: () => {
                        setSubmenuId(null)
                        setOpen(true)
                    },
                }}
                style={style}>
                {children}
            </Pressable>
            <BottomSheet visible={open} onClose={close}>
                {submenu !== undefined ? (
                    <SettingsRow
                        label={submenu.label}
                        icon={
                            <SolarIcon
                                name={rtl ? 'chevronRight' : 'chevronLeft'}
                                color={theme.muted}
                                size={18}
                            />
                        }
                        showChevron={false}
                        onPress={() => setSubmenuId(null)}
                    />
                ) : null}
                {visibleItems.map(item => {
                    const hasChildren = item.items !== undefined && item.items.length > 0
                    return (
                        <SettingsRow
                            key={item.id}
                            label={item.label}
                            {...(item.picture === undefined
                                ? {}
                                : { icon: <MenuMark picture={item.picture} size={24} /> })}
                            {...(item.value === undefined ? {} : { value: item.value })}
                            selected={item.selected === true}
                            destructive={item.destructive === true}
                            showChevron={hasChildren}
                            {...(item.disabled === true
                                ? {}
                                : {
                                      onPress: () => {
                                          if (hasChildren) {
                                              setSubmenuId(item.id)
                                              return
                                          }
                                          close()
                                          item.onPress?.()
                                      },
                                  })}
                        />
                    )
                })}
            </BottomSheet>
        </>
    )
}
