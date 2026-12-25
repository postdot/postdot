import { useState } from 'react'
import { Pressable } from 'react-native'

import { BottomSheet } from './BottomSheet'
import type { MenuProps } from './menu-types'
import { SettingsRow } from './SettingsRow'

/** The web preview has no menu of its own to borrow: it lists the same actions in a sheet. */
export function Menu({ label, groups, disabled = false, style, children }: MenuProps) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                disabled={disabled}
                onPress={() => setOpen(true)}
                style={style}>
                {children}
            </Pressable>
            <BottomSheet visible={open} onClose={() => setOpen(false)}>
                {groups.flat().map(item => (
                    <SettingsRow
                        key={item.id}
                        label={item.label}
                        selected={item.selected === true}
                        destructive={item.destructive === true}
                        showChevron={false}
                        {...(item.disabled === true
                            ? {}
                            : {
                                  onPress: () => {
                                      setOpen(false)
                                      item.onPress()
                                  },
                              })}
                    />
                ))}
            </BottomSheet>
        </>
    )
}
