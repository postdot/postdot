import { useState } from 'react'
import { Pressable } from 'react-native'

import { BottomSheet } from './BottomSheet'
import type { PopoverProps } from './popover-types'

/** A few facts, from the button that shows them. An iPhone keeps popovers for its tablets. */
export function Popover({ label, value, trigger, style, children }: PopoverProps) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityValue={value}
                hitSlop={4}
                onPress={() => setOpen(true)}
                style={style}>
                {trigger}
            </Pressable>
            <BottomSheet visible={open} onClose={() => setOpen(false)} title={label}>
                {children}
            </BottomSheet>
        </>
    )
}
